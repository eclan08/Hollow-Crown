const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

test('app Play handler commits and reloads a full turn; rejects incomplete response',async()=>{
  class Element {
    constructor(){this.value='';this.dataset={};this.style={};this.children=[]}
    append(...x){this.children.push(...x)}
    prepend(...x){this.children.unshift(...x)}
    appendChild(x){this.append(x);return x}
    replaceChildren(...x){this.children=x}
    setAttribute(){}
    removeAttribute(){}
    querySelector(){return null}
    scrollIntoView(){}
    cloneNode(){return new Element()}
    querySelectorAll(){return []}
    addEventListener(){}
  }
  const fixture={people:[{name:'Aelyth',notes:'',art:''}],art:'',scene:'At the cave.',titleInput:'Cave',
    places:'',gear:'',journal:'',canonCheckpointV4:true,canonV9:true,restoredCheckpoint12:true,
    visualLocation:'Cave',dmChoices:['Search','Wait','Retreat'],
    rpg:{silver:12,gold:101},inventory:[{name:'Test key',qty:1}],abilities:[],
    dmTurns:[{role:'dm',text:'The brass lantern opens the forgotten crypt.'},
      {role:'dm',text:'State changes: Stats: Silver: +7, Gold: +10.STATE_JSON: {"silver":19,"gold":111}'},
      {role:'dm',text:'State changes: Stats: Silver: +3, Gold: +5.STATE_JSON: {"silver":22,"gold":116}'},
      ...Array.from({length:9},()=>({role:'dm',text:'An ordinary passage.'}))]};
  const store=new Map([['hc2',JSON.stringify(fixture)]]);
  const storage={getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
  const html=fs.readFileSync(__dirname+'/index.html','utf8');
  assert.match(html,/<script src="campaign-tracker\.js\?v=1"><\/script><script>/);
  const play=html.slice(html.indexOf('<section id="Play">'),html.indexOf('<section id="Map"'));
  assert.ok(play.indexOf('id="dmChoices"') < play.indexOf('id="dmAction"'));
  assert.ok(play.indexOf('id="dmAction"') < play.indexOf('id="dmLog"'));
  assert.ok(play.indexOf('id="dmLog"') < play.indexOf('id="visualStage"'));
  const game=html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const tracker=fs.readFileSync(__dirname+'/campaign-tracker.js','utf8');
  let malformed=false, prompt;
  const reply=()=> {
    const header='The party finds a lantern.\nCHOICES_JSON: ["Inspect","Wait","Retreat"]';
    return malformed?header:header+'\nSTATE_JSON: '+JSON.stringify({stats:{},deltas:{gold:5,xp:12},
      gear:[{name:'Lantern',qty:1}],learned:[],quests:[{title:'Test quest',status:'active',deadline:'Dawn'}],
      memory:[{kind:'clue',subject:'Brass lantern',detail:'Opens the crypt.'}],
      time:'Day 3, 8 PM',elapsedMinutes:2,event:'The party finds the lantern.'})+'\nLOCATION: The cave\nSCENE: ruins';
  };
  const load=()=>{
    const nodes=new Map(), get=k=>{if(!nodes.has(k))nodes.set(k,new Element());return nodes.get(k)};
    const document={getElementById:get,querySelector:s=>get(s),querySelectorAll:()=>[],createElement:()=>new Element(),
      createElementNS:()=>new Element(),createTextNode:text=>({textContent:text}),addEventListener(){}};
    const env={document,localStorage:storage,sessionStorage:{...storage,getItem:()=>null},URL,console,Element,
      setTimeout,clearTimeout,addEventListener(){},fetch:async (_,req)=>{
        prompt=JSON.parse(req.body).prompt;
        return {ok:true,json:async()=>({text:reply()})};
      }};
    env.window=env;
    vm.createContext(env);
    vm.runInContext(tracker+'\n'+game,env);
    return {get,env};
  };
  let {get}=load();
  assert.equal(get('liveGame').hidden,false,'Existing campaign should open ready to play');
  get('resumeBtn').onclick();
  get('dmPassword').value='fake-password';
  get('dmAction').value='Look for the brass lantern';
  await get('dmSend').onclick();
  assert.match(get('dmStatus').textContent,/Turn and campaign record saved/);
  let save=JSON.parse(store.get('hc2'));
  assert.equal(save.rpg.gold,121);
  assert.equal(save.rpg.silver,22);
  assert.equal(save.dmTurns.length,fixture.dmTurns.length+2);
  assert.equal(get('dmLog').children[0].children[1].textContent,'The party finds a lantern.');
  assert.equal(get('dmLog').children.at(-1).children[1].textContent,fixture.dmTurns[0].text);
  assert.equal(save.campaign.events[0].unbased.xp,12);
  assert.equal(save.quests[0].deadline,'Dawn');
  assert.match(prompt,/olderEvidence.*forgotten crypt/);
  malformed=true;get('dmAction').value='Investigate';
  await get('dmSend').onclick();
  assert.match(get('dmStatus').textContent,/No turn was committed/);
  assert.deepEqual(JSON.parse(store.get('hc2')),save);
  await get('dmBegin').onclick();
  assert.match(get('dmStatus').textContent,/Choices refreshed/);
  assert.equal(get('dmLog').children[0].textContent,'The party finds a lantern.');
  assert.deepEqual(JSON.parse(store.get('hc2')).campaign,save.campaign);
  ({get}=load());
  get('memorySearch').value='brass lantern';
  get('memorySearch').oninput();
  assert.ok(get('memoryResults').children.some(x=>x.children[1].textContent.includes('Opens the crypt.')));
});
