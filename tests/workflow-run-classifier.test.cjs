'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isOperationalWorkflowRun, FULL_PRODUCTION_PUSH_WORKFLOWS,FULL_TECHNICAL_PUSH_WORKFLOWS } = require('../workflow-run-classifier');

test('only reviewed protected producers and technical checks count real main push', () => {
  assert.deepEqual([...FULL_PRODUCTION_PUSH_WORKFLOWS].sort(), [
    'driver-management.yml', 'staff-management.yml'
  ]);
  for (const workflow of FULL_PRODUCTION_PUSH_WORKFLOWS) {
    assert.equal(isOperationalWorkflowRun({ event: 'push', head_branch:'main', status: 'completed', conclusion: 'success' }, workflow), true);
  }
  assert.deepEqual([...FULL_TECHNICAL_PUSH_WORKFLOWS].sort(),['final-freeze-verification.yml','monthly-report-verification.yml','self-healing.yml']);
  for(const workflow of FULL_TECHNICAL_PUSH_WORKFLOWS){
    const run={event:'push',head_branch:'main',status:'completed',conclusion:'success'};
    assert.equal(isOperationalWorkflowRun(run,workflow),true);
    assert.equal(isOperationalWorkflowRun({...run,conclusion:'failure'},workflow),true);
    for(const bad of [{head_branch:'feature'},{head_branch:undefined},{conclusion:'skipped'},{event:'pull_request'}])assert.equal(isOperationalWorkflowRun({...run,...bad},workflow),false);
  }
  for (const ciOnly of ['system-tests.yml', 'monthly-report.yml',
    'convoy-checker.yml', 'event-leadership-reports.yml', 'live-tracker.yml']) {
    assert.equal(isOperationalWorkflowRun({ event: 'push', head_branch:'main', status: 'completed', conclusion: 'success' }, ciOnly), false);
  }
});

test('newest successful Driver or Staff real push supersedes prior failed manual production run', () => {
  const latestFirst = [
    { event: 'push', head_branch:'main',status: 'completed', conclusion: 'success', id: 2 },
    { event: 'workflow_dispatch', status: 'completed', conclusion: 'failure', id: 1 }
  ];
  for (const file of ['driver-management.yml', 'staff-management.yml']) {
    const operational = latestFirst.filter((run) => isOperationalWorkflowRun(run, file));
    assert.deepEqual(operational.map((run) => run.id), [2, 1]);
    assert.equal(operational.find((run) => run.status === 'completed').conclusion, 'success');
  }
  assert.deepEqual(latestFirst.filter((run) => isOperationalWorkflowRun(run, 'final-freeze-verification.yml')).map((r) => r.id), [2,1]);
  assert.deepEqual(latestFirst.filter(run=>isOperationalWorkflowRun(run,'hr-leadership.yml')),[]);
});

test('skipped callback, non-live Convoy manual run and unknown events never count as healthy', () => {
  assert.equal(isOperationalWorkflowRun({ event: 'workflow_run', status: 'completed', conclusion: 'skipped' }, 'driver-management.yml'), false);
  assert.equal(isOperationalWorkflowRun({ event: 'workflow_run', status: 'completed', conclusion: 'failure' }, 'driver-management.yml'), true);
  assert.equal(isOperationalWorkflowRun({ event: 'workflow_dispatch', display_title: 'Convoy test dry-run' }, 'convoy-checker.yml'), false);
  assert.equal(isOperationalWorkflowRun({ event: 'workflow_dispatch', display_title: 'Kings Convoy Checker (live)' }, 'convoy-checker.yml'), true);
  assert.equal(isOperationalWorkflowRun({ event: 'workflow_dispatch', display_title: 'Kings Convoy Checker (dry-run)' }, 'convoy-checker.yml'), false);
  assert.equal(isOperationalWorkflowRun({ event: 'schedule' }, 'system-monitoring.yml'), true);
  assert.equal(isOperationalWorkflowRun({ event: 'pull_request' }, 'driver-management.yml'), false);
  assert.equal(isOperationalWorkflowRun(null, 'driver-management.yml'), false);
});

test('personnel callback success never substitutes for the full consolidated run',()=>{
  const run={event:'workflow_run',status:'completed',conclusion:'success'};
  assert.equal(isOperationalWorkflowRun(run,'leadership-dashboard.yml'),false);
  assert.equal(isOperationalWorkflowRun(run,'staff-leadership-live-overview.yml'),true);
  assert.equal(isOperationalWorkflowRun({event:'schedule'},'leadership-dashboard.yml'),true);
});

test('only actual native onboarding and trusted bot recovery count as full registration, never manual preview',()=>{
 const base={event:'workflow_dispatch',head_branch:'main',status:'completed',conclusion:'success',run_attempt:1};
 const actor={login:'github-actions[bot]'};
 const recovered={...base,display_title:'Kings Driver Register Onboarding Check (scheduled recovery)',actor,triggering_actor:actor};
 const file='driver-register-onboarding.yml';
 assert.equal(isOperationalWorkflowRun({...base,event:'schedule'},file),true);
 assert.equal(isOperationalWorkflowRun(base,file),false);
 assert.equal(isOperationalWorkflowRun({...base,event:'push'},file),false);
 assert.equal(isOperationalWorkflowRun(recovered,file),true);
 assert.equal(isOperationalWorkflowRun({...recovered,triggering_actor:{login:'human'}},file),false);
 assert.equal(isOperationalWorkflowRun({...recovered,run_attempt:2},file),false);
});

test('monthly manual preview and historical proof cannot certify current recurring publication or verification',()=>{
 const r={event:'workflow_dispatch',head_branch:'main',status:'completed',conclusion:'success'};
 for(const [file,accepted,rejected] of [
  ['monthly-report.yml','Kings Monthly Report (publish)',['Kings Monthly Report','Kings Monthly Report (preview)']],
  ['monthly-report-verification.yml','Kings Monthly Report Verification (current)',['Kings Monthly Report Verification','Kings Monthly Report Verification (previous)']]
 ]){
  assert.equal(isOperationalWorkflowRun({...r,display_title:accepted},file),true);
  assert.equal(isOperationalWorkflowRun({...r,display_title:accepted,head_branch:'test'},file),false);
  assert.equal(isOperationalWorkflowRun({...r,display_title:accepted,conclusion:'skipped'},file),false);
  for(const title of rejected)assert.equal(isOperationalWorkflowRun({...r,display_title:title},file),false);
  assert.equal(isOperationalWorkflowRun({...r,event:'schedule'},file),true);
 }
 const fs=require('node:fs'),path=require('node:path');
 const read=file=>fs.readFileSync(path.join(__dirname,'../.github/workflows',file),'utf8');
 assert.match(read('monthly-report.yml'),/run-name:.*Kings Monthly Report \(publish\).*Kings Monthly Report \(preview\)/);
 assert.match(read('monthly-report-verification.yml'),/run-name:.*Kings Monthly Report Verification \(previous\).*Kings Monthly Report Verification \(current\)/);
});

const {sandbox}=require('./sandbox.cjs');
const isoAgo=(minutes)=>new Date(Date.now()-minutes*60000).toISOString();
function runAt(id,event,conclusion,ago,status='completed',extra={}){
 return {id,event,head_branch:'main',status,conclusion,created_at:isoAgo(ago),run_started_at:isoAgo(ago),updated_at:isoAgo(ago),...extra};
}
async function inspect(file,runs,maxAge=90){
 const s=sandbox('system-monitoring.js',{env:{GITHUB_TOKEN:'test-only'},fetch:async()=>new Response(JSON.stringify({workflow_runs:runs}),{status:200})});
 return s.run(`(()=>{const issues=[];return checkWorkflow({file:${JSON.stringify(file)},label:'Test workflow',maxAgeMinutes:${maxAge},severity:'warning',activeGraceMinutes:20},issues).then(result=>({result,issues}));})()`);
}
test('real successful Self-Healing main-push supersedes old failed scheduled status in monitor, not native cadence',async()=>{
 const x=await inspect('self-healing.yml',[runAt(2,'push','success',2),runAt(1,'schedule','failure',10),runAt(0,'schedule','success',180)]);
 assert.equal(x.result.ok,true);
 assert.equal(x.result.latestCompleted.id,2);
 assert.equal(x.result.latestRun.event,'push');
 assert.equal(x.issues.length,0);
});
test('recent technical failure remains visible; old success absence wording no longer says the job did not run',async()=>{
 const x=await inspect('final-freeze-verification.yml',[runAt(2,'push','failure',2),runAt(1,'schedule','success',180)]);
 assert.equal(x.result.ok,false);
 assert.equal(x.result.latestCompleted.id,2);
 const overdue=x.issues.find(i=>i.id==='workflow-overdue:final-freeze-verification.yml');
 assert.match(overdue.message,/no verified successful run/);
 assert.equal(overdue.details.latestCompletedConclusion,'failure');
 assert.ok(x.issues.some(i=>i.id==='workflow-failed:final-freeze-verification.yml'));
});
test('stale or future active runs cannot hide the latest genuine technical error',async()=>{
 const failed=runAt(2,'schedule','failure',50),success=runAt(1,'schedule','success',60);
 for(const offset of [30,-30]){
  const x=await inspect('self-healing.yml',[runAt(3,'push',null,offset,'in_progress'),failed,success]);
  assert.equal(x.result.ok,false);
  assert.equal(x.result.recoveryInProgress,false);
  assert.ok(x.issues.some(i=>i.id==='workflow-failed:self-healing.yml'));
 }
 const recent=await inspect('self-healing.yml',[runAt(3,'push',null,5,'in_progress'),failed,success]);
 assert.equal(recent.result.recoveryInProgress,true);
 assert.ok(recent.result.reasons.includes('recovery-in-progress'));
});
test('recent manual monthly preview never refreshes an overdue production report',async()=>{
 const x=await inspect('monthly-report.yml',[runAt(2,'workflow_dispatch','success',1,'completed',{display_title:'Kings Monthly Report (preview)'}),runAt(1,'schedule','failure',180)]);
 assert.equal(x.result.ok,false);
 assert.equal(x.result.latestCompleted.id,1);
 assert.ok(x.issues.some(i=>i.id==='workflow-overdue:monthly-report.yml'));
});
