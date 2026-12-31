'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {parsePanel,reconciliation,discover,confirmedMonthPreview,renderEmbeds,publishConfirmed,publishLiveProjection,sourceSnapshotField,retainedLiveField,safeEmbedShapeDiagnostic,LIVE_FIELD}=require('../convoy-statistics-existing-panel');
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


const LIVE_NOW=Date.parse('2026-12-02T08:00:00Z');
function live(now=LIVE_NOW){
 const at=n=>new Date(now-n*60000).toISOString();
 return {version:2,runId:'1234',sourceAt:at(2),finalizedAt:at(1),overviewAt:at(.5),
   calendarVerifiedAt:at(.4),overviewReadbackAt:at(.3),tracked:3,scheduled:2,readyForApproval:0,
   needsInformation:0,completed:1,futureUnclassified:0,futureDaysRequiringReview:0,
   futureDaysOverDailyLimit:0,futureDaysWithShortDepartureGap:0,futurePartnerMonthsOver30:0,
   futureExternalMonthsOver30:0,currentNotices:0,
   statistics:{month:'2026-12',total:3,kings:1,partner:1,external:1,unclassified:0,
     completed:1,cancelled:1,confirmedSlots:2,elapsed:1,undated:0}};
}
test('v3 live generation preserves exact UTC statistics even if the invitation source is unavailable',()=>{
 const previous=live(),current={...previous,version:3,invitation:null};
 assert.deepEqual(sourceSnapshotField(current,LIVE_NOW),sourceSnapshotField(previous,LIVE_NOW));
});
test('live projection changes only a single aggregate field on the existing statistics message; durable history stays exact',async()=>{
 const f=publishFixture(),target=await discover(f.get);
 const before=structuredClone(target.message.embeds),args={...f,target,live:live(),runId:'1234',now:LIVE_NOW};
 const first=await publishLiveProjection(args);
 assert.equal(first.unchanged,false);
 const after=await discover(f.get);
 assert.deepEqual(after.panel,target.panel);
 assert.deepEqual(after.message.embeds.slice(1),before.slice(1));
 assert.deepEqual({...after.message.embeds[0],fields:after.message.embeds[0].fields.filter(x=>x.name!==LIVE_FIELD)},before[0]);
 assert.match(retainedLiveField(after.message.embeds).value,/registered claims/);
 assert.match(retainedLiveField(after.message.embeds).value,/not attendance or historical totals/);
 assert.equal((await publishLiveProjection({...args,target:after})).unchanged,true);
 assert.equal(f.writes(),1);
 // The existing historical refresh preserves the separately verified field.
 const field=retainedLiveField(after.message.embeds);
 await publishConfirmed({...f,document:confirmedDoc,report:publishedReport,now:LIVE_NOW});
 const updated=await discover(f.get);
 assert.deepEqual(retainedLiveField(updated.message.embeds),field);
 assert.equal(updated.panel.total.total,417);
});
test('Discord readback default embed metadata is accepted without PATCHing flags or dropping content',async()=>{
 const f=publishFixture();
 const metadata=m=>({...m,embeds:m.embeds.map((e,i)=>({...e,type:'rich',flags:0,content_scan_version:[0,null,''][i%3]}))});
 const get=async route=>{const r=await f.get(route);return Array.isArray(r)?r.map(m=>m.embeds?metadata(m):m):r.embeds?metadata(r):r;};
 const patch=async(route,body)=>{
  assert.ok(body.embeds.every(e=>!Object.hasOwn(e,'flags')&&!Object.hasOwn(e,'type')&&!Object.hasOwn(e,'content_scan_version')));
  await f.patch(route,body);
 };
 const target=await discover(get);
 const args={get,patch,target,live:live(),runId:'1234',now:LIVE_NOW};
 await publishLiveProjection(args);
 const stored=await discover(get);
 assert.deepEqual(stored.panel,target.panel);
 assert.equal((await publishLiveProjection({...args,target:stored})).unchanged,true);
 assert.equal(f.writes(),1);
 for(const extra of [{flags:1},{content_scan_version:1},{content_scan_metadata:{flags:1}},{video:{url:'https://example.invalid'}},{type:'link'}]){
  const bad={...stored,message:metadata(stored.message)};
  bad.message.embeds[0]={...bad.message.embeds[0],...extra};
  await assert.rejects(publishLiveProjection({...args,target:bad}),/LIVE_PANEL_EMBED_(METADATA|PROPERTIES)/);
 }
 assert.equal(f.writes(),1);
});
test('schema-only diagnostics count known optional properties without emitting message data or unknown key names',()=>{
 const result=safeEmbedShapeDiagnostic([{title:'Private title',url:null,author:{name:'Private name'},content_scan_version:0,privateKey:'Private detail',fields:[{name:'Private field',value:'Private value'}]}]);
 assert.match(result,/unknown=1/);
 assert.match(result,/url=1\/0/);
 assert.match(result,/author=0\/1/);
 assert.match(result,/content_scan_version=1\/0/);
 assert.doesNotMatch(result,/Private|privateKey/);
});
test('wrong run, stale or old schema, wrong month, non-owned, drift, invalid shape and bad readback block live publication',async()=>{
 const f=publishFixture(),target=await discover(f.get);
 const args={...f,target,live:live(),runId:'1234',now:LIVE_NOW};
 const {statistics,...v1}=live();v1.version=1;
 for(const change of [
  {runId:'wrong'},{now:LIVE_NOW+16*60000},{clock:()=>LIVE_NOW+16*60000},{live:v1},
  {live:{...live(),statistics:{...statistics,month:'2026-11'}}},{target:{...target,ownerMatches:false}},
  {live:{...live(),statistics:{...statistics,total:99}}},
  {get:async r=>{const m=await f.get(r);if(r==='/channels/'+C+'/messages/'+M)m.embeds[0].title='Other';return m;}},
  {target:{...target,message:{...target.message,embeds:target.message.embeds.map((x,i)=>i?x:{...x,image:{url:'https://example.invalid'}})}}}
 ])await assert.rejects(publishLiveProjection({...args,...change}),/unverified/);
 assert.equal(f.writes(),0);
 await assert.rejects(publishLiveProjection({...args,patch:async()=>{}}),/LIVE_PANEL_READBACK/);
});
test('existing stats publisher refuses unknown or duplicate snapshot fields rather than overwriting them',()=>{
 const field=sourceSnapshotField(live(),LIVE_NOW);
 const m=message();
 m.embeds[0].fields.push(field,field);
 assert.throws(()=>retainedLiveField(m.embeds),/LIVE_FIELD/);
 m.embeds[0].fields.pop();
 m.embeds[0].fields[1]={...field,value:'unverified data'};
 assert.throws(()=>retainedLiveField(m.embeds),/LIVE_FIELD/);
});
test('live stats runs only after successful live Convoy producer and shares historical publication concurrency',()=>{
 const fs=require('node:fs');
 const checker=fs.readFileSync('.github/workflows/convoy-checker.yml','utf8');
 const job=checker.slice(checker.indexOf('  convoy-statistics-live:'));
 assert.match(job,/needs.check-convoys.result == 'success'/);
 assert.match(job,/needs.check-convoys.outputs.dry_run == 'false'/);
 assert.match(job,/KINGS_CONVOY_LIVE_RUN_ID: .*github.run_id/);
 assert.match(job,/contents: read/);
 assert.match(job,/group: kings-convoy-statistics-panel/);
 assert.match(job,/run: node convoy-statistics-monthly.js publish-live/);
 assert.doesNotMatch(job,/convoy-checker.js|convoy-truckersmp-sync.js|git commit|prepare|cleanup|DELETE|POST/);
 const historical=fs.readFileSync('.github/workflows/event-leadership-reports.yml','utf8');
 for(const name of ['convoy_statistics_existing_panel','convoy_statistics_monthly']){
  const start=historical.indexOf('  '+name+':'),end=historical.indexOf('    steps:',start);
  assert.match(historical.slice(start,end),/group: kings-convoy-statistics-panel/);
 }
});

test('new management participation plan reaches the existing live Statistics field without changing durable historical totals',async()=>{
 const f=publishFixture(),target=await discover(f.get);
 const generation={...live(),version:4,invitation:null,participationPlan:{month:'2026-12',currentMonth:4,nextMonth:20,laterMonths:3,undated:1,pendingEventLink:2,total:28,currentYear:4,nextYear:23,laterYears:0}};
 const before=structuredClone(target.panel);
 const field=sourceSnapshotField(generation,LIVE_NOW);
 assert.match(field.value,/Year plan \(remaining UTC months\): \*\*2026 4\*\* · \*\*2027 23\*\*/);
 assert.match(field.value,/Kings plan \(non-cancelled\): \*\*28\*\* · current 4 · next 20 · later 3 · undated 1 · no Event link 2/);
 await publishLiveProjection({...f,target,live:generation,runId:'1234',now:LIVE_NOW});
 const after=await discover(f.get);
 assert.deepEqual(after.panel,before);
 assert.deepEqual(retainedLiveField(after.message.embeds),field);
 assert.throws(()=>retainedLiveField([{title:'Kings Logistics — Convoy Statistics',fields:[{...field,value:field.value.replace('**28**','**29**')}]}]),/LIVE_FIELD/);
 // A historic refresh preserves the new field identically.
 await publishConfirmed({...f,document:confirmedDoc,report:publishedReport,now:LIVE_NOW});
 assert.deepEqual(retainedLiveField((await discover(f.get)).message.embeds),field);
});


test('CEO-confirmed 2026 annual total is published separately from all recorded counts and persists across both publishers',async()=>{
 const {attachConfirmedYears,ANNUAL_FIELD}=require('../convoy-statistics-existing-panel');
 const document=require('../data/convoy-statistics-confirmed-months.json');
 assert.deepEqual(document.years,[{year:'2026',total:383,authority:'ceo-confirmed-annual-participation',confirmedOn:'2026-12-31',scope:'owner-calculated-events-organised-and-attended',monthBreakdown:null,categoryBreakdown:null,platformBreakdown:null}]);
 const now=Date.parse('2026-12-31T12:00:00Z');
 const f=publishFixture();
 const target=await discover(f.get);
 const historic=structuredClone(target.panel);
 const args={...f,target,live:live(now),runId:'1234',document,now};
 await publishLiveProjection(args);
 const after=await discover(f.get);
 assert.deepEqual(after.panel,historic);
 const summary=after.message.embeds[0].fields.find(x=>x.name===ANNUAL_FIELD);
 assert.match(summary.value,/2026: 383 events/);
 assert.match(summary.value,/Recorded monthly breakdown: 252 · 131 events not yet reconciled/);
 assert.match(after.message.embeds[1].description,/Recorded Total/);
 assert.match(after.message.embeds[1].fields.find(x=>x.name===ANNUAL_FIELD).value,/2026: 383 events/);
 assert.match(after.message.embeds.at(-1).fields.find(x=>x.name==='Records').value,/Most Active Recorded Year/);
 assert.equal((await publishLiveProjection({...args,target:after})).unchanged,true);
 const liveField=retainedLiveField(after.message.embeds);
 await publishConfirmed({...f,document,report:publishedReport,now});
 const updated=await discover(f.get);
 assert.equal(updated.panel.years['2026'].total,296);
 assert.equal(updated.panel.total.total,439);
 assert.match(updated.message.embeds[0].fields.find(x=>x.name===ANNUAL_FIELD).value,/Recorded monthly breakdown: 296 · 87 events not yet reconciled/);
 assert.deepEqual(retainedLiveField(updated.message.embeds),liveField);
 assert.deepEqual(attachConfirmedYears(updated.message.embeds,document,now),updated.message.embeds);
});

test('owner annual confirmation cannot fabricate monthly, type or platform counts or silently accept duplicates',()=>{
 const {attachConfirmedYears}=require('../convoy-statistics-existing-panel');
 const d=require('../data/convoy-statistics-confirmed-months.json'),r=d.years[0],now=Date.parse('2026-12-31T12:00:00Z');
 for(const years of [[r,r],[{...r,total:383.5}],[{...r,monthBreakdown:{'2026-12':64}}],[{...r,categoryBreakdown:{kings:383}}],[{...r,platformBreakdown:{TruckersMP:383}}],[{...r,confirmedOn:'2027-01-01'}],[{...r,confirmedOn:'2026-11-31'}],[{...r,year:2026}],[{...r,year:'2023'}]]){
  assert.throws(()=>attachConfirmedYears(message().embeds,{version:1,years},now),/OWNER_ANNUAL/);
 }
 const unchanged=attachConfirmedYears(message().embeds,{version:1,years:[{...r,total:252}]},now);
 assert.match(unchanged[0].fields[0].value,/monthly figures reconcile/);
 const below=attachConfirmedYears(message().embeds,{version:1,years:[{...r,total:200}]},now);
 assert.match(below[0].fields[0].value,/52 recorded events above confirmed total/);
 assert.deepEqual(parsePanel({embeds:below}),parsePanel(message()));
});
