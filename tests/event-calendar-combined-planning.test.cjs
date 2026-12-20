'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {monthsFrom}=require('../event-capacity-pilot-source');
const {evaluate}=require('../convoy-planning-limits');
const {summarizeOperations}=require('../event-history-leadership-bridge');
const {inspectInline,STATUS}=require('../event-calendar-inline-checker');
const NOW=Date.parse('2027-03-20T12:00:00Z'), G='1114967437788577792', F='1550619824005062697';
function fixture(center=[],legacy=[]){
  const report={guildId:G,forumId:F,mode:'READ_ONLY',generatedAt:'2027-03-20T11:50:00Z',
    finalization:{finalizedAt:'2027-03-20T11:55:00Z'},sourceCompleteness:{status:'ok'},
    centerSynchronization:{complete:true},centerFinalization:{complete:true},
    threads:center,summary:{totalThreads:center.length,actualConvoys:center.length}};
  const overview={guildId:G,forumId:F,generatedAt:'2027-03-20T11:56:00Z',
    sourceVerification:{generatedAt:report.generatedAt,finalizedAt:report.finalization.finalizedAt,complete:true},
    overall:{realConvoySubmissions:center.length,convoyReadErrors:0,legacyImportedConvoys:legacy.length,legacyDuplicatesSuppressed:0},
    registeredConvoys:center.filter(r=>r.eventId||r.status==='Completed').map(r=>({source:'convoy-center',threadId:r.threadId,eventId:r.eventId,status:r.status,departureAtUtc:r.validation.parsed.departureAtUtc||null})).concat(legacy),
    displayPlanning:evaluate([...center,...legacy],{includeUnclassified:true})};
  return {report,overview};
}
const row=(id,type,departure,status='Scheduled',date)=>({threadId:'thread-'+id,eventId:'event-'+id,status,
  validation:{parsed:{eventType:type,departureAtUtc:departure,eventDate:date}}});
const old=(id,departure,status='Scheduled',date)=>({source:'legacy-calendar',legacy:true,threadId:'legacy-thread-'+id,eventId:'legacy-event-'+id,eventType:'Legacy Calendar',departureAtUtc:departure,eventDate:date,status});
test('all categories and legacy pending claims count together; date-only entries never supply a departure',()=>{
  const f=fixture([
    row(1,'Kings Convoy','2027-03-24T11:00:00Z'),
    row(2,'Partner Convoy','2027-03-24T12:00:00Z','Ready for Approval'),
    row(3,'External Convoy',null,'Needs Information','2027-03-24'),
    row(4,'External Convoy','2027-03-24T15:00:00Z','Cancelled'),
  ],[old(1,'2027-03-24T13:00:00Z'),old(2,null,'Needs Information','2027-03-25')]);
  const cal=monthsFrom(f,NOW);
  assert.equal(cal.months.length,12);
  assert.equal(cal.months[0].utcMonth,'2027-03');
  assert.equal(cal.months[11].utcMonth,'2028-02');
  const m=cal.months[0],p=m.combinedPlanning;
  assert.equal(p.total,5);assert.equal(p.kings,1);assert.equal(p.partner,1);assert.equal(p.external,1);assert.equal(p.unclassified,2);
  assert.equal(p.daysOverDailyLimit,1);assert.equal(p.daysAtOrOverDailyLimit,1);
  assert.equal(p.daysWithDepartureSpacingWarning,1);assert.equal(p.missingDepartureClaims,2);
  assert.equal(m.legacyDatedKeptSeparate,2);assert.equal(m.legacySourceDateOnly,1);
  assert.equal(p.days.find(d=>d.utcDay==='2027-03-24').total,4);
  assert.equal(p.days.find(d=>d.utcDay==='2027-03-25').total,1);
  assert.equal(cal.planningReconciliation.matchesOverview,true);
  assert.equal(cal.freeSlotsCertified,false);assert.equal(p.freeSlotsCertified,false);
  const review=summarizeOperations({...f,nowMs:NOW});
  assert.equal(review.unclassifiedFuturePlanningClaims,2);assert.equal(review.futureDaysOverClaimedDailyLimit,1);
  assert.equal(review.futureDatedLegacyHoldReview,2);
  assert.equal(review.futureDaysWithShortDepartureGap,1);
});
test('shared calendar includes previous-month and cross-month spacing; equal 120min is not a warning',()=>{
  const f=fixture([
    row(1,'Partner Convoy','2027-03-01T00:30:00Z'),
    row(2,'External Convoy','2027-04-01T01:00:00Z'),
    row(3,'Kings Convoy','2027-04-01T03:00:00Z')
  ],[old(1,'2027-02-28T23:30:00Z'),old(2,'2027-03-31T23:30:00Z')]);
  const cal=monthsFrom(f,NOW);
  assert.equal(cal.months[0].combinedPlanning.daysWithDepartureSpacingWarning,1);
  assert.equal(cal.months[1].combinedPlanning.daysWithDepartureSpacingWarning,1);
  assert.equal(cal.months[0].combinedPlanning.total,2);
  assert.equal(cal.months[1].combinedPlanning.total,2);
  assert.equal(cal.months[1].combinedPlanning.days[0].spacingWarning,true);
});
test('monthly 30/30 thresholds, day threshold at 3 and invalid source dates use existing advisory policy',()=>{
  const center=Array.from({length:31},(_,i)=>row(i,'Partner Convoy','2027-05-'+String(i+1).padStart(2,'0')+'T12:00:00Z','Ready for Approval'));
  center.push(row('external','External Convoy','2027-05-01T16:00:00Z'),row('kings','Kings Convoy','2027-05-01T20:00:00Z'));
  const f=fixture(center,[old(1,null,'Needs Information','2027-02-30')]);
  const cal=monthsFrom(f,NOW),m=cal.months[2].combinedPlanning;
  assert.equal(m.partner,31);assert.equal(m.partnerMonthlyOverLimit,true);assert.equal(m.externalMonthlyOverLimit,false);
  assert.equal(m.daysAtOrOverDailyLimit,1);assert.equal(m.daysOverDailyLimit,0);
  assert.equal(cal.undatedLegacy,1);assert.equal(cal.planningReconciliation.undatedSourceClaims,1);
});
test('legacy duplicates and mixed snapshots do not disappear into false capacity',()=>{
  const f=fixture([row(1,'Partner Convoy','2027-03-24T12:00:00Z')],[old(1,'2027-03-24T13:00:00Z'),old(1,'2027-03-24T14:00:00Z')]);
  const cal=monthsFrom(f,NOW);
  assert.equal(cal.planningReconciliation.sourceUniquenessVerified,false);
  assert.equal(cal.months[0].combinedPlanning.days[0].duplicateReview,true);
  assert.equal(cal.months[0].combinedPlanning.total,1);
  const result=inspectInline({read:key=>f[key],nowMs:NOW});
  assert.equal(result.status,STATUS.READY);assert.equal(result.freeSlotsCertified,false);
  for(const secret of ['2027-03-24','legacy-thread','event-1'])assert.ok(!JSON.stringify(result).includes(secret));
  f.overview.displayPlanning.days={};
  assert.throws(()=>monthsFrom(f,NOW));
  assert.equal(inspectInline({read:key=>f[key],nowMs:NOW}).status,STATUS.UNVERIFIED);
});
