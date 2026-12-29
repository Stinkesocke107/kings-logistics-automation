'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  SAFE_WORKFLOWS,
  ageMinutes,
  needsRecovery,
  isRecentActiveRun,
  parsePositiveInt, recoveryPlan, recoveryEvidence, recoverWorkflow, waitForFreshSuccess
} = require('../workflow-recovery.js');

test('recovery allowlist contains only scheduler and safe technical workflows', () => {
  assert.deepEqual(
    SAFE_WORKFLOWS.map((item) => item.file),
    ['central-scheduler.yml', 'driver-updates.yml', 'live-tracker.yml']
  );
  assert.deepEqual(
    SAFE_WORKFLOWS.find((item) => item.file === 'central-scheduler.yml').inputs,
    { force_all: 'false' }
  );
  assert.equal(SAFE_WORKFLOWS.find(item=>item.file==='live-tracker.yml').recoverAfterMinutes,5);
  assert.equal(SAFE_WORKFLOWS.some((item) => item.file.includes('convoy')), false);
  assert.equal(SAFE_WORKFLOWS.some((item) => /staff|hr|management|probation/i.test(item.file)), false);
});

test('ageMinutes returns elapsed minutes and Infinity for invalid timestamps', () => {
  const now = Date.parse('2026-09-30T13:00:00Z');
  assert.equal(ageMinutes('2026-09-30T12:40:00Z', now), 20);
  assert.equal(ageMinutes('not-a-date', now), Number.POSITIVE_INFINITY);
});

test('needsRecovery activates only after the configured stale window', () => {
  const now = Date.parse('2026-09-30T13:00:00Z');
  assert.equal(needsRecovery('2026-09-30T12:45:00Z', 20, now), false);
  assert.equal(needsRecovery('2026-09-30T12:39:59Z', 20, now), true);
  assert.equal(needsRecovery(null, 20, now), true);
});

test('recent active runs suppress duplicate dispatches', () => {
  const now = Date.parse('2026-09-30T13:00:00Z');
  assert.equal(isRecentActiveRun({ status: 'in_progress', created_at: '2026-09-30T12:50:00Z' }, now), true);
  assert.equal(isRecentActiveRun({ status: 'queued', created_at: '2026-09-30T12:40:00Z' }, now), false);
  assert.equal(isRecentActiveRun({ status: 'completed', created_at: '2026-09-30T12:59:00Z' }, now), false);
});

test('positive integer parser rejects zero, negative, and invalid values', () => {
  assert.equal(parsePositiveInt('5000', 1000), 5000);
  assert.equal(parsePositiveInt('0', 1000), 1000);
  assert.equal(parsePositiveInt('-4', 1000), 1000);
  assert.equal(parsePositiveInt('nope', 1000), 1000);
});

const now=Date.parse('2026-12-02T09:00:00Z');
const at=minutes=>new Date(now-minutes*60000).toISOString();
const cfg=SAFE_WORKFLOWS[1];
const active=(overrides={})=>({id:42,head_branch:'main',event:'schedule',status:'in_progress',created_at:at(5),...overrides});
const finished=(overrides={})=>({id:43,head_branch:'main',event:'schedule',status:'completed',conclusion:'success',created_at:at(2),updated_at:at(1),...overrides});
test('recovery never dispatches when any old or uncertain active job still exists',()=>{
  for(const run of [active({created_at:at(90)}),active({created_at:'invalid'}),active({created_at:at(-10)}),active({head_branch:'feature'})])
    assert.equal(recoveryPlan([run],cfg,now).status,'blocked-active-run');
  assert.equal(recoveryPlan([active(),active({id:44})],cfg,now).status,'blocked-active-run');
  assert.equal(recoveryPlan([active()],cfg,now).runId,42);
});
test('recovery does not borrow CI or feature branch freshness and enforces failure cooldown',()=>{
  assert.equal(recoveryPlan([finished({event:'push'})],cfg,now).action,'wait-scheduler');
  assert.equal(recoveryPlan([finished({head_branch:'feature'})],cfg,now).action,'wait-scheduler');
  assert.equal(recoveryPlan([finished()],cfg,now).status,'fresh');
  assert.equal(recoveryPlan([finished({conclusion:'failure'})],cfg,now).status,'cooldown');
  assert.equal(recoveryPlan([finished({updated_at:at(-10)})],cfg,now).status,'blocked-run-metadata');
  assert.throws(()=>recoveryPlan(null,cfg,now));
});
test('only exact active run can establish recovery; unrelated success never counts',()=>{
  const criteria={runId:42,notBeforeMs:now-120000};
  assert.equal(recoveryEvidence([finished()],criteria,now).status,'pending');
  assert.equal(recoveryEvidence([finished({id:42})],criteria,now).status,'recovered');
  assert.equal(recoveryEvidence([finished({id:42,conclusion:'failure'})],criteria,now).status,'failed');
});
test('new dispatch evidence excludes pre-existing, scheduled, CI and ambiguous candidates',()=>{
  const criteria={notBeforeMs:now-120000,existingIds:['43']};
  const d=finished({event:'workflow_dispatch',id:44});
  assert.equal(recoveryEvidence([finished(),finished({event:'workflow_dispatch'}),finished({event:'push',id:44})],criteria,now).status,'pending');
  assert.equal(recoveryEvidence([d],criteria,now).status,'observed-dispatch-success');
  assert.equal(recoveryEvidence([d,{...d,id:45}],criteria,now).status,'ambiguous-recovery');
  assert.equal(recoveryEvidence([{...d,updated_at:at(-20)}],criteria,now).status,'invalid-completion');
});

test('only the monitoring-owned scheduler wake can plan a POST',()=>{
  for(const producer of SAFE_WORKFLOWS.slice(1)){
    assert.equal(recoveryPlan([],producer,now,true).action,'wait-scheduler');
  }
  assert.equal(recoveryPlan([],SAFE_WORKFLOWS[0],now,false).action,'wait-scheduler');
  assert.equal(recoveryPlan([],SAFE_WORKFLOWS[0],now,true).action,'dispatched');
});
test('observer recognizes only new managed main runs and rejects manual test, old ID, push and ambiguous runs',()=>{
  const criteria={notBeforeMs:now-120000,existingIds:['43'],observeManaged:true,requireBotDispatch:true};
  const d=finished({event:'workflow_dispatch',id:44,actor:{login:'github-actions[bot]'},triggering_actor:{login:'github-actions[bot]'},run_attempt:1});
  assert.equal(recoveryEvidence([d],criteria,now).status,'observed-producer-success');
  assert.equal(recoveryEvidence([finished({id:45})],criteria,now).status,'observed-producer-success');
  assert.equal(recoveryEvidence([finished(),finished({id:45,event:'push'}),finished({id:46,event:'workflow_dispatch'})],criteria,now).status,'pending');
  assert.equal(recoveryEvidence([d,finished({id:45})],criteria,now).status,'ambiguous-recovery');
  assert.equal(recoveryEvidence([{...d,head_branch:'feature'}],criteria,now).status,'pending');
});
// Every observer owns an independent virtual clock. A mocked API response
// describes when that run genuinely appears, never when the test began.
function virtualTiming(start=Date.parse('2026-12-29T20:00:00Z')){
  let elapsed=0,wall=start;
  const sleeps=[];
  return {wallNow:()=>wall,elapsedNow:()=>elapsed,
    sleep:async ms=>{sleeps.push(ms);elapsed+=ms;wall+=ms;},
    advance:ms=>{elapsed+=ms;wall+=ms;},
    shiftWall:ms=>{wall+=ms;},sleeps};
}
test('parallel verifier calls observe without dispatch; monitor may only POST scheduler once',async()=>{
  const old=global.fetch;
  const posts=[],calls=new Map(),clocks=new Map(SAFE_WORKFLOWS.map(c=>[c.file,virtualTiming()]));
  global.fetch=async (url,options)=>{
    const file=String(url).match(/workflows\/([^/]+)\//)[1];
    if(options.method==='POST'){
      posts.push(file);
      assert.equal(file,'central-scheduler.yml');
      assert.deepEqual(JSON.parse(options.body),{ref:'main',inputs:{force_all:'false'}});
      return new Response(null,{status:204});
    }
    const count=(calls.get(file)||0)+1;calls.set(file,count);
    const clock=clocks.get(file);
    // Simulate a runner delay crossing a UTC second during initial API
    // observation. The later producer is genuinely created after baseline.
    if(count===1)clock.advance(1500);
    const stamp=new Date(clock.wallNow()).toISOString();
    const list=file==='central-scheduler.yml'?[]:count>2?[{id:91,head_branch:'main',event:'schedule',status:'completed',conclusion:'success',created_at:stamp,updated_at:stamp}]:[];
    return new Response(JSON.stringify({workflow_runs:list}),{status:200});
  };
  try{
    // One baseline, one pending poll, then actual new completion. The tiny
    // virtual budget is intentionally independent of real CPU scheduling.
    const [driver,tracker]=await Promise.all(SAFE_WORKFLOWS.slice(1).map(config=>recoverWorkflow('test/kings','test-token',config,50,5,true,clocks.get(config.file))));
    for(const result of [driver,tracker]){
      assert.equal(result.action,'wait-scheduler');
      assert.equal(result.status,'observed-producer-success');
      assert.equal(result.runId,91);
      assert.equal(calls.get(result.file),3);
      assert.deepEqual(clocks.get(result.file).sleeps,[5]);
    }
    assert.deepEqual(posts,[]);
    const passive=await recoverWorkflow('test/kings','test-token',SAFE_WORKFLOWS[0],30,5,false,clocks.get('central-scheduler.yml'));
    assert.equal(passive.action,'wait-scheduler');assert.equal(passive.status,'pending-timeout');assert.deepEqual(posts,[]);
    const active=await recoverWorkflow('test/kings','test-token',SAFE_WORKFLOWS[0],30,5,true,clocks.get('central-scheduler.yml'));
    assert.equal(active.action,'dispatched');assert.equal(active.status,'pending-timeout');assert.deepEqual(posts,['central-scheduler.yml']);
  }finally{global.fetch=old;}
});
test('recovery deadline uses monotonic elapsed time, not wall-clock jumps or real timer scheduling',async()=>{
  const old=global.fetch;
  const timing=virtualTiming();
  const calls=[];
  global.fetch=async (url,options)=>{
    calls.push(options.method);
    // Even a backwards wall-clock adjustment must not extend polling.
    timing.shiftWall(-60000);
    return new Response(JSON.stringify({workflow_runs:[]}),{status:200});
  };
  try{
    const result=await waitForFreshSuccess('test/kings','test-token','driver-updates.yml',
      {notBeforeMs:timing.wallNow(),observeManaged:true,requireBotDispatch:true},12,5,timing);
    assert.deepEqual(result,{status:'pending-timeout',run:null});
    assert.equal(timing.elapsedNow(),12);
    assert.deepEqual(timing.sleeps,[5,5,2]);
    assert.deepEqual(calls,['GET','GET','GET']);
  }finally{global.fetch=old;}
});
