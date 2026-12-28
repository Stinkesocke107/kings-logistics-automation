'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {EXPECTED,STAGES,assertCatalog,monthBounds,monthlyAwardsReview,renderReview}
  =require('../kings-monthly-awards-review');
test('award process uses the four fixed monthly categories and no retired awards',()=>{
  const cycle=monthlyAwardsReview('2026-11',undefined,'2026-12-01T00:00:00Z');
  assert.deepEqual(cycle.awards.map(x=>x.id),[...EXPECTED]);
  assert.equal(cycle.awards.length,4);
  assert.equal(cycle.mode,'MANUAL_REVIEW_ONLY');
  assert.equal(cycle.awards[1].includesLeadership,true);
  assert.equal(cycle.awards[3].winningLiveryRecognition,true);
  assert.equal(cycle.rolesChanged,0);
  assert.equal(cycle.discordMessagesSent,0);
  assert.equal(cycle.automaticAwardsGranted,0);
  assert.equal(cycle.winnersSelected,false);
  assert.equal(cycle.originalEvidenceVerified,false);
  assert.equal(cycle.privateNominationsStored,false);
  assert.equal(cycle.pendingCeoFinalApproval,true);
  assert.ok(cycle.awards.every(x=>x.steps.length===STAGES.length&&
    x.steps.every(y=>y.status==='PENDING_AUTHORIZED_REVIEW')));
  assert.doesNotMatch(JSON.stringify(cycle),/high-staff-of-the-month|excellence-award/);
});
test('monthly UTC boundaries are deterministic; invalid dates and catalog mutations fail closed',()=>{
  assert.deepEqual(monthBounds('2027-12'),{
    month:'2027-12',startUtc:'2027-12-01T00:00:00.000Z',
    endExclusiveUtc:'2028-01-01T00:00:00.000Z'
  });
  for(const value of ['2026-00','2026-13','2026-1','2026-11-01','2010-11',null,{},'2099-x1'])
    assert.throws(()=>monthBounds(value));
  const cat=require('../data/awards-catalog.json');
  assertCatalog(cat);
  for(const altered of [
    {...cat,mode:'automatic'},
    {...cat,awards:cat.awards.slice(1)},
    {...cat,awards:cat.awards.map((x,i)=>i===1?{...x,includesLeadership:false}:x)},
    {...cat,awards:cat.awards.map((x,i)=>i===3?{...x,winningLiveryRecognition:false}:x)},
    {...cat,awards:cat.awards.map((x,i)=>i===0?{...x,name:'Driver Excellence Award'}:x)},
    {...cat,awards:cat.awards.map((x,i)=>i===2?{...x,scope:'returning'}:x)}
  ])assert.throws(()=>assertCatalog(altered));
});
test('staff checklist remains candidate-free, human-controlled and side-effect-free',()=>{
  const text=renderReview('2026-11');
  for(const award of ['Driver of the Month','Staff of the Month',
    'Recruiter of the Month','Photo of the Month'])
    assert.ok(text.includes(award));
  assert.equal((text.match(/## /g)||[]).length,4);
  assert.equal((text.match(/- \[ \]/g)||[]).length,STAGES.length*4);
  const source=fs.readFileSync(path.join(__dirname,'../kings-monthly-awards-review.js'),'utf8');
  assert.doesNotMatch(source,/fetch\(|writeFileSync|appendFileSync|POST|PATCH|DELETE|DISCORD_BOT_TOKEN|grantRole/);
  assert.doesNotMatch(text,/\<@\d+\>|https:\/\/discord\.com\/api/);
});

test('current award evidence has no inactive-driver quota and counts only confirmed first admissions',()=>{
 const review=monthlyAwardsReview('2026-11');
 assert.match(review.awards[0].evidenceToReview,/no mileage or inactivity quota/);
 assert.match(review.awards[2].evidenceToReview,/first Driver admission only; exclude returning Drivers/);
});

test('current month is preparation only until exact UTC closing boundary; future month has no review',()=>{
 const open=monthlyAwardsReview('2026-12',undefined,'2026-12-31T23:59:59.999Z');
 assert.equal(open.periodStatus,'OPEN');assert.equal(open.reviewStatus,'PREPARATION_ONLY');
 assert.equal(open.publicationGate,'UTC_MONTH_NOT_CLOSED');assert.equal(open.publicationAuthorized,false);
 for(const a of open.awards){
  assert.ok(a.steps.slice(0,3).every(x=>x.status==='PENDING_AUTHORIZED_PREPARATION'));
  assert.ok(a.steps.slice(3).every(x=>x.status==='BLOCKED_UNTIL_UTC_MONTH_CLOSED'));
 }
 const future=monthlyAwardsReview('2027-01',undefined,'2026-12-31T23:59:59.999Z');
 assert.equal(future.periodStatus,'NOT_STARTED');assert.ok(future.awards.every(a=>a.steps.every(x=>x.status==='BLOCKED_UNTIL_UTC_MONTH_START')));
 const closed=monthlyAwardsReview('2026-12',undefined,'2027-01-01T00:00:00.000Z');
 assert.equal(closed.periodStatus,'CLOSED');assert.equal(closed.publicationGate,'AUTHORIZED_HUMAN_REVIEW_REQUIRED');
 assert.equal(closed.publicationAuthorized,false);assert.equal(closed.winnersSelected,false);
 assert.ok(closed.awards.every(a=>a.steps.every(x=>x.status==='PENDING_AUTHORIZED_REVIEW')));
 assert.throws(()=>monthlyAwardsReview('2026-12',undefined,'invalid'));
 assert.match(renderReview('2026-12','2026-12-29T00:00:00Z'),/Do not select a final winner or publish before the UTC month closes/);
});
test('Recruiter private evidence requires distinct original first admissions and authorized HR review',()=>{
 const a=monthlyAwardsReview('2026-12',undefined,'2027-01-01T00:00:00Z').awards[2];
 assert.match(a.privateSourceReview,/unique original decision in private HR Leadership evidence/);
 assert.match(a.privateSourceReview,/Exclude returners, duplicate grants/);
 assert.match(a.privateSourceReview,/Founder & CEO, Head of HR and HR Manager/);
});
