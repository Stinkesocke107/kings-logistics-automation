'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  SAFE_WORKFLOWS,
  ageMinutes,
  needsRecovery,
  isRecentActiveRun,
  parsePositiveInt, recoveryPlan, recoveryEvidence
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
  assert.equal(recoveryPlan([finished({event:'push'})],cfg,now).action,'dispatched');
  assert.equal(recoveryPlan([finished({head_branch:'feature'})],cfg,now).action,'dispatched');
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
