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
