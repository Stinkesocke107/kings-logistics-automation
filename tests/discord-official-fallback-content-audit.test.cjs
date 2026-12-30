'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {trustedOfficialFallback,trustedVerifiedMap,verifyOfficialFallback}=
  require('../discord-publication-content-audit');
const {membershipChangeField,milestoneField}=require('../official-membership-statistics');
const NOW=Date.parse('2026-11-26T22:58:00.000Z');
const AT=new Date(NOW-45000).toISOString();
const stamp=Math.floor(Date.parse(AT)/1000);
const NAMES=['Live Tracker','Advanced Statistics','Central Overview'];
function official(){
 return {version:1,source:'truckersmp-official-v2',
   sourceMode:'map-independent',updatedAt:AT,vtcMemberCount:110,
   kingsOnline:null,allTruckersMpPlayers:1281,ets2AllPlayers:1239,
   atsAllPlayers:42,activeTruckersMpServers:10,
   membershipObservations:{version:1,source:'truckersmp-official-v2',days:[{date:AT.slice(0,10),firstAt:new Date(Date.parse(AT)-3600000).toISOString(),firstCount:109,lastAt:AT,lastCount:110}]}};
}
function delivery(){
 return {version:1,mode:'fallback-delivered',
   source:'official-vtc-and-servers',checkedAt:new Date(NOW-30000).toISOString(),
   allDisplaysVerified:true,displaysVerified:[...NAMES],
   livePlayerCountsAvailable:false,
   sourceSnapshotAt:'2026-11-18T16:00:21.037Z',currentSourceAt:AT};
}
function embed(label='Live Tracker',o=official()){
 return {embeds:[{title:'👑 Kings '+label+' — Official Data',
   description:'✅ Map-independent Tracker active. No live-map connection is required. Individual Kings Drivers online and live locations cannot be measured by this feed.',
   fields:[
     {name:'Official Tracker data refreshed',value:'<t:'+stamp+':F> (<t:'+stamp+':R>)'},
     {name:'Kings Drivers currently online',value:'**Unavailable — not zero**'},
     {name:'Kings VTC membership (official TruckersMP)',
       value:'**'+o.vtcMemberCount+' registered VTC members** — verified <t:'+stamp+':R>'},
     {name:'ALL TruckersMP players online (not Kings Drivers)',
       value:'**'+o.allTruckersMpPlayers+' players** across '+o.activeTruckersMpServers+
        ' online servers (ETS2: **'+o.ets2AllPlayers+'** · ATS: **'+o.atsAllPlayers+
        '**) — <t:'+stamp+':R>'},
     ...(label==='Advanced Statistics'?[membershipChangeField(o.membershipObservations),milestoneField(o.vtcMemberCount,o.updatedAt)]:[])
   ],
   footer:{text:'Kings Systems | Official TruckersMP source; Kings player presence unavailable without verified player data.'}}]};
}
test('three synchronized official-source fallback displays are validated without inventing Kings online presence',()=>{
 const o=official(),d=delivery();
 assert.deepEqual(trustedOfficialFallback(o,d,NOW),o);
 for(const label of NAMES)assert.equal(verifyOfficialFallback(embed(label),label,o),null);
 assert.equal(o.kingsOnline,null);
 assert.notEqual(d.sourceSnapshotAt,o.updatedAt);
});
test('read-only audit refuses stale, partial, forged or contradictory source proof',()=>{
 const o=official(),d=delivery();
 const invalid=[
  [{...o,kingsOnline:3},d],
  [{...o,updatedAt:'2026-11-17T20:00:00.000Z'},d],
  [{...o,vtcMemberCount:-1},d],
  [{...o,allTruckersMpPlayers:999},d],
  [{...o,sourceMode:'map-live'},d],
  [o,{...d,currentSourceAt:'2026-11-26T22:56:00.000Z'}],
  [o,{...d,mode:'fallback-incomplete'}],
  [o,{...d,allDisplaysVerified:false}],
  [o,{...d,displaysVerified:NAMES.slice(1)}],
  [o,{...d,displaysVerified:[NAMES[0],NAMES[0],NAMES[2]]}],
  [o,{...d,checkedAt:'2026-11-18T16:00:00Z'}],
  [o,{...d,livePlayerCountsAvailable:true}],
  [o,{...d,source:'status-only'}]
 ];
 for(const [value,proof] of invalid)
   assert.equal(trustedOfficialFallback(value,proof,NOW),null);
});
test('actual Discord content must match the official VTC count, global totals and unavailable Kings online field',()=>{
 const o=official();
 const good=embed('Advanced Statistics');
 assert.equal(verifyOfficialFallback(good,'Advanced Statistics',o),null);
 const mutate=fn=>{
   const modified=structuredClone(good);
   fn(modified.embeds[0]);
   return verifyOfficialFallback(modified,'Advanced Statistics',o);
 };
 assert.equal(mutate(e=>{e.fields[1].value='**1281 Kings online**'}),'official-kings-online-unavailable-missing');
 assert.equal(mutate(e=>{e.fields[2].value='**109 registered VTC members**'}),'official-vtc-membership-mismatch');
 assert.equal(mutate(e=>{e.fields[3].value='**1299 players**'}),'official-global-population-mismatch');
 assert.equal(mutate(e=>{e.title='Kings Advanced Statistics — Live Data Unavailable'}),'official-title-missing');
 assert.equal(mutate(e=>{e.description='Latest live statistics'}),'official-source-limits-missing');
 assert.equal(mutate(e=>{e.fields.push(e.fields[1])}),'official-fields-duplicate');
});
test('membership-only fallback never claims unverified global player totals',()=>{
 const o={...official(),allTruckersMpPlayers:null,
   ets2AllPlayers:null,atsAllPlayers:null,activeTruckersMpServers:null};
 const d={...delivery(),source:'official-vtc-only'};
 assert.deepEqual(trustedOfficialFallback(o,d,NOW),o);
 const m=embed('Central Overview',o);
 m.embeds[0].fields.pop();
 assert.equal(verifyOfficialFallback(m,'Central Overview',o),null);
 m.embeds[0].fields.push({name:'ALL TruckersMP players online (not Kings Drivers)',value:'**0 players**'});
 assert.equal(verifyOfficialFallback(m,'Central Overview',o),'unverified-global-online-number-present');
});
test('full map must present consistent fresh snapshot, statistics and delivery proof',()=>{
 const tracker={updatedAt:AT,online:3,members:110};
 const stats={sourceSnapshotAt:AT};
 const d={version:1,mode:'verified-live',source:'verified-map',
   checkedAt:new Date(NOW-10000).toISOString(),
   allDisplaysVerified:true,displaysVerified:[...NAMES],
   livePlayerCountsAvailable:true,sourceSnapshotAt:AT,currentSourceAt:AT};
 assert.equal(trustedVerifiedMap(d,tracker,stats,NOW),true);
 assert.equal(trustedVerifiedMap({...d,sourceSnapshotAt:'yesterday'},tracker,stats,NOW),false);
 assert.equal(trustedVerifiedMap({...d,currentSourceAt:'yesterday'},tracker,stats,NOW),false);
 assert.equal(trustedVerifiedMap(d,{...tracker,online:111},stats,NOW),false);
 assert.equal(trustedVerifiedMap(d,tracker,{sourceSnapshotAt:null},NOW),false);
});

test('observed Tracker fallback is independently verified without certifying a full census',()=>{
 const o=official(),d={...delivery(),observedMapDisplay:{status:'observed-only',complete:false,observedAt:new Date(Date.parse(AT)+1000).toISOString(),displayedLinks:1}};
 const msg=embed();
 msg.embeds[0].title='👑 Kings Live Tracker — Observed Drivers';
 msg.embeds[0].description='Fresh TruckersMP map observations from <t:'+Math.floor(Date.parse(d.observedMapDisplay.observedAt)/1000)+':R>. Only roster-matched players actually returned by the map are listed below. **The complete Kings online count is unavailable; unlisted members are not considered offline.** Statistics remain unchanged until full coverage is verified.';
 msg.embeds[0].footer={text:'Kings Systems | Map observations only — not a complete online census.'};
 msg.embeds.push({title:'ETS2 — Simulation — 1 observed',description:'[Live Map](https://map.truckersmp.com/?follow=123)'});
 assert.equal(verifyOfficialFallback(msg,'Live Tracker',o,d,NOW),null);
 assert.equal(verifyOfficialFallback(msg,'Live Tracker',o,null,NOW),'official-title-missing');
 assert.equal(verifyOfficialFallback(msg,'Live Tracker',o,{...d,observedMapDisplay:{...d.observedMapDisplay,complete:true}},NOW),'observed-map-proof-unverified');
 assert.equal(verifyOfficialFallback({...msg,embeds:[msg.embeds[0]]},'Live Tracker',o,d,NOW),'observed-map-link-count-mismatch');
 assert.equal(verifyOfficialFallback({...msg,content:'[123](https://map.truckersmp.com/?follow=123)'},'Live Tracker',o,d,NOW),'observed-map-link-count-mismatch');
 const zero={...d,observedMapDisplay:{...d.observedMapDisplay,displayedLinks:0}};
 const zeroEmbed={...msg.embeds[0],description:msg.embeds[0].description+' This is not a verified zero-online result.'};
 assert.equal(verifyOfficialFallback({embeds:[zeroEmbed]},'Live Tracker',o,zero,NOW),null);
 assert.equal(verifyOfficialFallback({embeds:[msg.embeds[0]]},'Live Tracker',o,zero,NOW),'observed-map-link-count-mismatch');
});
test('official statistics coverage is validated independently but does not refresh full map statistics',()=>{
 const o=official(),msg=embed('Advanced Statistics',o);
 assert.equal(verifyOfficialFallback(msg,'Advanced Statistics',o,delivery(),NOW),null);
 assert.equal(verifyOfficialFallback(msg,'Advanced Statistics',{...o,membershipObservations:undefined},delivery(),NOW),'official-membership-history-unverified');
 const broken=structuredClone(msg);broken.embeds[0].fields.find(f=>f.name==='Observed VTC membership change (UTC)').value='All days verified';
 assert.equal(verifyOfficialFallback(broken,'Advanced Statistics',o,delivery(),NOW),'official-membership-statistics-mismatch');
 assert.equal(verifyOfficialFallback(msg,'Advanced Statistics',{...o,membershipObservations:{...o.membershipObservations,days:o.membershipObservations.days.map(d=>({...d,lastCount:109}))}},delivery(),NOW),'official-membership-history-unverified');
});

test('official statistics use exact captured milestone observation even when current journal advances',()=>{
 const {captureMilestoneObservation,milestoneFieldFromObservation}=require('../official-membership-statistics');
 const S=require('../discord-milestone-state');
 const at=new Date(Date.parse(AT)-60000).toISOString();
 const old=S.initialize({version:2,memberCountAtLastUpdate:110,reachedMilestones:[]},{at,registerAt:at,community:632,drivers:72,trials:0,bots:18});
 const later=S.transition(old,{at:AT,registerAt:AT,community:633,drivers:73,trials:0,bots:18},'100:1');
 const projection=captureMilestoneObservation(AT,old);
 const o={...official(),statisticsMilestoneObservation:projection};
 const msg=embed('Advanced Statistics',o);
 msg.embeds[0].fields=msg.embeds[0].fields.map(f=>f.name==='Next Milestone'?milestoneFieldFromObservation(projection,AT):f);
 assert.equal(verifyOfficialFallback(msg,'Advanced Statistics',o,delivery(),NOW,later),null);
 assert.match(projection.progress.at,/2026-11-26/);
 const recalc={...o};delete recalc.statisticsMilestoneObservation;
 assert.equal(verifyOfficialFallback(msg,'Advanced Statistics',recalc,delivery(),NOW,later),'official-membership-statistics-mismatch');
 assert.equal(verifyOfficialFallback(msg,'Advanced Statistics',{...o,statisticsMilestoneObservation:{...projection,sourceAt:at}},delivery(),NOW,later),'official-milestone-projection-unverified');
 const edited=structuredClone(msg);edited.embeds[0].fields.find(f=>f.name==='Next Milestone').value='Wrong';
 assert.equal(verifyOfficialFallback(edited,'Advanced Statistics',o,delivery(),NOW,later),'official-membership-statistics-mismatch');
});
