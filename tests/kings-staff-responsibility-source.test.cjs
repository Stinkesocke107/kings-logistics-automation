'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {staffReviewWorklist,renderStaffWorklist,renderResponsibilityRouting,RESPONSIBILITIES}=require('../kings-staff-responsibility-source');
const nowMs=Date.parse('2026-12-20T04:20:00Z');
const org={source:'live-discord-observed-staff-organization',hierarchyStaff:12,staffNeedingPositionDepartmentReview:3,
 supplemental:[{label:'Trial Staff',status:'verified',count:1},{label:'External Staff',status:'ambiguous',count:null},{label:'Advisor',status:'verified',count:0}]};
const summary={version:1,mode:'live',authority:'discord',updatedAt:'2026-12-20T04:10:00Z',positionSchema:'discord-staff-positions-v2',
 baselineCreated:false,positionBaselineMigrated:false,pendingManualReviews:2};
test('responsibility worklist routes only observed review indicators, never assigns people or sums overlapping cases',()=>{
 const r=staffReviewWorklist(org,summary,{nowMs});
 assert.equal(r.coverageReviewPeople,3);assert.equal(r.pendingStaffChangeObservations,2);
 assert.deepEqual(r.items.map(x=>[x.key,x.count]),[['position-coverage',3],['supplemental-external-staff',null],['staff-change-journal',2]]);
 assert.equal(r.individualAssignments,false);assert.equal(r.automaticDecisions,false);
 assert.match(renderStaffWorklist(r),/Review indicators may overlap/);
 assert.doesNotMatch(JSON.stringify(r),/discordUserId|username|tmpId|joinDate/);
});
test('stale, missing, future, migrated, preview or malformed Staff summaries are never reported as zero reviews',()=>{
 for(const bad of [null,{}, {...summary,updatedAt:'2026-12-20T03:00:00Z'},{...summary,updatedAt:'2026-12-20T04:21:00Z'},
   {...summary,positionBaselineMigrated:true},{...summary,mode:'dry-run'},{...summary,pendingManualReviews:-1}]){
  const r=staffReviewWorklist(org,bad,{nowMs});
  assert.equal(r.pendingStaffChangeObservations,null);
  assert.equal(r.changeJournalStatus,'unavailable');
  assert.ok(r.items.some(x=>x.key==='staff-change-source'));
 }
});
test('resolved review indicators disappear automatically; missing optional Advisor is not a forced staffing action',()=>{
 const cleared={...org,staffNeedingPositionDepartmentReview:0,supplemental:org.supplemental.map(r=>({...r,status:r.label==='Advisor'?'missing':'verified'}))};
 const r=staffReviewWorklist(cleared,{...summary,pendingManualReviews:0},{nowMs});
 assert.deepEqual(r.items,[]);
 assert.match(renderStaffWorklist(r),/No open review indicators/);
 assert.throws(()=>staffReviewWorklist({...org,staffNeedingPositionDepartmentReview:13},summary,{nowMs}),/unverified/);
 assert.throws(()=>staffReviewWorklist({...org,supplemental:org.supplemental.slice(0,2)},summary,{nowMs}),/incomplete/);
});
test('six department routing references existing HR and Events systems without creating a Staff LOA/assignment workflow',()=>{
 assert.deepEqual(RESPONSIBILITIES.map(x=>x.department),['Human Resources','Events','Media','Add-On','Development','Driver Operations']);
 const text=renderResponsibilityRouting();
 assert.match(text,/Support & Community/);assert.match(text,/existing private HR reviews/);
 assert.match(text,/existing Event Leadership worklist/);assert.match(text,/Advisor has no additional authority/);
 assert.doesNotMatch(text,/Staff LOA|quota|automatically assign/i);
 assert.ok(text.length<=1024);
});

test('external general/team mismatch remains explicitly advisory; both departments stay separate from internal hierarchy',()=>{
 const scoped={...org,supplemental:org.supplemental.map(r=>r.label==='External Staff'?{...r,status:'verified',count:2,teamWithoutGeneral:1,generalWithoutTeam:2}:r)};
 const r=staffReviewWorklist(scoped,summary,{nowMs});
 assert.equal(r.items.find(x=>x.key==='external-team-coverage').count,3);
 assert.match(renderStaffWorklist(r),/external team\/general role alignment/);
});
