'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../.github/workflows/central-scheduler.yml'), 'utf8');

test('Central Scheduler reads main branch production runs for freshness decisions', () => {
  const start = source.indexOf('managed_run_snapshot()');
  const stop = source.indexOf('active_managed_run()', start);
  assert.ok(start >= 0 && stop > start);
  const snapshot = source.slice(start, stop);
  assert.ok(snapshot.includes('-f per_page=50'));
  assert.ok(snapshot.includes('-f branch=main'), 'No feature-branch success can count as main production success.');
});

test('Central Scheduler treats future-dated GitHub metadata as a manual-review blocker', () => {
  for (const age of ['active_age', 'age', 'completed_age']) {
    assert.ok(source.includes('if [ "$' + age + '" -lt -300 ]; then'),
      'Missing future-skew guard for ' + age);
  }
  assert.ok(source.includes('recovery deferred for operator review.'));
});

test('Central Scheduler never recovers manual restores or Event approvals', () => {
  assert.ok(source.includes('dispatch_if_due live-tracker.yml 300'));
  assert.ok(source.includes('dispatch_if_due system-monitoring.yml 4500'));
  assert.ok(!source.includes('dispatch_if_due core-recovery.yml'));
  assert.ok(!source.includes('dispatch_if_due event-operations-manual-review.yml'));
});

// Execute the actual workflow's embedded Bash with a fake gh executable.
// This catches accidental regressions where an old active run is re-dispatched.
test('Central Scheduler never dispatches a second job while an overdue run is still active', () => {
  const os = require('node:os');
  const {spawnSync} = require('node:child_process');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'kings-scheduler-'));
  try {
    const contents = source;
    const start = contents.indexOf('      - name: Run one resilient scheduler pass');
    const begin = contents.indexOf('        run: |\n', start);
    const end = contents.indexOf('\n      - name: Scheduler summary', begin);
    assert.ok(begin > start && end > begin);
    const script = contents.slice(begin + '        run: |\n'.length, end)
      .split('\n').map((line) => line.startsWith('          ') ? line.slice(10) : line).join('\n');
    const oldTime = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
    const fixture = path.join(temp, 'snapshot.json');
    const dispatched = path.join(temp, 'dispatch.txt');
    const fakeGh = path.join(temp, 'gh');
    fs.writeFileSync(fakeGh, '#!/bin/sh\ncase " $* " in\n  *" --method POST "*) echo POST >> "$KINGS_TEST_DISPATCH";;\n  *" --method GET "*) cat "$KINGS_TEST_SNAPSHOT";;\n  *) printf active;;\nesac\n');
    fs.chmodSync(fakeGh, 0o755);
    for (const event of ['schedule', 'push', 'workflow_run']) {
      fs.writeFileSync(fixture, JSON.stringify({workflow_runs:[
        {id:456, event, head_branch:'main', status:'in_progress', created_at:oldTime}
      ]}));
      const result = spawnSync('bash', ['-c', 'set -euo pipefail\n' + script], {
      cwd: path.resolve(__dirname, '..'), encoding: 'utf8', timeout: 15000,
      env: {...process.env, PATH: temp + path.delimiter + process.env.PATH,
        GITHUB_EVENT_NAME:'schedule', GITHUB_REPOSITORY:'test/kings',
        KINGS_TEST_SNAPSHOT:fixture, KINGS_TEST_DISPATCH:dispatched}
    });
    assert.equal(result.status, 0, result.stderr + '\n' + result.stdout);
    assert.equal(fs.existsSync(dispatched), false, 'An overdue active GitHub run must NEVER be dispatched again');
    assert.match(result.stdout, /operator review required\. No duplicate dispatch/);
    }
  } finally {
    fs.rmSync(temp, {recursive:true, force:true});
  }
});

test('Central Scheduler blocks recovery during a production main push as well as a schedule', () => {
  const activeFunction = source.slice(source.indexOf('active_managed_run()'), source.indexOf('latest_successful_run()'));
  assert.match(activeFunction, /\.event == "push"/,
    'Main branch code push may still be writing protected Driver, Staff or Tracker data.');
  assert.match(activeFunction, /\.status == "in_progress"/);
  assert.match(activeFunction, /\.status == "queued"/);
});

test('five-minute Live Systems recovery rechecks a completion before dispatching',()=>{
 const guard=source.slice(source.indexOf('# A competing watchdog may have completed'),source.indexOf('echo "${workflow}: overdue with no recent active run'));
 assert.match(guard,/latest_successful_run/);assert.match(guard,/latest_completed_run/);
 assert.match(guard,/max_success_age_seconds/);assert.match(guard,/cooldown_seconds/);
 assert.match(guard,/no duplicate dispatch/);
});

test('five-minute Convoy recovery uses live success only and ignores completed dry-runs',()=>{
 const {spawnSync}=require('node:child_process');
 const from=source.indexOf('latest_successful_run()');
 const to=source.indexOf('dispatch_if_due()',from);
 assert.ok(to>from);
 const funcs=source.slice(from,to);
 const snapshot={workflow_runs:[
  {event:'workflow_dispatch',display_title:'Kings Convoy Checker (dry-run)',status:'completed',conclusion:'success',updated_at:'dry-run'},
  {event:'workflow_dispatch',display_title:'Kings Convoy Checker (live)',status:'completed',conclusion:'success',updated_at:'live'}
 ]};
 const r=spawnSync('bash',['-c',funcs+'\nlatest_successful_run "$SNAPSHOT" convoy-checker.yml; latest_completed_run "$SNAPSHOT" convoy-checker.yml'],{env:{...process.env,SNAPSHOT:JSON.stringify(snapshot)},encoding:'utf8'});
 assert.equal(r.status,0,r.stderr);assert.deepEqual(r.stdout.trim().split('\n'),['live','live']);
 assert.match(source,/dispatch_if_due convoy-checker\.yml 300 live/);
 assert.doesNotMatch(source,/dispatch_if_due convoy-checker\.yml 900 live/);
});

test('registration catch-up distinguishes preview from trusted native/recovery runs and passes only the dedicated recovery input',()=>{
 const {spawnSync}=require('node:child_process');
 const from=source.indexOf('latest_successful_run()');
 const to=source.indexOf('# No scheduler-driven Loyalty LIVE role sync',from);
 const funcs=source.slice(from,to);
 const old=new Date(Date.now()-180*60000).toISOString(),fresh=new Date(Date.now()-60*1000).toISOString();
 const actor={login:'github-actions[bot]'};
 const base={event:'schedule',status:'completed',conclusion:'success',updated_at:old};
 const preview={...base,event:'workflow_dispatch',display_title:'Kings Driver Register Onboarding Check',updated_at:fresh,actor,triggering_actor:actor,run_attempt:1};
 const recovered={...preview,display_title:'Kings Driver Register Onboarding Check (scheduled recovery)'};
 const run=(runs,second)=>spawnSync('bash',['-c',funcs+'\nmanaged_run_snapshot(){ if [ -f "$TEST_FLAG" ]; then printf "%s" "$SECOND"; else touch "$TEST_FLAG"; printf "%s" "$FIRST"; fi; }\nactive_managed_run(){ :; }\ngh(){ echo "MUTATION: $*"; }\nsleep(){ :; }\ndispatch_if_due driver-register-onboarding.yml 9000 "" 1200 3600'],{encoding:'utf8',env:{...process.env,GITHUB_REPOSITORY:'test/kings',FIRST:JSON.stringify({workflow_runs:runs}),SECOND:JSON.stringify({workflow_runs:second||runs}),TEST_FLAG:require('node:path').join(require('node:os').tmpdir(),'ksched-'+require('node:crypto').randomUUID())}});
 const overdue=run([preview,base]);
 assert.equal(overdue.status,0,overdue.stderr);
 assert.match(overdue.stdout,/MUTATION:.*driver-register-onboarding\.yml\/dispatches.*inputs\[recover_scheduled_registration\]=true/);
 assert.doesNotMatch(overdue.stdout,/inputs\[(initialize_membership_history|sync_driver_register|publish_private_hr_case_view)\]/);
 const race=run([preview,base],[recovered,base]);
 assert.equal(race.status,0,race.stderr);
 assert.match(race.stdout,/fresh success appeared/);
 assert.doesNotMatch(race.stdout,/MUTATION/);
 assert.match(source,/dispatch_if_due self-healing\.yml 5400 '' 1200 1800/);
});

test('scheduler counts only reviewed main Self-Healing push proof, including failed attempts for cooldown',()=>{
 const {spawnSync}=require('node:child_process');
 const from=source.indexOf('latest_successful_run()');
 const to=source.indexOf('dispatch_if_due()',from);
 const funcs=source.slice(from,to);
 const base={event:'schedule',status:'completed',conclusion:'success',updated_at:'native'};
 const push={event:'push',head_branch:'main',status:'completed',conclusion:'success',updated_at:'reviewed'};
 const run=(workflow,runs)=>spawnSync('bash',['-c',funcs+'\nlatest_successful_run "$SNAPSHOT" "$WORKFLOW"; latest_completed_run "$SNAPSHOT" "$WORKFLOW"'],{encoding:'utf8',env:{...process.env,SNAPSHOT:JSON.stringify({workflow_runs:runs}),WORKFLOW:workflow}});
 const success=run('self-healing.yml',[push,base]);
 assert.equal(success.status,0,success.stderr);assert.deepEqual(success.stdout.trim().split('\n'),['reviewed','reviewed']);
 const failure=run('self-healing.yml',[{...push,conclusion:'failure'},base]);
 assert.equal(failure.status,0,failure.stderr);assert.deepEqual(failure.stdout.trim().split('\n'),['native','reviewed']);
 for(const [file,r] of [['live-tracker.yml',push],['driver-updates.yml',push],['self-healing.yml',{...push,head_branch:'test'}],['self-healing.yml',{...push,conclusion:'skipped'}]]){
  const check=run(file,[r,base]);assert.equal(check.status,0,check.stderr);assert.deepEqual(check.stdout.trim().split('\n'),['native','native']);
 }
});

test('one existing dispatch-owner job is serialized without canceling a running pass',()=>{
 const job=source.slice(source.indexOf('  scheduler-engine:'),source.indexOf('    steps:',source.indexOf('  scheduler-engine:')));
 assert.match(job,/concurrency:\s+group: kings-central-scheduler-recovery-owner\s+cancel-in-progress: false/);
 assert.match(source,/schedule:\s+- cron: '3-58\/5/);
 assert.match(source,/workflow_run:\s+workflows:/);
 assert.doesNotMatch(source,/^concurrency:/m,'Do not introduce a workflow-level lock.');
});
test('sole scheduler POST is not retried if the new run is delayed or ambiguous',()=>{
 const {spawnSync}=require('node:child_process');
 const from=source.indexOf('managed_run_snapshot()');
 const to=source.indexOf('# No scheduler-driven Loyalty LIVE role sync',from);
 const funcs=source.slice(from,to);
 const past=new Date(Date.now()-40*60*1000).toISOString();
 const created=new Date(Date.now()+10000).toISOString().replace(/\.\d+Z$/,'Z');
 const old={id:100,head_branch:'main',event:'schedule',status:'completed',conclusion:'success',updated_at:past};
 const newRun={id:101,head_branch:'main',event:'workflow_dispatch',status:'queued',created_at:created,actor:{login:'github-actions[bot]'},triggering_actor:{login:'github-actions[bot]'},run_attempt:1};
 const testScript=funcs+'\nmanaged_run_snapshot(){ if [ -f "$TEST_FLAG" ]; then printf "%s" "$AFTER"; else printf "%s" "$BEFORE"; fi; }\ngh(){ echo "POST: $*"; touch "$TEST_FLAG"; }\nsleep(){ :; }\ndispatch_if_due live-tracker.yml 300';
 for(const [label,after] of [['visible',[newRun,old]],['ambiguous',[newRun,{...newRun,id:102},old]],['delayed',[old]]]){
  const flag=path.join(require('node:os').tmpdir(),'ksched-post-'+require('node:crypto').randomUUID());
  try{
   const r=spawnSync('bash',['-c',testScript],{encoding:'utf8',env:{...process.env,GITHUB_REPOSITORY:'test/kings',TEST_FLAG:flag,BEFORE:JSON.stringify({workflow_runs:[old]}),AFTER:JSON.stringify({workflow_runs:after})}});
   assert.equal(r.status,0,r.stderr);assert.equal((r.stdout.match(/POST:/g)||[]).length,1);
   if(label==='visible')assert.match(r.stdout,/single scheduler recovery visible \(run 101\)/);
   else assert.match(r.stdout,/no repeat POST in this pass/);
  }finally{fs.rmSync(flag,{force:true});}
 }
});

function convoyTimingScenario({firstRuns,firstReceipt,secondRuns,secondReceipt,visible='live'}={}){
 const {spawnSync}=require('node:child_process');
 const os=require('node:os');
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'kings-convoy-timing-'));
 try{
  const time=Date.now(),at=seconds=>new Date(time-seconds*1000).toISOString();
  const success={id:501,event:'workflow_dispatch',display_title:'Kings Convoy Checker (live)',head_branch:'main',
    status:'completed',conclusion:'success',run_started_at:at(390),updated_at:at(180)};
  const proof={version:1,updatedAt:at(360),checkedAt:at(220),
    totalThreads:41,actualConvoys:40,ignoredTemplates:1,testThreads:0,activeThreads:8,archivedThreads:33};
  const payload=value=>value===null?'UNAVAILABLE':JSON.stringify({
    type:'file',encoding:'base64',content:Buffer.from(JSON.stringify(value)).toString('base64').match(/.{1,60}/g).join('\n')+'\n'});
  const resolve=(fn,v)=>fn?fn(v,at):v;
  const first=resolve(firstRuns,[success]),second=resolve(secondRuns,first);
  const rec1=resolve(firstReceipt,proof),rec2=resolve(secondReceipt,rec1);
  const actor={login:'github-actions[bot]'};
  const observed={id:502,event:'workflow_dispatch',head_branch:'main',display_title:'Kings Convoy Checker ('+visible+')',
    status:'queued',created_at:new Date(time+10000).toISOString().replace(/\.\d+Z$/,'Z'),actor,triggering_actor:actor,run_attempt:1};
  const after=visible==='missing'?second:[observed,...second];
  const funcs=source.slice(source.indexOf('managed_run_snapshot()'),source.indexOf('# No scheduler-driven Loyalty LIVE role sync'));
  const bash=funcs+String.raw`
managed_run_snapshot(){
  if [ -f "$TEST_POST" ]; then printf "%s" "$AFTER"
  elif [ -f "$TEST_READ" ]; then printf "%s" "$SECOND"
  else touch "$TEST_READ"; printf "%s" "$FIRST"; fi
}
gh(){
  if [[ " $* " == *" --method POST "* ]]; then
    echo "POST: $*"; touch "$TEST_POST"; return 0
  fi
  if [[ "$*" != *"contents/data/convoy-completeness-state.json"* ]] || [[ "$*" != *"ref=main"* ]]; then return 99; fi
  if [ -f "$TEST_PROOF" ]; then value="$RECEIPT2"; else touch "$TEST_PROOF"; value="$RECEIPT1"; fi
  [ "$value" != "UNAVAILABLE" ] || return 1
  printf "%s" "$value"
}
sleep(){ :; }
dispatch_if_due convoy-checker.yml 300 live
`;
  return spawnSync('bash',['-c','set -euo pipefail\n'+bash],{encoding:'utf8',timeout:15000,
    env:{...process.env,GITHUB_REPOSITORY:'test/kings',TEST_POST:path.join(tmp,'post'),TEST_READ:path.join(tmp,'read'),
      TEST_PROOF:path.join(tmp,'proof'),FIRST:JSON.stringify({workflow_runs:first}),SECOND:JSON.stringify({workflow_runs:second}),
      AFTER:JSON.stringify({workflow_runs:after}),RECEIPT1:payload(rec1),RECEIPT2:payload(rec2)}});
 }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}

test('Convoy scheduler uses the verified source clock, not the later successful completion or extra cooldown',()=>{
 const r=convoyTimingScenario();
 assert.equal(r.status,0,r.stderr+'\n'+r.stdout);
 assert.match(r.stdout,/recovery clock uses verified live source generation/);
 assert.equal((r.stdout.match(/POST:/g)||[]).length,1);
 assert.match(r.stdout,/inputs\[mode\]=live/);
 assert.match(r.stdout,/single scheduler recovery visible \(run 502\)/);
});

test('Convoy scheduler never dispatches when only the source itself is still fresh',()=>{
 const r=convoyTimingScenario({
  firstRuns:(runs,at)=>[{...runs[0],run_started_at:at(170),updated_at:at(30)}],
  firstReceipt:(p,at)=>({...p,updatedAt:at(150),checkedAt:at(50)})});
 assert.equal(r.status,0,r.stderr);
 assert.match(r.stdout,/recovery clock uses verified live source generation/);
 assert.match(r.stdout,/still healthy/);
 assert.doesNotMatch(r.stdout,/POST:/);
});

test('legacy, malformed, missing or different-run Convoy receipts retain the conservative completion guard',()=>{
 for(const bad of [
  ()=>null,
  p=>({...p,version:undefined}),
  p=>({...p,actualConvoys:41}),
  (p,at)=>({...p,updatedAt:at(500),checkedAt:at(450)}),
  (p,at)=>({...p,checkedAt:at(100)}),
  p=>({...p,checkedAt:'not-a-date'})
 ]){
  const r=convoyTimingScenario({firstReceipt:bad});
  assert.equal(r.status,0,r.stderr);
  assert.match(r.stdout,/still healthy/);
  assert.doesNotMatch(r.stdout,/recovery clock uses verified live source generation|POST:/);
 }
});

test('a newer failed Convoy execution retains the full failure cooldown even if a past source is overdue',()=>{
 const r=convoyTimingScenario({firstRuns:(runs,at)=>[
  {...runs[0],id:600,conclusion:'failure',run_started_at:at(140),updated_at:at(30)},
  {...runs[0],run_started_at:at(900),updated_at:at(600)}
 ]});
 assert.equal(r.status,0,r.stderr);
 assert.match(r.stdout,/recently completed a managed run; observing 300-second recovery cooldown/);
 assert.doesNotMatch(r.stdout,/recovery clock uses verified live source generation|POST:/);
});

test('Convoy recovery rechecks a competing fresh source and active runs before the sole POST',()=>{
 const fresh=convoyTimingScenario({
  secondRuns:(runs,at)=>[{...runs[0],id:603,run_started_at:at(90),updated_at:at(5)},...runs],
  secondReceipt:(p,at)=>({...p,updatedAt:at(80),checkedAt:at(30)})
 });
 assert.equal(fresh.status,0,fresh.stderr);
 assert.match(fresh.stdout,/fresh success appeared/);
 assert.doesNotMatch(fresh.stdout,/POST:/);
 const active=convoyTimingScenario({secondRuns:(runs,at)=>[
  {...runs[0],id:604,status:'in_progress',conclusion:null,created_at:at(1)},...runs]});
 assert.equal(active.status,0,active.stderr);
 assert.match(active.stdout,/active run appeared/);
 assert.doesNotMatch(active.stdout,/POST:/);
});

test('Convoy dispatch observation accepts only a new live bot-owned run and never repeats POST',()=>{
 for(const visible of ['dry-run','missing']){
  const r=convoyTimingScenario({visible});
  assert.equal(r.status,0,r.stderr);
  assert.equal((r.stdout.match(/POST:/g)||[]).length,1);
  assert.match(r.stdout,/no repeat POST in this pass/);
  assert.doesNotMatch(r.stdout,/single scheduler recovery visible/);
 }
});

test('onboarding dispatch acknowledges only a unique new first-attempt trusted recovery, never a preview or native run',()=>{
 const {spawnSync}=require('node:child_process');
 const from=source.indexOf('managed_run_snapshot()');
 const to=source.indexOf('# No scheduler-driven Loyalty LIVE role sync',from);
 const funcs=source.slice(from,to);
 const past=new Date(Date.now()-180*60000).toISOString();
 const created=new Date(Date.now()+10000).toISOString().replace(/\.\d+Z$/,'Z');
 const old={id:100,head_branch:'main',event:'schedule',status:'completed',conclusion:'success',updated_at:past};
 const actor={login:'github-actions[bot]'};
 const recovery={id:101,head_branch:'main',event:'workflow_dispatch',status:'queued',created_at:created,display_title:'Kings Driver Register Onboarding Check (scheduled recovery)',actor,triggering_actor:actor,run_attempt:1};
 const testScript=funcs+'\nmanaged_run_snapshot(){ if [ -f "$TEST_FLAG" ]; then printf "%s" "$AFTER"; else printf "%s" "$BEFORE"; fi; }\ngh(){ echo "POST: $*"; touch "$TEST_FLAG"; }\nsleep(){ :; }\ndispatch_if_due driver-register-onboarding.yml 9000 "" 1200 3600';
 for(const [label,after] of [
  ['visible',[recovery,old]],
  ['preview',[{...recovery,display_title:'Kings Driver Register Onboarding Check'},old]],
  ['untrusted',[{...recovery,triggering_actor:{login:'human'}},old]],
  ['rerun',[{...recovery,run_attempt:2},old]],
  ['native',[{...recovery,event:'schedule'},old]],
  ['ambiguous',[recovery,{...recovery,id:102},old]],
  ['delayed',[old]]
 ]){
  const flag=path.join(require('node:os').tmpdir(),'ksched-registration-'+require('node:crypto').randomUUID());
  try{
   const r=spawnSync('bash',['-c',testScript],{encoding:'utf8',env:{...process.env,GITHUB_REPOSITORY:'test/kings',TEST_FLAG:flag,BEFORE:JSON.stringify({workflow_runs:[old]}),AFTER:JSON.stringify({workflow_runs:after})}});
   assert.equal(r.status,0,r.stderr);assert.equal((r.stdout.match(/POST:/g)||[]).length,1);
   assert.match(r.stdout,/inputs\[recover_scheduled_registration\]=true/);
   if(label==='visible')assert.match(r.stdout,/single scheduler recovery visible \(run 101\)/);
   else assert.match(r.stdout,/no repeat POST in this pass/);
  }finally{fs.rmSync(flag,{force:true});}
 }
});
