'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {assessDailyUtcSchedule}=require('../scheduled-cadence-health');
const {sandbox}=require('./sandbox.cjs');

const config={hour:7,minute:17,graceMinutes:120};
const run=(date,id=1)=>({id,event:'schedule',status:'completed',conclusion:'success',created_at:date});
const z=(s)=>new Date(s).getTime();

test('Kings daily UTC schedule: eight-hour late onboarding run is still flagged despite success',()=>{
  const due='2026-11-21T07:17:00.000Z';
  const late='2026-11-21T15:19:53.000Z';
  const r=assessDailyUtcSchedule([run(late)],{...config,now:'2026-11-21T16:05:00Z'});
  assert.equal(r.status,'late');
  assert.equal(r.expectedAt,due);
  assert.equal(r.actualAt,late);
  assert.equal(r.delayMinutes,482);
  assert.equal(r.runId,1);
});

test('on-time scheduled run remains healthy and does not use earlier manual runs',()=>{
  const due='2026-11-21T07:17:00.000Z';
  const r=assessDailyUtcSchedule([
    {id:3,event:'workflow_dispatch',created_at:'2026-11-21T15:19:53Z'},
    run('2026-11-21T07:22:00Z',2)
  ],{...config,now:'2026-11-21T16:05:00Z'});
  assert.equal(r.status,'on-time');
  assert.equal(r.expectedAt,due);
  assert.equal(r.delayMinutes,5);
});

test('manual or push success does not disguise a missed daily cron run',()=>{
  const r=assessDailyUtcSchedule([
    {id:1,event:'workflow_dispatch',created_at:'2026-11-21T10:00:00Z'},
    {id:2,event:'push',created_at:'2026-11-21T11:00:00Z'},
    run('2026-11-20T07:19:00Z',3)
  ],{...config,now:'2026-11-21T16:05:00Z'});
  assert.equal(r.status,'missing');
  assert.equal(r.expectedAt,'2026-11-21T07:17:00.000Z');
});

test('before grace expires, check previous UTC day instead of marking today missed',()=>{
  const r=assessDailyUtcSchedule([run('2026-11-20T07:20:00Z')],{
    ...config,now:'2026-11-21T08:00:00Z'
  });
  assert.equal(r.status,'on-time');
  assert.equal(r.expectedAt,'2026-11-20T07:17:00.000Z');
});

test('UTC scheduler does not reinterpret summer daylight saving as CET',()=>{
  const r=assessDailyUtcSchedule([run('2027-05-16T07:18:00Z')],{
    ...config,now:'2027-05-16T15:00:00Z'
  });
  assert.equal(r.status,'on-time');
  assert.equal(r.expectedAt,'2027-05-16T07:17:00.000Z');
});

test('impossible scheduled timestamps do not hide missing jobs',()=>{
  const r=assessDailyUtcSchedule([run('garbage'),run('2026-11-22T07:17:00Z')],{
    ...config,now:'2026-11-21T16:05:00Z'
  });
  assert.equal(r.status,'missing');
});

test('Kings monitor warns on missed onboarding even when a recent manual run succeeded',async()=>{
  const s=sandbox('system-monitoring.js',{
    env:{GITHUB_TOKEN:'test-only'},
    fetch:async()=>new Response(JSON.stringify({workflow_runs:[{
      id:555,event:'workflow_dispatch',created_at:new Date().toISOString(),
      updated_at:new Date().toISOString(),status:'completed',conclusion:'success'
    }]}),{status:200})
  });
  const check=await s.run(`(()=>{const issues=[];return checkWorkflow({
    file:'driver-register-onboarding.yml',label:'Driver Registration Onboarding',
    maxAgeMinutes:2160,severity:'warning',dailyUtcSchedule:{hour:7,minute:17,graceMinutes:120}
  },issues).then(result=>({result,issues}));})()`);
  assert.equal(check.result.ok,false);
  assert.equal(check.result.scheduleCadence.status,'missing');
  assert.ok(check.issues.some(item=>item.id==='workflow-schedule-missing:driver-register-onboarding.yml'));
  assert.ok(check.result.reasons.includes('schedule-missing'));
});

test('Kings registry and private audit schedule agree and never auto-dispatch personnel workflows',()=>{
  const registry=require('../kings-workflow-registry.js');
  const entry=registry.WORKFLOW_REGISTRY.find(x=>x.file==='driver-register-onboarding.yml');
  assert.deepEqual(entry.dailyUtcSchedule,{hour:1,minute:17,graceMinutes:30,intervalHours:2});
  assert.ok(!entry.optionalUntilFirstRun);
  const workflow=fs.readFileSync(path.join(__dirname,'..','.github','workflows','driver-register-onboarding.yml'),'utf8');
  assert.match(workflow,/cron: '17 1-23\/2 \* \* \*'/);
  assert.match(workflow,/KINGS_TMP_VTC_REVIEW_MODE: audit-driver-only-publish/);
  const monitor=fs.readFileSync(path.join(__dirname,'..','system-monitoring.js'),'utf8');
  assert.match(monitor,/assessDailyUtcSchedule\(allRuns, config\.dailyUtcSchedule\)/);
});

const twoHour={hour:1,minute:17,graceMinutes:30,intervalHours:2};
test('two-hour cadence detects missed native runs despite a manual recovery preview',()=>{
 const r=assessDailyUtcSchedule([run('2026-12-19T13:18:00Z'),{id:22,event:'workflow_dispatch',created_at:'2026-12-19T15:25:00Z'}],{...twoHour,now:'2026-12-19T16:00:00Z'});
 assert.equal(r.status,'missing');assert.equal(r.expectedAt,'2026-12-19T15:17:00.000Z');
});
test('two-hour cadence distinguishes on-time, late, and previous slot during grace',()=>{
 const runs=[run('2026-12-19T23:19:00Z',1),run('2026-12-20T01:49:00Z',2)];
 const within=assessDailyUtcSchedule(runs,{...twoHour,now:'2026-12-20T01:40:00Z'});
 assert.equal(within.status,'on-time');assert.equal(within.expectedAt,'2026-12-19T23:17:00.000Z');
 const late=assessDailyUtcSchedule(runs,{...twoHour,now:'2026-12-20T02:00:00Z'});
 assert.equal(late.status,'late');assert.equal(late.delayMinutes,32);
 const healthy=assessDailyUtcSchedule([run('2026-12-20T01:18:00Z')],{...twoHour,now:'2026-12-20T02:00:00Z'});
 assert.equal(healthy.status,'on-time');
 assert.throws(()=>assessDailyUtcSchedule([],{...twoHour,intervalHours:5}),/Invalid/);
});

test('recovery continuity uses real full-success completion, not preview, failed, malformed or future run metadata',()=>{
 const {assessRegistrationRecovery}=require('../scheduled-cadence-health');
 const now=Date.parse('2026-12-31T00:10:00Z');
 const iso=min=>new Date(now-min*60000).toISOString();
 const actor={login:'github-actions[bot]'};
 const full={id:2,head_branch:'main',event:'workflow_dispatch',display_title:'Kings Driver Register Onboarding Check (scheduled recovery)',actor,triggering_actor:actor,run_attempt:1,status:'completed',conclusion:'success',created_at:iso(89),updated_at:iso(88)};
 const bad=[
  {...full,id:3,display_title:'Kings Driver Register Onboarding Check',updated_at:iso(1)},
  {...full,id:4,triggering_actor:{login:'human'},updated_at:iso(0)},
  {...full,id:5,run_attempt:2,updated_at:iso(0)},
  {...full,id:6,conclusion:'failure',updated_at:iso(1)},
  {...full,id:7,updated_at:iso(-2)},
  {...full,id:8,updated_at:'garbage'},
  {...full,id:9,created_at:iso(1),updated_at:iso(2)}
 ];
 const r=assessRegistrationRecovery([...bad,full],now);
 assert.equal(r.status,'recent-full-success');
 assert.deepEqual(r.lastFullSuccess,{runId:2,source:'trusted-scheduler-recovery',completedAt:iso(88)});
 assert.equal(r.recoveryWindowAt,iso(-62));
 assert.equal(r.recoveryThresholdMinutes,150);
 assert.equal(assessRegistrationRecovery(bad,now).status,'no-verified-full-success');
 const stale={...full,id:10,created_at:iso(151),updated_at:iso(150)};
 assert.equal(assessRegistrationRecovery([stale],now).status,'recovery-window-elapsed');
 const native={...full,event:'schedule',id:11,created_at:iso(21),updated_at:iso(20)};
 assert.equal(assessRegistrationRecovery([full,native],now).lastFullSuccess.source,'native-schedule');
});

test('native cadence remains missing even when a trusted recent full recovery is proven',async()=>{
 const actor={login:'github-actions[bot]'};
 const now=Date.now();
 const s=sandbox('system-monitoring.js',{
  env:{GITHUB_TOKEN:'test-only'},fetch:async()=>new Response(JSON.stringify({workflow_runs:[{
   id:50,head_branch:'main',event:'workflow_dispatch',display_title:'Kings Driver Register Onboarding Check (scheduled recovery)',actor,triggering_actor:actor,run_attempt:1,status:'completed',conclusion:'success',created_at:new Date(now-60000).toISOString(),updated_at:new Date(now-1000).toISOString()
  }]}),{status:200})
 });
 const out=await s.run(`(()=>{const issues=[];return checkWorkflow({
  file:'driver-register-onboarding.yml',label:'Driver Registration Onboarding',maxAgeMinutes:240,severity:'warning',dailyUtcSchedule:{hour:1,minute:17,graceMinutes:30,intervalHours:2}
 },issues).then(result=>({result,issues}));})()`);
 assert.equal(out.result.ok,false);
 assert.equal(out.result.scheduleCadence.status,'missing');
 assert.equal(out.result.scheduleCadence.fullRegistration.status,'recent-full-success');
 assert.equal(out.result.scheduleCadence.fullRegistration.lastFullSuccess.runId,50);
 const warning=out.issues.find(i=>i.id==='workflow-schedule-missing:driver-register-onboarding.yml');
 assert.ok(warning);
 assert.match(warning.message,/trusted scheduler recovery.*Native timing remains unverified/);
 assert.equal(out.issues.some(i=>i.id==='workflow-overdue:driver-register-onboarding.yml'),false);
});
