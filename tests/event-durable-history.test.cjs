'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mergeHistory,validateInventory,completedPeriods,summarizePeriod,monthPeriod,periodDashboard,participationFromHistory}=require('../event-durable-history');
const {encryptEventState,decryptEventState}=require('../event-leadership-state');
const G='1114967437788577792',F='1550619824005062697';
const NOW=Date.parse('2026-12-02T12:00:00Z');
function row(id,date,status='Completed',extra={}){
  return {source:'convoy-center',threadId:'777777777777777'+String(id).padStart(3,'0'),
    eventId:String(id),eventDate:date,departureAtUtc:date+'T18:00:00Z',
    eventType:'Partner Convoy',status,confirmedKingsSlot:true,name:'PRIVATE ORIGINAL EVENT',...extra};
}
function source(rows,now=NOW){
  const center=rows.filter(x=>x.source==='convoy-center');
  const legacy=rows.filter(x=>x.source==='legacy-calendar');
  const threads=center.map(x=>({threadId:x.threadId,eventId:x.eventId,status:x.status,
    validation:{parsed:{departureAtUtc:x.departureAtUtc}}}));
  return {report:{mode:'READ_ONLY',guildId:G,forumId:F,threads,
    generatedAt:new Date(now-300000).toISOString(),
    finalization:{finalizedAt:new Date(now-120000).toISOString()},
    summary:{totalThreads:threads.length,actualConvoys:threads.length}},
    overview:{guildId:G,forumId:F,generatedAt:new Date(now-60000).toISOString(),
      overall:{realConvoySubmissions:threads.length,convoyReadErrors:0,
        legacyImportedConvoys:legacy.length,legacyDuplicatesSuppressed:0},
      registeredConvoys:rows}};
}
function refresh(previous,rows,now=NOW){
  const {report,overview}=source(rows,now);
  return mergeHistory(previous,report,overview,now);
}
test('Retain a past original when thread disappears; exclude a future missing original, cancellation, and duplicate Legacy',()=>{
  const past=row(1,'2026-11-15'),cancelled=row(2,'2026-11-20','Cancelled');
  const future=row(3,'2026-12-04','Scheduled');
  const original=refresh(null,[past,cancelled,future]);
  const next=refresh(original,[cancelled],NOW+DAY());
  assert.equal(next.rows.length,3);
  const nov=summarizePeriod(next,monthPeriod('2026-11'),NOW+DAY());
  assert.equal(nov.participated,1);
  assert.equal(nov.confirmedSlots,1);
  assert.equal(nov.retained,1);
  assert.equal(nov.cancelled,1);
  assert.equal(nov.types.partner,1);
  assert.equal(nov.historyComplete,false);
  const later=refresh(next,[cancelled],Date.parse('2027-01-02T00:00:00Z'));
  assert.equal(summarizePeriod(later,monthPeriod('2026-12'),Date.parse('2027-01-02T00:00:00Z')).participated,0);
  assert.equal(original.rows.length,3);
});
function DAY(){return 86400000;}
test('Reconcile official identity updates and preserve Center authority over frozen Legacy',()=>{
  const old=row(4,'2026-11-14','Legacy Past',{source:'legacy-calendar',threadId:'legacy-public-v2-aaaaaaaaaaaaaaaaaaaaaaaa'});
  const first=refresh(null,[old]);
  const second=refresh(first,[row(4,'2026-11-14','Completed',{confirmedKingsSlot:false})],NOW+DAY());
  assert.equal(second.rows.length,1);
  assert.equal(second.rows[0].source,'convoy-center');
  const third=refresh(second,[old],NOW+2*DAY());
  assert.equal(third.rows.length,1);
  assert.equal(third.rows[0].source,'convoy-center');
  assert.equal(participationFromHistory(third,monthPeriod('2026-11'),NOW+2*DAY()).confirmedSlotCount,0);
  const noId=row(8,'2026-11-10','Completed',{eventId:null});
  const withId={...noId,eventId:'8'};
  const upgraded=refresh(refresh(null,[noId]),[withId],NOW+DAY());
  assert.equal(upgraded.rows.length,1);
  assert.equal(upgraded.rows[0].eventId,'8');
});
test('Reject source read errors, duplicate originals, contradictory identity, and stale snapshots',()=>{
  const a=row(1,'2026-11-11');
  const first=refresh(null,[a]);
  const {report,overview}=source([a]);
  assert.throws(()=>mergeHistory(first,report,{...overview,overall:{...overview.overall,convoyReadErrors:1}},NOW),/unverified/);
  assert.throws(()=>mergeHistory(first,report,overview,NOW+3600000),/unverified/);
  assert.throws(()=>refresh(first,[{...a,eventId:'999'}],NOW+DAY()),/unverified/);
  assert.throws(()=>refresh(first,[a,{...a,threadId:'777777777777777999'}],NOW+DAY()),/unverified/);
  assert.throws(()=>validateInventory({...first,deletionAuthorized:true}),/unverified/);
});
test('Closed period dashboard is fresh, independent of publication keys and encrypted at rest',()=>{
  const ledger=refresh(null,[row(1,'2026-11-25'),row(2,'2026-11-10','Cancelled')]);
  const state={version:1,lastSnapshot:null,changeLog:[],publishedDailyKeys:[],
    publishedWeeklyKeys:[],publishedMonthlyKeys:[],weeklyReports:[],monthlyReports:[],
    durableEventHistory:ledger};
  const periods=completedPeriods(ledger,NOW);
  assert.equal(periods.months.length,24);
  assert.equal(periods.months.at(-1).key,'2026-11');
  assert.equal(periods.months.at(-1).participated,1);
  assert.equal(periods.week.key,'2026-11-23');
  assert.match(periodDashboard(state,NOW).month,/2026-11.*Registered past \*\*1\*\*/);
  assert.equal(periodDashboard(state,NOW+37*3600000),null);
  const sealed=encryptEventState(state,'x'.repeat(32));
  assert.doesNotMatch(JSON.stringify(sealed),/PRIVATE ORIGINAL EVENT|777777777777777001/);
  assert.deepEqual(decryptEventState(sealed,'x'.repeat(32)),state);
  assert.throws(()=>encryptEventState({...state,durableEventHistory:{...ledger,attendanceVerified:true}},'x'.repeat(32)),/unverified/);
});

test('Cleanup preview never grants deletion, even when archived past records match stored copies',()=>{
  const {cleanupPreview}=require('../event-durable-history');
  const a=row(1,'2026-11-11'),b=row(2,'2026-11-12','Scheduled'),c=row(3,'2026-12-01');
  const {report,overview}=source([a,b,c]);
  for(const thread of report.threads)thread.archived=true;
  const ledger=mergeHistory(null,report,overview,NOW);
  const preview=cleanupPreview(ledger,report,NOW);
  assert.deepEqual(preview,{candidates:1,unresolved:1,deletionAuthorized:false,
    fullOriginalBackupVerified:false,sourceClaimsOnly:true});
  report.threads[0].locked=true;
  assert.equal(cleanupPreview(ledger,report,NOW).candidates,0);
  assert.throws(()=>cleanupPreview(ledger,report,NOW+3600000),/unverified/);
});

test('Annual and all-observed rollups count distinct past registrations only, not future or cancelled events',()=>{
  const {participationRollups}=require('../event-durable-history');
  const ledger=refresh(null,[
    row(1,'2025-11-25'),
    row(2,'2026-10-10','Completed',{confirmedKingsSlot:false,eventType:'External Convoy'}),
    row(3,'2026-11-21','Cancelled'),
    row(4,'2026-12-01','Completed',{eventType:'Kings Convoy'}),
    row(5,'2026-12-10','Scheduled'),
    row(6,'2026-11-29','Completed',{eventType:'Partner Convoy'})
  ]);
  const result=participationRollups(ledger,NOW);
  assert.deepEqual(result.years,{'2025':{participated:1,confirmedSlots:1},
    '2026':{participated:3,confirmedSlots:2}});
  assert.deepEqual(result.yearTypes['2026'],{kings:1,partner:1,external:1,unclassified:0});
  assert.deepEqual(result.allTypes,{kings:1,partner:2,external:1,unclassified:0});
  assert.equal(result.allObserved,4);
  assert.equal(result.allConfirmedSlots,3);
  assert.equal(result.historyComplete,false);
  const dashboard=periodDashboard({durableEventHistory:ledger},NOW);
  assert.match(dashboard.month,/Partner \*\*1\*\*/);
  assert.match(dashboard.month,/2026 YTD \*\*3\*\*/);
  assert.match(dashboard.month,/All observed \*\*4\*\*/);
});

test('current month projection counts only elapsed registered occurrences, preserves classifications and does not authorize publication or deletion',()=>{
 const {currentMonthParticipation}=require('../event-durable-history');
 const ledger=refresh(null,[
   row(1,'2026-11-30'),
   row(2,'2026-12-01','Completed',{eventType:'Kings Convoy'}),
   row(3,'2026-12-01','Scheduled',{eventType:'Partner Convoy',confirmedKingsSlot:false}),
   row(4,'2026-12-01','Scheduled',{eventType:'External Convoy'}),
   row(5,'2026-12-01','Legacy Past',{source:'legacy-calendar',eventType:null}),
   row(6,'2026-12-01','Cancelled'),
   row(7,'2026-12-02','Scheduled'),
   row(8,'2026-12-03','Scheduled')
 ]);
 const p=currentMonthParticipation(ledger,NOW);
 assert.deepEqual({key:p.key,participated:p.participated,kings:p.kings,external:p.external,unclassified:p.unclassified},
  {key:'2026-12',participated:4,kings:1,external:2,unclassified:1});
 assert.equal(p.partner,1);assert.equal(p.externalOnly,1);
 assert.equal(p.classificationComplete,false);
 assert.equal(p.closed,false);assert.equal(p.publicationAuthorized,false);assert.equal(p.deletionAuthorized,false);
 assert.throws(()=>currentMonthParticipation(ledger,NOW+37*3600000),/unverified/);
 assert.equal(summarizePeriod(ledger,monthPeriod('2026-11'),NOW).participated,1);
});
test('current month projection does not add a removed future original as a participation',()=>{
 const {currentMonthParticipation}=require('../event-durable-history');
 const first=refresh(null,[row(9,'2026-12-03','Scheduled')]);
 const later=refresh(first,[],NOW+3*DAY());
 assert.equal(currentMonthParticipation(later,NOW+3*DAY()).participated,0);
});

test('Explicit category spelling is normalized but ambiguous and legacy labels stay unknown',()=>{
 const ledger=refresh(null,[row(91,'2026-12-01','Completed',{eventType:' partner  CONVOY '}),row(92,'2026-12-01','Completed',{eventType:'External convoy'}),row(93,'2026-12-01','Completed',{eventType:'Kings Convoy'}),row(94,'2026-12-01','Completed',{eventType:'Partner or External Convoy'}),row(95,'2026-12-01','Completed',{eventType:'Legacy Calendar'})]);
 assert.deepEqual(summarizePeriod(ledger,monthPeriod('2026-12'),Date.parse('2027-01-02T00:00:00Z')).types,{kings:1,partner:1,external:1,unclassified:2});
});
