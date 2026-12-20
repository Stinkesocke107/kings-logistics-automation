'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {parsePanel,reconciliation,discover,confirmedMonthPreview,renderEmbeds,publishConfirmed}=require('../convoy-statistics-existing-panel');
const G='1114967437788577792',C='1550619824005062101',M='1550619824005062102',B='1550619824005062103';
function message(){return {id:M,channel_id:C,author:{id:B},embeds:[
 {title:'Kings Logistics — Convoy Statistics',description:'**Total Convoys Attended:** 395\n**Kings Convoys:** 16\n**External Convoys Attended:** 379',fields:[{name:'By Year',value:'2024 — 21 total · 0 Kings · 21 external\n2025 — 122 total · 3 Kings · 119 external\n2026 — 252 total · 13 Kings · 239 external'}]},
 {title:'Convoy Statistics — 2026',description:'**Total:** 252\n**Kings:** 13\n**External:** 239',fields:[{name:'Monthly Statistics',value:'January — 20 total · 1 Kings · 19 external\nFebruary — 22 total · 1 Kings · 21 external\nMarch — 20 total · 1 Kings · 19 external\nApril — 29 total · 1 Kings · 28 external\nMay — 31 total · 2 Kings · 29 external\nJune — 24 total · 1 Kings · 23 external\nJuly — 37 total · 2 Kings · 35 external\nAugust — 27 total · 2 Kings · 25 external\nSeptember — 28 total · 1 Kings · 27 external\nOctober — 14 total · 1 Kings · 13 external'}]},
 {title:'Platforms & Records',fields:[{name:'Platforms',value:'**TruckersMP** — 395'},{name:'Records',value:'Most Active Year: 2026 — 252 convoys'}]}
 ]};}
test('legacy screenshot-format baseline preserves lifetime and older annual totals',()=>{
 const p=parsePanel(message());
 assert.deepEqual(p.total,{total:395,kings:16,external:379});
 assert.equal(p.years['2024'].total,21);
 assert.equal(p.months['2026']['2026-10'].total,14);
 assert.equal(p.platforms.TruckersMP,395);
});
test('refuse inconsistent totals, duplicate years, incomplete months and platform mismatches',()=>{
 for(const edit of [
 m=>m.embeds[0].description=m.embeds[0].description.replace('395','396'),
 m=>m.embeds[0].fields[0].value+='\n2026 — 252 total · 13 Kings · 239 external',
 m=>m.embeds[1].fields[0].value=m.embeds[1].fields[0].value.replace('October — 14 total · 1 Kings · 13 external',''),
 m=>m.embeds[2].fields[0].value='TruckersMP — 394'
 ]){const m=message();edit(m);assert.throws(()=>parsePanel(m),/unverified/);}
});
test('exact read-only discovery, duplicate panels and wrong guild are rejected; foreign publisher not assumed editable',async()=>{
 const get=async route=>{
  if(route==='/users/@me')return {id:B};
  if(route==='/guilds/'+G+'/channels')return [{id:C,type:0,name:'📊-convoy-statistics'}];
  if(route==='/channels/'+C)return {id:C,guild_id:G,type:0,name:'📊-convoy-statistics'};
  if(route==='/channels/'+C+'/messages?limit=100')return [message()];
  if(route==='/channels/'+C+'/messages/'+M)return message();
  throw Error('unexpected GET');
 };
 assert.equal((await discover(get)).ownerMatches,true);
 await assert.rejects(discover(async r=>r.includes('?limit=100')?[message(),{...message(),id:B}]:get(r)),/unverified/);
 await assert.rejects(discover(async r=>r.endsWith('/channels')?[{id:C,guild_id:B,type:0,name:'convoy-statistics'}]:get(r)),/unverified/);
 await assert.rejects(discover(async r=>r==='/channels/'+C?{id:C,guild_id:B,type:0,name:'📊-convoy-statistics'}:get(r)),/CHANNEL_IDENTITY/);
 const foreign=async r=>r==='/users/@me'?{id:C}:get(r);
 assert.equal((await discover(foreign)).ownerMatches,false);
});
test('monthly report overlap is a conflict, not an additive increment',()=>{
 const now=Date.parse('2026-12-02T08:00:00Z');
 const state={durableEventHistory:{version:1,observedAt:new Date(now).toISOString(),completeHistory:false,attendanceVerified:false,deletionAuthorized:false,rows:[]},eventMonthClosures:[{key:'2026-11',claims:{participated:20,types:{kings:1,unclassified:0}}}]};
 const result=reconciliation(parsePanel(message()),state,{publishedMonths:[{key:'2026-10',convoysParticipated:29}]},now);
 assert.equal(result.overlapConflicts,1);assert.equal(result.newClosedCandidates,1);
 assert.equal(result.openMonthObserved,0);
});

test('confirmed November adds only delta and is idempotent on an already updated baseline',()=>{
 const now=Date.parse('2026-12-02T08:00:00Z'),doc={version:1,months:[{key:'2026-11',total:22,kings:0,external:22,authority:'ceo-confirmed-participation',platformBreakdown:null}]};
 const panel=parsePanel(message());
 const first=confirmedMonthPreview(panel,doc,now);
 assert.deepEqual(first.total,{total:417,kings:16,external:401});
 assert.deepEqual(first.years['2026'],{total:274,kings:13,external:261});
 assert.equal(first.changes[0].delta,22);assert.equal(first.publicationAuthorized,false);
 const updated={...panel,total:first.total,years:first.years,months:{'2026':first.months}};
 const second=confirmedMonthPreview(updated,doc,now);
 assert.equal(second.changes[0].delta,0);assert.deepEqual(second.total,first.total);
});
test('confirmed-month reconciliation cannot fabricate a platform split or silently add to missing historical detail',()=>{
 const now=Date.parse('2026-12-02T08:00:00Z'),panel=parsePanel(message());
 const row={key:'2026-11',total:22,kings:0,external:22,authority:'ceo-confirmed-participation',platformBreakdown:null};
 assert.throws(()=>confirmedMonthPreview(panel,{version:1,months:[row,row]},now),/unverified/);
 assert.throws(()=>confirmedMonthPreview(panel,{version:1,months:[{...row,platformBreakdown:{TruckersMP:22}}]},now),/unverified/);
 assert.throws(()=>confirmedMonthPreview(panel,{version:1,months:[{...row,key:'2025-11'}]},now),/unverified/);
});

const confirmedDoc={version:1,months:[{key:'2026-11',total:22,kings:0,external:22,authority:'ceo-confirmed-participation',platformBreakdown:null}]};
const publishedReport={publishedMonths:[{key:'2026-10',convoysParticipated:29}]};
test('professional embeds preserve historic counts, label October conflict and retain unknown platforms internally',()=>{
 const now=Date.parse('2026-12-02T08:00:00Z'),panel=parsePanel(message());
 const embeds=renderEmbeds(panel,confirmedMonthPreview(panel,confirmedDoc,now),publishedReport,now);
 assert.equal(embeds.length,3);assert.ok(embeds.every(e=>e.color===0x182DFF));
 assert.match(embeds[0].footer.text,/2026-10: panel 14 \/ later report 29/);
 assert.match(embeds[1].fields[0].value,/November\*\* — 22 total/);
 const stored=parsePanel({embeds});
 assert.deepEqual(stored.total,{total:417,kings:16,external:401});
 assert.deepEqual(stored.platforms,{TruckersMP:395,Unverified:22});
 assert.match(embeds[2].fields[1].value,/2026-07 — 37 convoys/);
});
function publishFixture(){
 let stored={...message(),content:'Original Kings header'},writes=0,reads=0;
 const get=async route=>{
  if(route==='/users/@me')return {id:B};
  if(route==='/guilds/'+G+'/channels')return [{id:C,type:0,name:'convoy-statistics'}];
  if(route==='/channels/'+C)return {id:C,guild_id:G,type:0,name:'convoy-statistics'};
  if(route==='/channels/'+C+'/messages?limit=100')return [structuredClone(stored)];
  if(route==='/channels/'+C+'/messages/'+M){reads++;return structuredClone(stored);}
  throw Error('unexpected GET');
 };
 const patch=async(route,body)=>{
  assert.equal(route,'/channels/'+C+'/messages/'+M);
  assert.deepEqual(body.allowed_mentions,{parse:[]});assert.equal(body.content,undefined);
  writes++;stored={...stored,embeds:structuredClone(body.embeds)};
 };
 return {get,patch,writes:()=>writes,reads:()=>reads};
}
test('in-place publisher edits only existing bot message, verifies readback and does not repeat the update',async()=>{
 const f=publishFixture(),now=Date.parse('2026-12-02T08:00:00Z');
 const args={...f,document:confirmedDoc,report:publishedReport,now};
 const first=await publishConfirmed(args);
 assert.equal(first.total.total,417);assert.equal(f.writes(),1);assert.equal(first.unchanged,false);
 const second=await publishConfirmed({...args,now:now+60000});
 assert.equal(second.total.total,417);assert.equal(second.unchanged,true);assert.equal(f.writes(),1);
 assert.ok(f.reads()>=6);
});
test('publisher refuses foreign owner, changed original and failed stored readback',async()=>{
 const now=Date.parse('2026-12-02T08:00:00Z'),f=publishFixture();
 const args={...f,document:confirmedDoc,report:publishedReport,now};
 await assert.rejects(publishConfirmed({...args,get:async route=>route==='/users/@me'?{id:C}:f.get(route)}),/unverified/);
 assert.equal(f.writes(),0);
 await assert.rejects(publishConfirmed({...args,patch:async()=>{}}),/unverified/);
 const g=publishFixture();let n=0;
 await assert.rejects(publishConfirmed({...args,...g,get:async route=>{
  const m=await g.get(route);if(route==='/channels/'+C+'/messages/'+M&&++n===2)m.content='changed';return m;
 }}),/unverified/);
 assert.equal(g.writes(),0);
});

test('owner October correction adds 22 exactly once, retains November, and keeps unknown platform allocation honest',async()=>{
 const now=Date.parse('2026-12-02T08:00:00Z'),f=publishFixture();
 await publishConfirmed({...f,document:confirmedDoc,report:publishedReport,now});
 const doc={version:1,months:[{key:'2026-10',total:36,kings:1,external:35,authority:'ceo-confirmed-participation',platformBreakdown:null,previousConfirmedBaseline:{total:14,kings:1,external:13}},...confirmedDoc.months]};
 const args={...f,document:doc,report:publishedReport,now};
 const first=await publishConfirmed(args);
 assert.deepEqual(first.total,{total:439,kings:16,external:423});
 const read=await discover(f.get);
 assert.deepEqual(read.panel.years['2026'],{total:296,kings:13,external:283});
 assert.equal(read.panel.months['2026']['2026-10'].total,36);
 assert.equal(read.panel.months['2026']['2026-11'].total,22);
 assert.deepEqual(read.panel.platforms,{TruckersMP:395,Unverified:44});
 const second=await publishConfirmed(args);
 assert.equal(second.unchanged,true);assert.equal(f.writes(),2);
 const wrong={...doc,months:[{...doc.months[0],previousConfirmedBaseline:{total:29,kings:1,external:28},total:51,external:50}]};
 assert.throws(()=>confirmedMonthPreview(read.panel,wrong,now),/unverified/);
});

test('public platform field omits unknown bucket, retains residual internally and rejects unexplained deficits',()=>{
 const now=Date.parse('2026-12-02T08:00:00Z'),panel=parsePanel(message());
 const embeds=renderEmbeds(panel,confirmedMonthPreview(panel,confirmedDoc,now),publishedReport,now);
 assert.equal(embeds[2].fields[0].value,'**TruckersMP** — 395');
 assert.doesNotMatch(JSON.stringify(embeds),/Unverified/i);
 assert.deepEqual(parsePanel({embeds}).platforms,{TruckersMP:395,Unverified:22});
 const bad=structuredClone(embeds);delete bad[2].footer;
 assert.throws(()=>parsePanel({embeds:bad}),/unverified/);
 const tooMany=structuredClone(embeds);tooMany[2].fields[0].value='TruckersMP — 418';
 assert.throws(()=>parsePanel({embeds:tooMany}),/unverified/);
});
