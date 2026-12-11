/* Versioned, local-first campaign tracking. Never transmits or receives saves itself. */
(function(root, build) {
  const api = build();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CampaignTracker = api;
})(globalThis, function() {
  'use strict';

  const statKeys = ['level','hp','maxHp','ap','maxAp','stamina','maxStamina','corruption','silver','gold','xp','xpNext'];
  const kinds = ['character','ability','personality','relationship','gear','quest','deadline','location','lore','faction','condition','clue','rule','event'];
  const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
  const list = x => Array.isArray(x) ? x : [];
  const own = (x,k) => Object.hasOwn(x,k);
  const line = (x,n) => typeof x === 'string' && x.trim() && x.length <= n;
  const requireThat = (ok, message) => { if (!ok) throw new Error(message); };
  const unique = values => [...new Set(values)];
  const delimiters = /(?:^|\n)[\t ]*(?:```(?:json)?[\t ]*\n[\t ]*)?(CHOICES_JSON|STATE_JSON|LOCATION|SCENE)[\t ]*:[\t ]*/gi;

  function blocks(text) {
    const matches = [...text.matchAll(delimiters)];
    const out = Object.create(null);
    for (let i=0; i<matches.length; i++) {
      const key = matches[i][1].toUpperCase();
      requireThat(!own(out,key), 'Duplicate '+key+' block.');
      out[key] = text.slice(matches[i].index+matches[i][0].length,matches[i+1]?.index)
        .trim().replace(/\n?[\t ]*```[\t ]*$/,'').trim();
    }
    out.narrative = text.slice(0,matches[0]?.index ?? text.length).trim();
    return out;
  }

  function decode(text, preview=false) {
    requireThat(line(text,16000), 'The DM returned an empty or oversized turn.');
    const b = blocks(text);
    const choices = JSON.parse(b.CHOICES_JSON ?? 'null');
    requireThat(Array.isArray(choices) && choices.length>=3 && choices.length<=6 &&
      choices.every(x=>line(x,350)) && unique(choices.map(x=>x.trim().toLowerCase())).length===choices.length,
      'The DM did not return valid choices.');
    requireThat(line(b.narrative,6500),'The DM did not return a scene.');
    if (preview) return {narrative:b.narrative,choices};
    const patch = JSON.parse(b.STATE_JSON ?? 'null');
    requireThat(object(patch) && object(patch.stats), 'The DM did not return a valid state update.');
    requireThat(line(b.LOCATION,100) && !/[\r\n]/.test(b.LOCATION),'The DM did not identify the current location.');
    requireThat(/^(archive|market|tavern|forest|sanctuary|ruins|unknown)$/.test(b.SCENE),'The DM did not return a valid scene key.');
    return {patch, location:b.LOCATION, scene:b.SCENE, narrative:b.narrative, choices};
  }

  function validateStats(old, delta) {
    const next = {...old};
    for (const [k,v] of Object.entries(delta)) {
      requireThat(statKeys.includes(k), 'Unknown stat '+k+'.');
      requireThat(Number.isSafeInteger(v) && v>=0 && v<=1e8, 'Invalid '+k+' value.');
      requireThat(!(k==='level' && (v<1 || v>100)) && !(k==='corruption' && v>100) &&
        !(['maxHp','maxAp','maxStamina','xpNext'].includes(k) && !v), 'Out-of-range '+k+'.');
      next[k]=v;
    }
    for (const [v,m] of [['hp','maxHp'],['ap','maxAp'],['stamina','maxStamina']]) {
      if (own(delta,v) || own(delta,m))
        requireThat(!(next[v]!=null && next[m]!=null && next[v]>next[m]),v+' exceeds '+m+'.');
    }
    return next;
  }

  function mergeChanges(previous, changes, validate, key, limit) {
    requireThat(Array.isArray(changes) && changes.length<=limit && changes.every(validate),'Invalid itemized changes.');
    const changeset = new Map(changes.map(x=>[key(x),x]));
    requireThat(changeset.size===changes.length,'Duplicate records in turn.');
    const result = [];
    const seen = new Set();
    for (const row of list(previous)) {
      const id=key(row), update=changeset.get(id);
      if (!update) result.push(row);
      else if (!seen.has(id) && update.qty!==0) result.push({...row,...update});
      seen.add(id);
    }
    for (const [id,row] of changeset) if (!seen.has(id) && row.qty!==0) result.push(row);
    return result;
  }

  const itemKey = x => x.name.trim().toLowerCase();
  const recordKey = x => x.kind+'|'+x.subject.trim().toLowerCase();
  const questKey = x => x.title.trim().toLowerCase();

  function apply(state, action, decoded, regionName=x=>x) {
    const {patch,location,scene,narrative,choices} = decoded;
    const known = ['stats','deltas','gear','learned','quests','memory','time','elapsedMinutes','event'];
    requireThat(Object.keys(patch).every(k=>known.includes(k)), 'Unexpected state fields.');
    requireThat(line(patch.event,320), 'The DM did not record the turn outcome.');
    requireThat(patch.time===null || line(patch.time,100), 'The DM did not record a clock value or mark it unknown.');
    requireThat(patch.elapsedMinutes===null || (Number.isSafeInteger(patch.elapsedMinutes) &&
      patch.elapsedMinutes>=0 && patch.elapsedMinutes<=5256000), 'The DM did not record valid elapsed time.');
    for (const k of ['gear','learned','quests','memory'])
      requireThat(Array.isArray(patch[k]), 'The DM did not return '+k+' changes.');
    requireThat(object(patch.deltas),'Missing numeric gains and costs.');
    const absolute={...patch.stats}, unbased={};
    for (const [k,v] of Object.entries(patch.deltas)) {
      requireThat(['hp','ap','stamina','corruption','silver','gold','xp'].includes(k) &&
        !own(absolute,k) && Number.isSafeInteger(v) && Math.abs(v)<=1e8,'Invalid or duplicate delta for '+k+'.');
      if (Number.isSafeInteger(state.rpg?.[k])) absolute[k]=state.rpg[k]+v;
      else if (v) unbased[k]=v;
    }
    const rpg=validateStats(state.rpg,absolute);
    const inventory=mergeChanges(state.inventory,patch.gear,
      x=>object(x) && line(x.name,120) && Number.isSafeInteger(x.qty) && x.qty>=0 && x.qty<=99999 &&
        (x.equipped===undefined || typeof x.equipped==='boolean') &&
        Object.keys(x).every(k=>['name','qty','equipped'].includes(k)), itemKey, 30);
    requireThat(Array.isArray(patch.learned) && patch.learned.length<=12 && patch.learned.every(x=>line(x,120)),
      'Invalid learned abilities.');
    const abilities=unique([...list(state.abilities),...patch.learned.map(x=>x.trim())]);
    const quests=mergeChanges(state.quests,patch.quests,
      x=>object(x) && line(x.title,120) && line(x.status,60) &&
        (x.location===undefined || line(x.location,100)) && (x.deadline===undefined || x.deadline===null || line(x.deadline,100)) &&
        Object.keys(x).every(k=>['title','status','location','deadline'].includes(k)), questKey, 12);
    const turns=list(state.dmTurns), turn=turns.length+2;
    const memory=mergeChanges(list(state.campaign?.facts),patch.memory.map(x=>object(x)?{...x,turn}:x),
      x=>object(x) && kinds.includes(x.kind) && line(x.subject,100) && line(x.detail,450) &&
        Object.keys(x).every(k=>['kind','subject','detail','turn'].includes(k)), recordKey, 18);
    const statChanges = statKeys.filter(k=>rpg[k]!==state.rpg?.[k])
      .map(k=>k+': '+(state.rpg?.[k]??'unknown')+' → '+rpg[k]);
    const changes=[...statChanges,...Object.entries(unbased).map(([k,v])=>k+' '+(v>0?'+':'')+v+' (prior total unknown)'),...patch.gear.map(x=>x.name+' × '+x.qty),
      ...patch.learned.map(x=>'Learned: '+x),...patch.quests.map(x=>x.title+': '+x.status)];
    const route = [...list(state.route)], region=regionName(location);
    if (region && route.at(-1)!==region) route.push(region);
    const time=patch.time ?? state.campaign?.time ?? null;
    const timeCurrent=patch.time!==null || (patch.elapsedMinutes===0 && state.campaign?.timeCurrent===true);
    return {...state,rpg,inventory,abilities,quests,route,visualLocation:location,visualSceneKey:scene,
      dmChoices:choices,dmTurns:[...turns,{role:'player',text:action},{role:'dm',text:narrative}],
      stateEvents:[...list(state.stateEvents),{turn,changes}],campaign:{
        ...state.campaign, version:1,time,timeCurrent,facts:memory,
        events:[...list(state.campaign?.events),{turn,location,time:patch.time,elapsedMinutes:patch.elapsedMinutes,
          event:patch.event,stats:patch.stats,deltas:patch.deltas,unbased,gear:patch.gear,learned:patch.learned,quests:patch.quests,memory:patch.memory}]
      }};
  }

  // Recover only a contiguous, corroborated chain of legacy awards, and only
  // when the structured balance still exactly equals the chain's starting balance.
  function migrate(state) {
    if (state.campaign?.version) return state;
    const turns=list(state.dmTurns), stats={...state.rpg}, changes=[];
    for (const key of ['silver','gold']) {
      // A recorded manual/stat update is authoritative over legacy narration.
      if (list(state.stateEvents).some(x=>x.turn>0 &&
        list(x.changes).some(y=>new RegExp('^'+key+'\\s*:','i').test(y)))) continue;
      const chain=[];
      for (const [i,t] of turns.entries()) {
        if (t.role!=='dm' || typeof t.text!=='string') continue;
        const sameLine=t.text.match(/(?:^|\n)State changes:[^\n]*Stats:\s*([^\n]*?)\s*\.?\s*STATE_JSON:\s*(\{[^\n]*\})\s*$/i);
        if (!sameLine) continue;
        const award=sameLine[1].match(new RegExp('(?:^|,\\s*)'+key+':\\s*([+-]\\d+)(?:[, .]|$)','i'));
        if (!award) continue;
        let amount;
        try { amount=JSON.parse(sameLine[2])[key]; } catch { continue; }
        const delta=Number(award[1]), before=amount-delta;
        if (!Number.isSafeInteger(amount) || amount<0 || !Number.isSafeInteger(before) || before<0 ||
          amount>1e8 || !delta || (chain.length && chain.at(-1).amount!==before)) {
          chain.length=0; break;
        }
        chain.push({amount,before,i});
      }
      if (chain.length && stats[key]===chain[0].before) {
        changes.push(key+': '+stats[key]+' → '+chain.at(-1).amount+' (reconciled from turns '+chain.map(x=>x.i+1).join(', ')+')');
        stats[key]=chain.at(-1).amount;
      }
    }
    return {...state,rpg:stats,stateEvents:[...list(state.stateEvents),...(changes.length?[{turn:turns.length,changes}]:[])],
      campaign:{version:1,time:null,timeCurrent:false,events:[],facts:[]}};
  }

  const stop = new Set('about before would there their while through could should after under against that have with what from then into this where will characters current going before himself'.split(' '));
  const terms = x => unique((String(x??'').toLowerCase().match(/[\p{L}\d]{4,}/gu)??[]).filter(t=>!stop.has(t)));
  function memoryContext(state, action, budget=14000) {
    const turns=list(state.dmTurns);
    const activeTerms=terms(action+' '+(state.visualLocation??'')+' '+list(state.quests)
      .filter(x=>!/^(complete|closed|failed|resolved)/i.test(x.status)).map(x=>x.title).join(' '));
    const queryTerms=new Set(terms(action));
    const score = text => {
      const tokens=new Set(terms(text));
      return activeTerms.reduce((sum,k)=>sum+(tokens.has(k)?(queryTerms.has(k)?7:2):0),0);
    };
    const facts=list(state.campaign?.facts).map(f=>({kind:f.kind,subject:f.subject,detail:f.detail,turn:f.turn}));
    const current=facts.map(f=>({row:f,score:score(f.subject+' '+f.detail)+
      (['deadline','condition','quest','rule'].includes(f.kind)?18:0)}))
      .sort((a,b)=>b.score-a.score || b.row.turn-a.row.turn);
    const history=[];
    for (const [i,t] of turns.entries()) {
      if (i>=turns.length-8 || t.role!=='dm' || typeof t.text!=='string') continue;
      const prior=turns[i-1]?.role==='player'?turns[i-1].text:'';
      // Score windows independently so an old clue in the middle of a turn
      // is not replaced by the first sentence of that turn.
      for(let at=0;at<t.text.length;at+=700) {
        const excerpt=t.text.slice(at,at+900);
        history.push({score:score(prior+' '+excerpt),row:{turn:i+1,action:prior.slice(0,320),excerpt}});
      }
    }
    const recentEvents=list(state.campaign?.events).slice(-8).map(e=>
      ({turn:e.turn,event:e.event,time:e.time,elapsedMinutes:e.elapsedMinutes,location:e.location,unbased:e.unbased}));
    const relevantHistory=history.filter(h=>h.score>0).sort((a,b)=>b.score-a.score || a.row.turn-b.row.turn);
    const fit=(rows,limit) => {const result=[];let size=2;for(const row of rows) {
      const n=JSON.stringify(row).length+1;
      if(size+n<=limit){result.push(row);size+=n;}
    }return result;};
    return {clock:{lastRecorded:state.campaign?.time??null,current:state.campaign?.timeCurrent===true},
      facts:fit(current.map(x=>x.row),Math.floor(budget*.44)),
      recentEvents:fit(recentEvents,Math.floor(budget*.19)),
      olderEvidence:fit(relevantHistory.map(x=>x.row),Math.floor(budget*.35))};
  }

  return {apply,decode,migrate,memoryContext,statKeys,kinds};
});
