'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {daysOfMonth,reviewRecovery}=require('../kings-statistics-recovery-review');
const day=(date,members=10)=>({date,startMembers:10,members,peakOnline:1,peakETS2:1,peakATS:0,activitySamples:1,ets2PlayerSamples:1,atsPlayerSamples:0,sampledHours:[date+'T01:00:00.000Z'],serverPlayerSamples:{server:1}});
test('UTC calendar handles leap years and invalid months',()=>{
  assert.equal(daysOfMonth('2028-02').length,29);
  assert.equal(daysOfMonth('2026-11').length,30);
  assert.throws(()=>daysOfMonth('2026-13'));
});
test('November incomplete originals cannot be marked publishable',()=>{
  const existing=daysOfMonth('2026-11').slice(0,18).map(x=>day(x));
  const r=reviewRecovery('2026-11',existing);
  assert.equal(r.originalDays,18);assert.equal(r.missingDates.length,12);
  assert.equal(r.unavailableDates.length,12);assert.equal(r.status,'ORIGINAL_SOURCES_MISSING');
  assert.equal(r.readyToPublish,false);assert.equal(r.filesWritten,0);
});
test('identical candidate records are deduplicated but never certified',()=>{
  const current=[day('2026-11-01')],candidates=[[day('2026-11-02')],[day('2026-11-02')]];
  const r=reviewRecovery('2026-11',current,candidates);
  assert.deepEqual(r.candidateDates,['2026-11-02']);assert.equal(r.originalDays,1);
  assert.equal(r.sourceAuthenticityVerified,false);
});
test('conflicting candidate dates and existing history differences block recovery',()=>{
  const r=reviewRecovery('2026-11',[day('2026-11-01')],[[day('2026-11-01',11),day('2026-11-02')],[day('2026-11-02',12)]]);
  assert.deepEqual(r.conflictDates,['2026-11-01','2026-11-02']);assert.deepEqual(r.candidateDates,[]);
  assert.equal(r.status,'CONFLICT_REVIEW_REQUIRED');
});
test('full candidate coverage still requires independent authenticity review',()=>{
  const days=daysOfMonth('2026-11').map(x=>day(x));
  const r=reviewRecovery('2026-11',days.slice(0,18),[days.slice(18)]);
  assert.equal(r.status,'CANDIDATE_PROVENANCE_REVIEW_REQUIRED');
  assert.equal(r.candidateDates.length,12);assert.equal(r.readyToPublish,false);
  assert.equal(reviewRecovery('2026-11',days).readyToPublish,false);
});
test('malformed, duplicated or unbounded candidates fail closed',()=>{
  const d=day('2026-11-01');
  assert.throws(()=>reviewRecovery('2026-11',[d],[[d,d]]));
  assert.throws(()=>reviewRecovery('2026-11',[d],[[{...d,activitySamples:0}]]));
  assert.throws(()=>reviewRecovery('2026-11',[d],Array(31).fill([d])));
});


test('December recovery shares the approved restart boundary and checks completed UTC days only',()=>{
  const now=new Date('2026-12-29T16:00:00Z');
  const current=['2026-12-18','2026-12-19','2026-12-24','2026-12-27'].map(x=>day(x));
  const r=reviewRecovery('2026-12',current,[[day('2026-12-20'),day('2026-12-29'),day('2026-12-30')]],{now});
  assert.equal(r.reportingStart,'2026-12-19');assert.equal(r.scope,'completed-utc-days');
  assert.equal(r.expectedDays,10);assert.equal(r.originalDays,3);
  assert.equal(r.excludedBeforeReportingStartDates.length,18);
  assert.deepEqual(r.futureDates,['2026-12-30','2026-12-31']);
  assert.equal(r.currentDay,'2026-12-29');assert.equal(r.currentDayPending,true);
  assert.deepEqual(r.missingDates,['2026-12-20','2026-12-21','2026-12-22','2026-12-23','2026-12-25','2026-12-26','2026-12-28']);
  assert.deepEqual(r.candidateDates,['2026-12-20']);
  assert.equal(r.sourceAuthenticityVerified,false);assert.equal(r.readyToPublish,false);assert.equal(r.filesWritten,0);
});
test('UTC day rollover includes the completed day; closed December retains all 13 restart-period days',()=>{
  const current=[day('2026-12-19'),day('2026-12-29')];
  const today=reviewRecovery('2026-12',current,[],{now:new Date('2026-12-29T23:59:59Z')});
  assert.equal(today.currentDayObserved,true);assert.equal(today.originalDays,1);assert.equal(today.expectedDays,10);
  const tomorrow=reviewRecovery('2026-12',current,[],{now:new Date('2026-12-30T00:00:00Z')});
  assert.equal(tomorrow.originalDays,2);assert.equal(tomorrow.expectedDays,11);
  const closed=reviewRecovery('2026-12',current,[],{now:new Date('2027-01-01T00:00:00Z')});
  assert.equal(closed.expectedDays,13);assert.equal(closed.currentDay,null);assert.deepEqual(closed.futureDates,[]);
  assert.equal(closed.missingDates.includes('2026-12-31'),true);
});
test('future months and the first reporting day have no completed days, not a passed recovery',()=>{
  const current=[day('2026-12-19')];
  const future=reviewRecovery('2027-01',current,[],{now:new Date('2026-12-29T16:00:00Z')});
  assert.equal(future.status,'NO_COMPLETED_DAYS');assert.equal(future.expectedDays,0);assert.equal(future.futureDates.length,31);
  const first=reviewRecovery('2026-12',current,[],{now:new Date('2026-12-19T13:00:00Z')});
  assert.equal(first.status,'NO_COMPLETED_DAYS');assert.equal(first.currentDayObserved,true);assert.equal(first.readyToPublish,false);
  assert.throws(()=>reviewRecovery('2026-12',current,[],{now:new Date('invalid')}));
});
