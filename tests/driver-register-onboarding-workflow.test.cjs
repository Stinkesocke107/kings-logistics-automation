'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

test('two-hour Driver onboarding review uses only the private, idempotent Discord audit',()=>{
  const source=fs.readFileSync(path.join(__dirname,
    '../.github/workflows/driver-register-onboarding.yml'),'utf8');
  assert.match(source,/cron: '17 1-23\/2 \* \* \*'/);
  assert.match(source,/workflow_dispatch:/);
  assert.match(source,/KINGS_AUTO_REGISTER_MODE:.*github\.event\.schedule == '17 1-23\/2 \* \* \*'.*'live' \|\| 'preview'/);
  assert.match(source,/KINGS_AUTO_REGISTER_AUTHORIZATION:.*github\.event\.schedule == '17 1-23\/2 \* \* \*'.*'confirmed'/);
  assert.doesNotMatch(source,/cron: '17 7 \* \* \*'/);
  assert.match(source,/push:\s+branches: \[main\]/);
  assert.match(source,/\.github\/workflows\/driver-register-onboarding\.yml/);
  assert.match(source,/- 'driver-welcome-register-review\.js'/);
  assert.match(source,/contents: read/);
  assert.match(source,/group: kings-tmp-vtc-driver-date-review/);
  assert.match(source,/KINGS_TMP_VTC_REVIEW_MODE: audit-driver-only-publish/);
  assert.match(source,/DISCORD_BOT_TOKEN: \$\{\{ secrets.DISCORD_BOT_TOKEN \}\}/);
  assert.doesNotMatch(source,/DRIVER_LOYALTY_ROLE_MODE|git push|contents: write/);
  assert.doesNotMatch(source,/47 8 \* \* 0/);
  assert.doesNotMatch(source,/KINGS_TMP_VTC_REVIEW_MODE: audit-publish/);
  assert.doesNotMatch(source,/Weekly full VTC verification/);
});

test('monitoring and recovery follow the two-hour register cadence without auto role writes',()=>{
  const {WORKFLOW_REGISTRY}=require('../kings-workflow-registry');
  const entry=WORKFLOW_REGISTRY.find(w=>w.file==='driver-register-onboarding.yml');
  assert.equal(entry.maxAgeMinutes,240);
  assert.deepEqual(entry.dailyUtcSchedule,{hour:1,minute:17,graceMinutes:30,intervalHours:2});
  const scheduler=fs.readFileSync(path.join(__dirname,'../.github/workflows/central-scheduler.yml'),'utf8');
  assert.match(scheduler,/dispatch_if_due driver-register-onboarding\.yml 10800 '' 1200 3600/);
});


test('original-register reconciliation uses existing protected history key and is skipped during explicit initialization',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../.github/workflows/driver-register-onboarding.yml'),'utf8');
 const step=source.slice(source.indexOf('name: Reconcile verified new Driver grants'),source.indexOf('name: Verify encrypted private membership history'));
 assert.match(step,/inputs.initialize_membership_history == true/);
 assert.match(step,/DRIVER_STATE_KEY: \$\{\{ secrets.DRIVER_STATE_KEY \}\}/);
 assert.match(step,/node driver-discord-auto-register.js/);
});
