'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mergeHistory}=require('../event-durable-history');
const {prepareState,acknowledge,projection,projectedPanel,validateState,verifyExisting}=require('../convoy-statistics-monthly');
const {renderEmbeds,parsePanel}=require('../convoy-statistics-existing-panel');
const G='1114967437788577792',F='1550619824005062697';
const DEC=Date.parse('2026-12-02T12:00:00Z'),JAN=Date.parse('2027-01-02T12:00:00Z');
const baseline={total:{total:58,kings:1,external:57},years:{'2026':{total:58,kings:1,external:57}},
 months:{'2026':{'2026-10':{total:36,kings:1,external:35},'2026-11':{total:22,kings:0,external:22}}},
 platforms:{TruckersMP:14,Unverified:44}};
const doc={version:1,months:[
 {key:'2026-10',total:36,kings:1,external:35,authority:'ceo-confirmed-participation',platformBreakdown:null,previousConfirmedBaseline:{total:14,kings:1,external:13}},
 {key:'2026-11',total:22,kings:0,external:22,authority:'ceo-confirmed-participation',platformBreakdown:null}]};
function event(id,date,type,status='Scheduled'){
 return {source:'convoy-center',threadId:'777777777777777'+String(id).padStart(3,'0'),eventId:String(id),eventDate:date,departureAtUtc:date+'T18:00:00Z',eventType:type,status,name:'PRIVATE ORIGINAL EVENT'};
}
function ledger(rows,now){
 const threads=rows.map(x=>({threadId:x.threadId,eventId:x.eventId,status:x.status,validation:{parsed:{departureAtUtc:x.departureAtUtc}}}));
 const report={mode:'READ_ONLY',guildId:G,forumId:F,threads,generatedAt:new Date(now-300000).toISOString(),
 finalization:{finalizedAt:new Date(now-120000).toISOString()},summary:{totalThreads:threads.length,actualConvoys:threads.length}};
 const overview={guildId:G,forumId:F,generatedAt:new Date(now-60000).toISOString(),overall:{realConvoySubmissions:threads.length,convoyReadErrors:0,legacyImportedConvoys:0,legacyDuplicatesSuppressed:0},registeredConvoys:rows};
 return mergeHistory(null,report,overview,now);
}
const target=panel=>({ownerMatches:true,panel});
const rows=[event(1,'2026-12-01','Partner Convoy'),event(2,'2026-12-01',null),event(3,'2026-12-01','Kings Convoy','Cancelled'),event(4,'2026-12-03','External Convoy')];
test('first automatic monthly revision is persisted before ack and preserves historical totals and unclassified counts',()=>{
 const s=prepareState(null,target(baseline),doc,ledger(rows,DEC),DEC);
 assert.deepEqual(s.applied,[]);
 assert.deepEqual(s.pending[0],{key:'2026-12',total:2,kings:0,external:1,other:1,categorySplit:{partner:1,external:0},observedAt:new Date(DEC).toISOString(),closed:false,registration:{total:4,kings:1,partner:1,external:1,unclassified:1,completed:0,cancelled:1,confirmedSlots:0}});
 assert.doesNotMatch(JSON.stringify(s),/PRIVATE ORIGINAL EVENT|777777777777777001/);
 const displayed=projectedPanel(s.baseline,s.pending,DEC);
 assert.deepEqual(displayed.total,{total:60,kings:1,external:58,other:1});
 assert.deepEqual(displayed.months['2026']['2026-10'],baseline.months['2026']['2026-10']);
 assert.equal(displayed.months['2026']['2026-11'].total,22);
 assert.equal(displayed.platforms.TruckersMP,14);
 assert.equal(displayed.platforms.Unverified,46);
 const embeds=renderEmbeds(s.baseline,projection(s.baseline,s.pending),{},DEC);
 assert.match(embeds[0].footer.text,/Partner 1 · External 0/);
 assert.match(embeds.find(e=>e.title==='Convoy Statistics — 2026').fields.find(f=>f.name==='Verified category breakdown').value,/Partner 1 · External 0 · Combined legacy 57\nDecember: Partner 1 · External 0/);
 assert.match(embeds[0].description,/Recorded Unclassified Convoys:\*\* 1/);
 assert.doesNotMatch(embeds.at(-1).fields[0].value,/Unverified/);
 assert.deepEqual(parsePanel({embeds}),displayed);
 assert.deepEqual(prepareState(s,target(baseline),doc,ledger(rows,DEC),DEC),s);
 assert.deepEqual(prepareState(s,target(displayed),doc,ledger(rows,DEC),DEC),s);
 assert.throws(()=>acknowledge(s,baseline,DEC),/unverified/);
 const applied=acknowledge(s,displayed,DEC);
 assert.equal(applied.pending,null);
 assert.deepEqual(prepareState(applied,target(displayed),doc,ledger(rows,DEC+1000),DEC+1000),applied);
});
test('new month closes the prior observed month, retains immutable aggregate, and starts the next open month',()=>{
 const s=prepareState(null,target(baseline),doc,ledger(rows,DEC),DEC);
 const applied=acknowledge(s,projectedPanel(baseline,s.pending,DEC),DEC);
 const janRows=[...rows,event(5,'2027-01-01','Kings Convoy')];
 const next=prepareState(applied,target(projectedPanel(baseline,applied.applied,DEC)),doc,ledger(janRows,JAN),JAN);
 assert.equal(next.pending[0].key,'2026-12');assert.equal(next.pending[0].closed,true);assert.equal(next.pending[0].total,3);
 assert.deepEqual(next.pending[0].categorySplit,{partner:1,external:1});
 assert.equal(next.pending[1].key,'2027-01');assert.equal(next.pending[1].total,1);
 const live=projectedPanel(baseline,next.pending,JAN);
 assert.deepEqual(live.years['2027'],{total:1,kings:1,external:0});
 assert.deepEqual(live.total,{total:62,kings:2,external:59,other:1});
 const committed=acknowledge(next,live,JAN);
 const future=prepareState(committed,target(live),doc,ledger([event(5,'2027-01-01','Kings Convoy')],JAN+1000),JAN+1000);
 assert.deepEqual(future.applied,committed.applied);
 assert.equal(future.pending,null);
});
test('refuse unexplained panel drift, skipped months, changed owner totals and lost prior-month participation',()=>{
 const s=prepareState(null,target(baseline),doc,ledger(rows,DEC),DEC);
 const live=projectedPanel(baseline,s.pending,DEC);
 const applied=acknowledge(s,live,DEC);
 assert.throws(()=>prepareState(applied,target(baseline),doc,ledger(rows,DEC),DEC),/unverified/);
 assert.throws(()=>prepareState(null,target(baseline),doc,ledger(rows,JAN),JAN),/unverified/);
 assert.throws(()=>prepareState(applied,target(live),doc,ledger([],JAN),JAN),/unverified/);
 assert.throws(()=>prepareState(applied,target(live),{version:1,months:[{...doc.months[0],total:37,external:36}]},ledger(rows,DEC),DEC),/unverified/);
 assert.throws(()=>validateState({...applied,pending:[{...applied.applied[0],total:99}]}),/unverified/);
});

test('closed-month membership digest distinguishes a swapped occurrence even when aggregate counts match',()=>{
 const {membership}=require('../convoy-monthly-membership');
 const a=event(21,'2026-12-01','External Convoy','Completed');
 const b=event(22,'2026-12-01','External Convoy','Completed');
 const ma=membership(ledger([a],JAN),'2026-12',JAN);
 const mb=membership(ledger([b],JAN),'2026-12',JAN);
 assert.equal(ma.total,mb.total);
 assert.notEqual(ma.digest,mb.digest);
 assert.throws(()=>membership(ledger([a],DEC),'2026-12',DEC),/unverified/);
 const initial=prepareState(null,target(baseline),doc,ledger([a],DEC),DEC);
 const applied=acknowledge(initial,projectedPanel(baseline,initial.pending,DEC),DEC);
 const next=prepareState(applied,target(projectedPanel(baseline,applied.applied,DEC)),doc,ledger([a],JAN),JAN);
 assert.equal(next.pending[0].membershipDigest,ma.digest);
 assert.doesNotMatch(JSON.stringify(next),/777777777777777021|PRIVATE ORIGINAL EVENT/);
 assert.throws(()=>validateState({...next,pending:[{...next.pending[0],membershipDigest:'invalid'},next.pending[1]]}),/unverified/);
});
test('cleanup preflight distinguishes historical aggregate-only, exact closed membership, active month, locked and cancelled records',()=>{
 const {preview}=require('../convoy-monthly-cleanup');
 const a=event(21,'2026-12-01','External Convoy','Completed');
 const b=event(22,'2026-12-01','Kings Convoy','Completed');
 const old=event(23,'2026-11-01','External Convoy','Completed');
 const cancel=event(24,'2026-12-01','External Convoy','Cancelled');
 const active=event(25,'2027-01-01','External Convoy','Completed');
 const all=[a,b,old,cancel,active];
 const first=prepareState(null,target(baseline),doc,ledger([a,b,old,cancel],DEC),DEC);
 const applied=acknowledge(first,projectedPanel(baseline,first.pending,DEC),DEC);
 const later=ledger(all,JAN);
 const next=prepareState(applied,target(projectedPanel(baseline,applied.applied,DEC)),doc,later,JAN);
 const committed=acknowledge(next,projectedPanel(baseline,next.pending,JAN),JAN);
 const live=target(projectedPanel(baseline,committed.applied,JAN));
 const report={mode:'READ_ONLY',guildId:G,forumId:F,generatedAt:new Date(JAN-300000).toISOString(),
 threads:all.map(e=>({threadId:e.threadId,eventId:e.eventId,status:e.status,archived:true,locked:e===b,
 validation:{parsed:{departureAtUtc:e.departureAtUtc}}}))};
 const result=preview({state:committed,target:live,ledger:later,report,now:JAN});
 assert.deepEqual(result.months.map(r=>[r.key,r.matched,r.eligible,r.blocked,r.reason]),[
  ['2026-11',false,0,1,'historical-aggregate-only'],['2026-12',true,1,2,'matched']]);
 assert.equal(result.deletionAuthorized,false);assert.equal(result.pruningAuthorized,false);
 const swapped=ledger([{...a,eventType:'Partner Convoy'},b,old,cancel,active],JAN);
 const splitMismatch=preview({state:committed,target:live,ledger:swapped,report,now:JAN});
 assert.equal(splitMismatch.months.find(r=>r.key==='2026-12').reason,'membership-changed');
 assert.equal(splitMismatch.months.find(r=>r.key==='2026-12').eligible,0);
 const altered=ledger([event(29,'2026-12-01','External Convoy','Completed'),b,old,cancel,active],JAN);
 const mismatch=preview({state:committed,target:live,ledger:altered,report,now:JAN});
 assert.equal(mismatch.months.find(r=>r.key==='2026-12').reason,'membership-changed');
 assert.equal(mismatch.months.find(r=>r.key==='2026-12').eligible,0);
 assert.throws(()=>preview({state:next,target:live,ledger:later,report,now:JAN}),/unverified/);
 assert.throws(()=>preview({state:committed,target:target(baseline),ledger:later,report,now:JAN}),/unverified/);
 assert.throws(()=>preview({state:committed,target:live,ledger:later,report:{...report,threads:[{error:true}]},now:JAN}),/unverified/);
});

test('legacy aggregate rows remain readable and invalid category splits fail',()=>{
 const s=prepareState(null,target(baseline),doc,ledger(rows,DEC),DEC);
 const {categorySplit,registration,...legacy}=s.pending[0];
 assert.doesNotThrow(()=>validateState({...s,pending:[legacy]}));
 assert.throws(()=>validateState({...s,pending:[{...legacy,categorySplit:{partner:2,external:0}}]}),/unverified/);
});

test('registration, elapsed claims, completed status, cancellation, slots and unknown attendance are distinct',()=>{
 const events=[{...event(7,'2026-12-01','Kings Convoy','Completed'),confirmedKingsSlot:true},
 {...event(8,'2026-12-01','Partner Convoy','Cancelled'),confirmedKingsSlot:true},
 {...event(9,'2026-12-03','External Convoy'),confirmedKingsSlot:true},
 event(10,'2026-12-01',null),event(11,'2027-01-01','Kings Convoy')];
 const observed=ledger(events,DEC);
 const s=prepareState(null,target(baseline),doc,observed,DEC);
 const row=s.pending[0];
 assert.equal(row.total,2); // elapsed claims; not proven attendance
 assert.deepEqual(row.registration,{total:4,kings:1,partner:1,external:1,unclassified:1,completed:1,cancelled:1,confirmedSlots:2});
 const embeds=renderEmbeds(s.baseline,projection(s.baseline,s.pending),{},DEC);
 assert.match(embeds[0].description,/not independently verified attendance/);
 const field=embeds[0].fields.find(f=>f.name==='Registered Convoys — Observed UTC Months');
 assert.match(field.value,/4 registered · 1 Kings \/ 1 Partner \/ 1 External \/ 1 unclassified/);
 assert.match(field.value,/1 Completed status · 1 cancelled · 2 non-cancelled with confirmed slot/);
 assert.match(field.value,/Actual Kings attendance: not verified/);
 assert.match(field.value,/Historical reported total before 2026-12: 58/);
 assert.match(embeds[1].fields.at(-1).value,/Dec: 4 \| 1\/1\/1\/1 \| 1 \| 1 \| 2/);
 for(const registration of [{...row.registration,total:3},{...row.registration,completed:4},{...row.registration,confirmedSlots:4}]) {
  assert.throws(()=>validateState({...s,pending:[{...row,registration}]}),/unverified/);
 }
 assert.equal(projectedPanel(baseline,s.pending,DEC).total.total,60);
});
test('quiet verified days renew the aggregate timestamp rather than falsely becoming stale',()=>{
 const later=DEC+20*3600000; // keep same elapsed claims by using a single old event
 const firstStable=prepareState(null,target(baseline),doc,ledger([rows[0]],DEC),DEC);
 const applied=acknowledge(firstStable,projectedPanel(baseline,firstStable.pending,DEC),DEC);
 const refresh=prepareState(applied,target(projectedPanel(baseline,applied.applied,later)),doc,ledger([rows[0]],later),later);
 assert.ok(refresh.pending);
 assert.equal(refresh.pending[0].total,applied.applied[0].total);
 assert.equal(refresh.pending[0].observedAt,new Date(later).toISOString());
 assert.deepEqual(refresh.pending[0].registration,applied.applied[0].registration);
});

test('deploy preflight verifies persisted state and owner without pretending to refresh historical evidence',()=>{
 const first=prepareState(null,target(baseline),doc,ledger(rows,DEC),DEC);
 const live=projectedPanel(baseline,first.pending,DEC);
 assert.deepEqual(verifyExisting(first,target(baseline),doc,DEC),{pending:true,appliedMonths:0});
 assert.deepEqual(verifyExisting(first,target(live),doc,DEC),{pending:true,appliedMonths:0});
 const applied=acknowledge(first,live,DEC);
 assert.deepEqual(verifyExisting(applied,target(live),doc,JAN),{pending:false,appliedMonths:1});
 assert.throws(()=>verifyExisting(applied,target(baseline),doc,JAN),/unverified/);
 assert.throws(()=>verifyExisting(applied,{ownerMatches:false,panel:live},doc,JAN),/unverified/);
 assert.throws(()=>verifyExisting(applied,target(live),{version:1,months:[{...doc.months[0],total:37,external:36}]},JAN),/unverified/);
 // Fresh original-source history is still enforced when preparing a revision.
 const stale=ledger(rows,DEC);
 assert.throws(()=>prepareState(applied,target(live),doc,stale,JAN),/unverified/);
});


test('cleanup blocks same-count registration changes and missing exact closed proof',()=>{
 const {preview}=require('../convoy-monthly-cleanup');
 const a=event(31,'2026-12-01','External Convoy','Completed');
 const cancel=event(32,'2026-12-01','Kings Convoy','Cancelled');
 const all=[a,cancel];
 const first=prepareState(null,target(baseline),doc,ledger(all,DEC),DEC);
 const applied=acknowledge(first,projectedPanel(baseline,first.pending,DEC),DEC);
 const next=prepareState(applied,target(projectedPanel(baseline,applied.applied,DEC)),doc,ledger(all,JAN),JAN);
 const state=acknowledge(next,projectedPanel(baseline,next.pending,JAN),JAN);
 const panel=target(projectedPanel(baseline,state.applied,JAN));
 const report={mode:'READ_ONLY',guildId:G,forumId:F,generatedAt:new Date(JAN-300000).toISOString(),
  threads:all.map(e=>({threadId:e.threadId,eventId:e.eventId,status:e.status,archived:true,locked:false,validation:{parsed:{departureAtUtc:e.departureAtUtc}}}))};
 const check=(l,r=report,s=state)=>preview({state:s,target:panel,ledger:l,report:r,now:JAN});
 assert.match(state.applied[0].registrationDigest,/^[a-f0-9]{64}$/);
 assert.equal(check(ledger(all,JAN)).months[0].eligible,1);
 for(const changed of [[a,event(33,'2026-12-01','Kings Convoy','Cancelled')],
  [{...a,confirmedKingsSlot:true},cancel],[{...a,status:'Scheduled'},cancel]]){
  const found=check(ledger(changed,JAN)).months[0];
  assert.equal(found.reason,'registration-changed');assert.equal(found.eligible,0);
 }
 const {registrationDigest,...older}=state.applied[0];
 assert.equal(check(ledger(all,JAN),report,{...state,applied:[older,state.applied[1]]}).months[0].reason,'registration-proof-missing');
 const missing=check(ledger(all,JAN),{...report,threads:[{threadId:'777777777777777999',status:'Unknown'}]});
 assert.equal(missing.missing,2);assert.equal(missing.unallocated,1);assert.equal(missing.candidates.length,0);
 assert.throws(()=>check(ledger(all,JAN),{...report,threads:[...report.threads,report.threads[0]]}),/unverified/);
 assert.throws(()=>validateState({...state,applied:[{...state.applied[0],registrationDigest:'bad'},state.applied[1]]}),/unverified/);
});

test('month closure refuses an unexplained registration loss even when elapsed totals are unchanged',()=>{
 const cancelled=event(41,'2026-12-01','Kings Convoy','Cancelled');
 const completed=event(42,'2026-12-01','External Convoy','Completed');
 const first=prepareState(null,target(baseline),doc,ledger([cancelled,completed],DEC),DEC);
 const live=projectedPanel(baseline,first.pending,DEC);
 const state=acknowledge(first,live,DEC);
 assert.equal(state.applied[0].total,1);
 assert.equal(state.applied[0].registration.total,2);
 assert.throws(()=>prepareState(state,target(live),doc,ledger([completed],JAN),JAN),/unverified/);
});


test('fresh monthly source review never equates retained historical totals with a fresh close',()=>{
 const {monthSourceReview}=require('../convoy-monthly-membership');
 const {registrationSummary}=require('../event-durable-history');
 const a=event(61,'2026-12-01','External Convoy','Completed');
 const b=event(62,'2026-12-01','Kings Convoy','Cancelled');
 const all=[a,b];
 const initial=prepareState(null,target(baseline),doc,ledger(all,DEC),DEC);
 const live=projectedPanel(baseline,initial.pending,DEC);
 const state=acknowledge(initial,live,DEC);
 const fresh=ledger(all,JAN),stale=structuredClone(fresh);
 stale.rows.find(x=>x.eventId==='62').lastSeenAt=new Date(DEC).toISOString();
 assert.deepEqual(registrationSummary(stale,'2026-12'),registrationSummary(fresh,'2026-12'));
 assert.equal(monthSourceReview(stale,'2026-12',JAN).stale,1);
 assert.throws(()=>prepareState(state,target(live),doc,stale,JAN),/MONTH_CLOSE_SOURCE_REVIEW/);
 assert.equal(monthSourceReview(ledger(all,DEC),'2026-12',DEC).ready,false);
 assert.equal(monthSourceReview(fresh,'2026-12',JAN).ready,true);
 const next=prepareState(state,target(live),doc,fresh,JAN);
 assert.equal(next.pending[0].closed,true);
 const committed=acknowledge(next,projectedPanel(baseline,next.pending,JAN),JAN);
 const report={mode:'READ_ONLY',guildId:G,forumId:F,generatedAt:new Date(JAN-300000).toISOString(),
  threads:all.map(e=>({threadId:e.threadId,eventId:e.eventId,status:e.status,archived:true,locked:false,validation:{parsed:{eventDate:e.eventDate,departureAtUtc:e.departureAtUtc}}}))};
 const {preview}=require('../convoy-monthly-cleanup');
 const checked=preview({state:committed,target:target(projectedPanel(baseline,committed.applied,JAN)),ledger:stale,report,now:JAN});
 assert.equal(checked.months[0].reason,'source-review-required');
 assert.equal(checked.candidates.length,0);
 assert.equal(checked.deletionAuthorized,false);
});

test('dated unregistered original or conflicted identity blocks closing its own month, without inventing dates',()=>{
 const {monthSourceReview}=require('../convoy-monthly-membership');
 const a=event(71,'2026-12-01','External Convoy','Completed');
 const all=[a];
 const initial=prepareState(null,target(baseline),doc,ledger(all,DEC),DEC);
 const live=projectedPanel(baseline,initial.pending,DEC);
 const state=acknowledge(initial,live,DEC);
 const fresh=ledger(all,JAN);
 const original={threadId:a.threadId,eventId:a.eventId,status:a.status,validation:{parsed:{eventDate:a.eventDate,departureAtUtc:a.departureAtUtc}}};
 const draft={threadId:'777777777777777072',eventId:null,status:'Needs Information',validation:{parsed:{eventDate:'2026-12-31'}}};
 const report={mode:'READ_ONLY',guildId:G,forumId:F,generatedAt:new Date(JAN-300000).toISOString(),threads:[original,draft]};
 assert.equal(monthSourceReview(fresh,'2026-12',JAN,report).unregistered,1);
 assert.throws(()=>prepareState(state,target(live),doc,fresh,JAN,report),/MONTH_CLOSE_SOURCE_REVIEW/);
 const conflict={...report,threads:[{...original,centerSource:{identityStatus:'conflict'}}]};
 assert.equal(monthSourceReview(fresh,'2026-12',JAN,conflict).invalid,1);
 assert.throws(()=>prepareState(state,target(live),doc,fresh,JAN,conflict),/MONTH_CLOSE_SOURCE_REVIEW/);
 const noDate={...report,threads:[original,{...draft,validation:{parsed:{}}}]};
 const review=monthSourceReview(fresh,'2026-12',JAN,noDate);
 assert.equal(review.unallocated,1);assert.equal(review.ready,true);
 const result=prepareState(state,target(live),doc,fresh,JAN,noDate);
 assert.equal(result.pending[0].closed,true);
 assert.equal(result.pending[0].registration.total,1);
 assert.doesNotMatch(JSON.stringify(review),/777777777777777|PRIVATE ORIGINAL/);
});


test('Legacy originals are retired only after exact closed membership, durable source claims and independently verified official report',async()=>{
 const {plan}=require('../convoy-legacy-retirement');
 const {makeMonthlyReceipt}=require('../monthly-discord-proof');
 const {monthPeriod,summarizePeriod}=require('../event-durable-history');
 const decEvent={...event(30,'2026-12-01',null,'Legacy Past'),source:'legacy-calendar',legacy:true,confirmedKingsSlot:true};
 const janEvent={...event(31,'2027-01-03',null,'Scheduled'),source:'legacy-calendar',legacy:true,confirmedKingsSlot:true};
 const undated={...event(32,'2027-01-03',null,'Needs Information'),source:'legacy-calendar',legacy:true,eventDate:null,departureAtUtc:null};
 const all=[decEvent,janEvent,undated];
 const make=(rows,now,previous=null)=>{
  const report={mode:'READ_ONLY',guildId:G,forumId:F,threads:[],generatedAt:new Date(now-300000).toISOString(),
    finalization:{finalizedAt:new Date(now-120000).toISOString()},summary:{totalThreads:0,actualConvoys:0}};
  const overview={guildId:G,forumId:F,generatedAt:new Date(now-60000).toISOString(),overall:{
    realConvoySubmissions:0,convoyReadErrors:0,legacyImportedConvoys:rows.length,legacyDuplicatesSuppressed:0},registeredConvoys:rows};
  return {report,overview,ledger:mergeHistory(previous,report,overview,now)};
 };
 const open=make(all,DEC),fresh=make(all,JAN,open.ledger);
 let s=prepareState(null,target(baseline),doc,open.ledger,DEC,open.report);
 s=acknowledge(s,projectedPanel(baseline,s.pending,DEC),DEC);
 const before=s;
 s=prepareState(s,target(projectedPanel(baseline,s.applied,DEC)),doc,fresh.ledger,JAN,fresh.report);
 s=acknowledge(s,projectedPanel(baseline,s.pending,JAN),JAN);
 const raw=all.map(x=>({legacyId:x.threadId,eventId:x.eventId,eventDate:x.eventDate,name:'ORIGINAL SOURCE DETAIL'}));
 const legacy={version:1,mode:'one-time-frozen-legacy-import',readOnly:true,convoys:raw};
 const label='December 2026',period={...monthPeriod('2026-12'),label};
 const msg={id:'111111111111111111',channel_id:'222222222222222222',webhook_id:'333333333333333333',
  timestamp:new Date(JAN-60000).toISOString(),content:'Kings Logistics — December 2026 Monthly Report\nConvoys Participated: **1**\nWith Confirmed Kings Slot: **1**'};
 const entry={key:'2026-12',convoysParticipated:1,convoysWithConfirmedSlot:1,discordMessageId:msg.id,discordChannelId:msg.channel_id,
  publishedAt:msg.timestamp,publicationReceipt:makeMonthlyReceipt(msg,period,msg.webhook_id)};
 const args={legacy,state:s,target:target(projectedPanel(baseline,s.applied,JAN)),...fresh,persistedLedger:fresh.ledger,
  monthlyReport:{publishedMonths:[entry]},get:async route=>{assert.equal(route,'/channels/'+msg.channel_id+'/messages/'+msg.id);return msg;},now:JAN};
 const result=await plan(args);
 assert.equal(result.removed,1);
 assert.deepEqual(result.document.convoys,raw.slice(1)); // future and undated strictly retained
 assert.equal(result.document.retiredMonths[0].key,'2026-12');
 assert.doesNotMatch(JSON.stringify(result.document.retiredMonths),/ORIGINAL SOURCE DETAIL|777777777777777030/);
 const post=make(all.slice(1),JAN+60000,fresh.ledger);
 assert.equal(summarizePeriod(post.ledger,monthPeriod('2026-12'),JAN+60000).participated,1);
 assert.deepEqual((await plan({...args,legacy:result.document})).document,result.document);
 for(const edit of [
  {monthlyReport:{publishedMonths:[]}},
  {monthlyReport:{publishedMonths:[{...entry,convoysParticipated:2}]}},
  {get:async()=>({...msg,content:msg.content.replace('**1**','**2**')})},
  {persistedLedger:open.ledger},
  {legacy:{...legacy,convoys:[...raw.slice(0,1).map(r=>({...r,eventId:'999'})),...raw.slice(1)]}}
 ])assert.equal((await plan({...args,...edit})).removed,0);
 const pre=await plan({...args,state:before,target:target(projectedPanel(baseline,before.applied,DEC)),...open,persistedLedger:open.ledger,now:DEC});
 assert.equal(pre.removed,0);
 assert.equal(pre.document,legacy);
});

test('Center original-readiness requires committed post-close historical claims and exact official report readback',async()=>{
 const {retirementReadiness}=require('../convoy-monthly-cleanup');
 const {makeMonthlyReceipt}=require('../monthly-discord-proof');
 const {monthPeriod}=require('../event-durable-history');
 const a={...event(80,'2026-12-01','External Convoy','Completed'),confirmedKingsSlot:true};
 const future=event(81,'2027-01-03','Kings Convoy');
 const all=[a,future];
 const early=ledger(all,DEC),fresh=ledger(all,JAN);
 let s=prepareState(null,target(baseline),doc,early,DEC);
 s=acknowledge(s,projectedPanel(baseline,s.pending,DEC),DEC);
 s=prepareState(s,target(projectedPanel(baseline,s.applied,DEC)),doc,fresh,JAN);
 s=acknowledge(s,projectedPanel(baseline,s.pending,JAN),JAN);
 const report={mode:'READ_ONLY',guildId:G,forumId:F,generatedAt:new Date(JAN-300000).toISOString(),
  threads:all.map(e=>({threadId:e.threadId,eventId:e.eventId,status:e.status,archived:true,locked:false,
    validation:{parsed:{eventDate:e.eventDate,departureAtUtc:e.departureAtUtc}}}))};
 const msg={id:'111111111111111111',channel_id:'222222222222222222',webhook_id:'333333333333333333',
  timestamp:new Date(JAN-60000).toISOString(),
  content:'Kings Logistics — December 2026 Monthly Report\nConvoys Participated: **1**\nWith Confirmed Kings Slot: **1**'};
 const entry={key:'2026-12',convoysParticipated:1,convoysWithConfirmedSlot:1,discordMessageId:msg.id,discordChannelId:msg.channel_id,
  publishedAt:msg.timestamp,publicationReceipt:makeMonthlyReceipt(msg,{...monthPeriod('2026-12'),label:'December 2026'},msg.webhook_id)};
 let reads=0;
 const args={state:s,target:target(projectedPanel(baseline,s.applied,JAN)),ledger:fresh,persistedLedger:fresh,report,
  monthlyReport:{publishedMonths:[entry]},get:async route=>{reads++;assert.equal(route,'/channels/'+msg.channel_id+'/messages/'+msg.id);return msg;},now:JAN};
 const ready=await retirementReadiness(args);
 assert.equal(reads,1);
 assert.deepEqual(ready.candidates.map(c=>c.thread.threadId),[a.threadId]);
 assert.deepEqual(ready.months,[{key:'2026-12',count:1,ready:true,reason:'official-report-and-statistics-verified'}]);
 assert.equal(ready.deletionAuthorized,false);
 assert.equal(ready.pruningAuthorized,false);
 // A published limited map report can still have exact verified Convoy
 // participation; it must not be confused with a preview or a map claim.
 const limited={...msg,content:msg.content+'\nTruckersMP map data is incomplete. Only verified information is shown.'};
 const limitedEntry={...entry,publicationQuality:'limited',publicationReceipt:makeMonthlyReceipt(limited,{...monthPeriod('2026-12'),label:'December 2026'},msg.webhook_id)};
 assert.equal((await retirementReadiness({...args,monthlyReport:{publishedMonths:[limitedEntry]},get:async()=>limited})).candidates.length,1);
 const draft={...msg,content:'PREVIEW\n'+msg.content};
 assert.throws(()=>makeMonthlyReceipt(draft,{...monthPeriod('2026-12'),label:'December 2026'},msg.webhook_id),/unverified/);
 const draftEntry={...entry,publicationReceipt:{...entry.publicationReceipt,contentSha256:require('node:crypto').createHash('sha256').update(draft.content).digest('hex')}};
 assert.equal((await retirementReadiness({...args,monthlyReport:{publishedMonths:[draftEntry]},get:async()=>draft})).candidates.length,0);
 const earlyResult=await retirementReadiness({...args,persistedLedger:early});
 assert.equal(earlyResult.candidates.length,0);
 assert.equal(earlyResult.months[0].reason,'durable-source-claims-not-yet-verified');
 assert.equal(reads,1);
 const earlierRow=structuredClone(fresh);
 earlierRow.rows.find(x=>x.threadId===a.threadId).lastSeenAt=new Date(DEC).toISOString();
 assert.equal((await retirementReadiness({...args,persistedLedger:earlierRow})).candidates.length,0);
 for(const edit of [
  {monthlyReport:{publishedMonths:[]}},
  {monthlyReport:{publishedMonths:[entry,entry]}},
  {monthlyReport:{publishedMonths:[{...entry,convoysParticipated:2}]}},
  {get:async()=>({...msg,content:msg.content.replace('**1**','**2**')})},
  {get:async()=>{throw Error('offline');}}
 ]){
  const blocked=await retirementReadiness({...args,...edit});
  assert.equal(blocked.candidates.length,0);
  assert.equal(blocked.months[0].reason,'official-monthly-report-not-verified');
  assert.equal(blocked.deletionAuthorized,false);
 }
});

test('mixed closed months retire exactly the frozen Legacy subset and retain Center readiness without treating stale Center as verified',async()=>{
 const {plan,verifiedRetiredLegacy}=require('../convoy-legacy-retirement');
 const {retirementReadiness,preview}=require('../convoy-monthly-cleanup');
 const {makeMonthlyReceipt}=require('../monthly-discord-proof');
 const {monthPeriod,summarizePeriod}=require('../event-durable-history');
 const legacyPast={...event(91,'2026-12-01',null,'Legacy Past'),source:'legacy-calendar',legacy:true,confirmedKingsSlot:true};
 const centerPast=event(92,'2026-12-01','External Convoy','Completed');
 const nextYear={...event(93,'2027-01-03',null),source:'legacy-calendar',legacy:true};
 // A closed month may have unknown legacy categories. For Center original
 // cleanup readiness use a classified Legacy entry; never pretend the
 // classification of an unknown real record changed.
 legacyPast.eventType='Partner Convoy';
 function make(rows,now,previous=null){
  const center=rows.filter(x=>x.source==='convoy-center');
  const threads=center.map(e=>({threadId:e.threadId,eventId:e.eventId,status:e.status,archived:true,locked:false,
    validation:{parsed:{eventDate:e.eventDate,departureAtUtc:e.departureAtUtc}}}));
  const report={mode:'READ_ONLY',guildId:G,forumId:F,threads,
   generatedAt:new Date(now-300000).toISOString(),finalization:{finalizedAt:new Date(now-120000).toISOString()},
   summary:{totalThreads:threads.length,actualConvoys:threads.length}};
  const overview={guildId:G,forumId:F,generatedAt:new Date(now-60000).toISOString(),overall:{
   realConvoySubmissions:threads.length,convoyReadErrors:0,legacyImportedConvoys:rows.length-center.length,legacyDuplicatesSuppressed:0},registeredConvoys:rows};
  return {report,overview,ledger:mergeHistory(previous,report,overview,now)};
 }
 const all=[legacyPast,centerPast,nextYear],early=make(all,DEC),fresh=make(all,JAN,early.ledger);
 let s=prepareState(null,target(baseline),doc,early.ledger,DEC,early.report);
 s=acknowledge(s,projectedPanel(baseline,s.pending,DEC),DEC);
 s=prepareState(s,target(projectedPanel(baseline,s.applied,DEC)),doc,fresh.ledger,JAN,fresh.report);
 s=acknowledge(s,projectedPanel(baseline,s.pending,JAN),JAN);
 const raw=[legacyPast,nextYear].map(x=>({legacyId:x.threadId,eventId:x.eventId,eventDate:x.eventDate,name:'ORIGINAL SOURCE DETAIL'}));
 const legacy={version:1,mode:'one-time-frozen-legacy-import',readOnly:true,convoys:raw};
 const msg={id:'111111111111111111',channel_id:'222222222222222222',webhook_id:'333333333333333333',
  timestamp:new Date(JAN-60000).toISOString(),content:'Kings Logistics — December 2026 Monthly Report\nConvoys Participated: **2**\nWith Confirmed Kings Slot: **1**'};
 const entry={key:'2026-12',convoysParticipated:2,convoysWithConfirmedSlot:1,discordMessageId:msg.id,discordChannelId:msg.channel_id,
  publishedAt:msg.timestamp,publicationReceipt:makeMonthlyReceipt(msg,{...monthPeriod('2026-12'),label:'December 2026'},msg.webhook_id)};
 const args={legacy,state:s,target:target(projectedPanel(baseline,s.applied,JAN)),...fresh,persistedLedger:fresh.ledger,
  monthlyReport:{publishedMonths:[entry]},get:async()=>msg,now:JAN};
 const result=await plan(args);
 assert.equal(result.removed,1);
 assert.deepEqual(result.document.convoys,[raw[1]]);
 assert.equal(result.document.retiredMonths[0].count,1);
 assert.match(result.document.retiredMonths[0].legacyDigest,/^[a-f0-9]{64}$/);
 assert.doesNotMatch(JSON.stringify(result.document.retiredMonths),/ORIGINAL SOURCE DETAIL|777777777777777091/);
 // Unconfirmed Center history blocks legacy retirement in the mixed month.
 const stale=structuredClone(fresh.ledger);
 stale.rows.find(x=>x.threadId===centerPast.threadId).lastSeenAt=new Date(DEC).toISOString();
 assert.equal((await plan({...args,persistedLedger:stale})).removed,0);
 const later=JAN+60000,after=make([centerPast,nextYear],later,fresh.ledger);
 assert.equal(summarizePeriod(after.ledger,monthPeriod('2026-12'),later).participated,2);
 assert.equal(verifiedRetiredLegacy(result.document,s,after.ledger,'2026-12',later),1);
 const renewed={...args,...after,legacy:result.document,now:later};
 assert.equal((await retirementReadiness(renewed)).candidates[0].thread.threadId,centerPast.threadId);
 assert.equal(preview({...renewed,legacy:null}).candidates.length,0);
 const changed=structuredClone(result.document);
 changed.retiredMonths[0].legacyDigest='0'.repeat(64);
 assert.equal(preview({...renewed,legacy:changed}).candidates.length,0);
 const lost=make([nextYear],later,fresh.ledger);
 assert.equal(preview({...renewed,...lost}).candidates.length,0);
 assert.equal((await plan({...renewed,persistedLedger:after.ledger})).removed,0);
});
