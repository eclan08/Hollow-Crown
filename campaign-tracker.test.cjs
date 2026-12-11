const test = require('node:test');
const assert = require('node:assert/strict');
const {apply, decode, migrate, memoryContext} = require('./campaign-tracker.js');
const choices=['Investigate','Retreat','Wait'];
const patch={stats:{},deltas:{},gear:[],learned:[],quests:[],memory:[],time:null,elapsedMinutes:null,event:'The door remains shut.'};
const reply=(change={},head='The stone door stays shut.')=>head+'\nCHOICES_JSON: '+JSON.stringify(choices)+'\nSTATE_JSON: '+JSON.stringify({...patch,...change})+'\nLOCATION: The cave\nSCENE: ruins';

test('reconciles only corroborated ledger deltas, preserves transcript, and never replays migration',()=>{
 const state={rpg:{silver:12,gold:101},dmTurns:[
  {role:'dm',text:'You find a small purse.\n\nState changes: Time: Evening; Stats: Silver: +7, Gold: +10.STATE_JSON: {"silver":19,"gold":111}'},
  {role:'dm',text:'Additional loot.\n\nState changes: Time: Evening; Stats: Silver: +3, Gold: +5.STATE_JSON: {"silver":22,"gold":116}'}
 ]};
 const upgraded=migrate(state);
 assert.deepEqual(upgraded.rpg,{silver:22,gold:116});
 assert.equal(upgraded.dmTurns,state.dmTurns);
 assert.deepEqual(state.rpg,{silver:12,gold:101});
 assert.equal(migrate(upgraded),upgraded);
 assert.equal(migrate({...state,rpg:{silver:13,gold:116}}).rpg.silver,13);
 assert.equal(migrate({...state,stateEvents:[{turn:1,changes:['Gold: 100 → 101']}]}).rpg.gold,101);
 assert.equal(migrate({...state,dmTurns:[...state.dmTurns,{role:'dm',text:'State changes: Stats: Silver: +5.STATE_JSON: {"silver":130}'}]}).rpg.silver,12);
});

test('persists a complete played turn non-destructively through save export and reload',()=>{
 const original={rpg:{gold:11,hp:10,maxHp:12},inventory:[{name:'Torch',qty:1},{name:'Old Key',qty:1}],
  abilities:['Sight'],quests:[{title:'Old quest',status:'open',deadline:'Dawn'}],dmTurns:[],extra:'unchanged'};
 const next=apply(original,'Open and search',decode(reply({
  stats:{hp:9},deltas:{gold:5,xp:14},gear:[{name:'Torch',qty:0},{name:'Bracelet',qty:1}],
  learned:['Echo'],quests:[{title:'Old quest',status:'completed'}],time:'Day 3, 9 PM',elapsedMinutes:2,
  memory:[{kind:'personality',subject:'Astra',detail:'Dislikes public praise.'}],event:'The visitor fled.'
 })));
 assert.deepEqual(next.rpg,{gold:16,hp:9,maxHp:12});
 assert.deepEqual(next.inventory.map(i=>i.name),['Old Key','Bracelet']);
 assert.deepEqual(next.abilities,['Sight','Echo']);
 assert.equal(next.quests[0].deadline,'Dawn');
 assert.equal(next.campaign.events[0].unbased.xp,14);
 assert.equal(next.extra,'unchanged');
 assert.equal(original.dmTurns.length,0);
 const restored=JSON.parse(JSON.stringify(next));
 assert.equal(restored.campaign.facts[0].detail,'Dislikes public praise.');
 const second=apply(restored,'Ask about Astra',decode(reply({memory:[{kind:'personality',subject:'Astra',detail:'Dislikes praise but values candor.'}]})));
 assert.equal(second.campaign.facts.length,1);
 assert.equal(second.campaign.facts[0].detail,'Dislikes praise but values candor.');
 assert.equal(second.campaign.events[0].memory[0].detail,'Dislikes public praise.');
 assert.equal(second.campaign.time,'Day 3, 9 PM');
 assert.equal(second.campaign.timeCurrent,false);
});

test('rejects malformed replies, invalid stats, and whole-list replacements before state mutation',()=>{
 const base={rpg:{ap:3},inventory:[{name:'Key',qty:1}]};
 assert.throws(()=>decode(reply().replace('STATE_JSON:', 'CORRUPT:')));
 assert.throws(()=>decode(reply().replace('SCENE: ruins','SCENE: sea')));
 assert.throws(()=>apply(base,'Cast',decode(reply({stats:{ap:-1}}))));
 assert.throws(()=>apply(base,'Cast',decode(reply({stats:{ap:2},deltas:{ap:-1}}))));
 assert.throws(()=>apply(base,'Cast',decode(reply({deltas:{ap:-4}}))));
 assert.throws(()=>apply(base,'Cast',decode(reply({gear:[{name:'Key',qty:1},{name:'key',qty:0}]}))));
 assert.throws(()=>apply(base,'Cast',decode(reply({inventory:[]}))));
 assert.deepEqual(base,{rpg:{ap:3},inventory:[{name:'Key',qty:1}]});
});

test('refresh decoder has no patch and can show options without resolving a turn',()=>{
 assert.deepEqual(decode(reply({stats:{gold:9999}}),true),{narrative:'The stone door stays shut.',choices});
});

test('recalls an old clue outside the recent window within the prompt budget',()=>{
 const filler='Common filler note about ordinary travel. '.repeat(22);
 const state={visualLocation:'Dock',dmTurns:[{role:'dm',text:filler+'The amber keystone opens the forgotten vault. '+filler},
  ...Array.from({length:110},()=>({role:'dm',text:filler}))],
  campaign:{facts:[{kind:'deadline',subject:'Curse',detail:'Expires at dawn.',turn:34}],events:[]}};
 const memory=memoryContext(state,'Look up the amber keystone',4000);
 assert.ok(memory.olderEvidence.some(x=>x.turn===1&&x.excerpt.includes('opens the forgotten vault')));
 assert.equal(memory.facts[0].subject,'Curse');
 assert.ok(JSON.stringify(memory).length<=4000);
});

test('line-based parser accepts pretty JSON but refuses duplicate blocks',()=>{
 const text=reply().replace(JSON.stringify(patch),JSON.stringify(patch,null,2));
 assert.equal(decode(text).patch.event,patch.event);
 assert.throws(()=>decode(text+'\nLOCATION: Elsewhere'),/Duplicate/);
});
