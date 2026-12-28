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
  assert.match(scheduler,/dispatch_if_due driver-register-onboarding\.yml 9000 '' 1200 3600/);
});


test('original-register reconciliation uses existing protected history key and is skipped during explicit initialization',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../.github/workflows/driver-register-onboarding.yml'),'utf8');
 const step=source.slice(source.indexOf('name: Reconcile verified new Driver grants'),source.indexOf('name: Verify encrypted private membership history'));
 assert.match(step,/inputs.initialize_membership_history == true/);
 assert.match(step,/DRIVER_STATE_KEY: \$\{\{ secrets.DRIVER_STATE_KEY \}\}/);
 assert.match(step,/node driver-discord-auto-register.js/);
});

test('authorized recovery is a trusted bot-only first attempt with mutually exclusive flags and an independent fresh run check',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../.github/workflows/driver-register-onboarding.yml'),'utf8');
 const gate=source.slice(source.indexOf('name: Authorize only overdue trusted scheduler recovery'),source.indexOf('name: Validate private Kings Driver registration workflow'));
 assert.match(gate,/github.actor == 'github-actions\[bot\]' && github.triggering_actor == 'github-actions\[bot\]' && github.run_attempt == 1/);
 for(const flag of ['initialize_membership_history','compare_all_register_memberships','sync_driver_register','publish_private_hr_case_view'])
  assert.ok(gate.includes('inputs.'+flag+' == true'));
 assert.match(gate,/test "\$RECOVERY_CONFLICT" = false/);
 assert.match(gate,/node driver-registration-recovery-policy.js "\$GITHUB_RUN_ID"/);
 assert.ok(gate.indexOf('driver-registration-recovery-policy.js')<gate.indexOf('enabled=true'));
 assert.doesNotMatch(gate,/DISCORD_BOT_TOKEN|DRIVER_STATE_KEY/);
 const auto=source.match(/KINGS_AUTO_REGISTER_MODE:.*\n/g);
 assert.equal(auto.length,2);
 assert.ok(auto.every(x=>x.includes("steps.recovery_mode.outputs.enabled == 'true'")));
 assert.match(source,/KINGS_MEMBERSHIP_HISTORY_MODE:.*steps\.recovery_mode\.outputs\.enabled == 'true'\) && 'update' \|\| 'preview'/);
 assert.match(source,/group: kings-tmp-vtc-driver-date-review/);
});

test('registration recovery refuses recent full success, failed cooldown, duplicate live jobs, invalid metadata and untrusted or replayed dispatches',()=>{
 const {validateRecovery,RECOVERY_TITLE}=require('../driver-registration-recovery-policy');
 const now=Date.parse('2026-12-28T02:00:00Z');
 const time=min=>new Date(now-min*60000).toISOString();
 const actor={login:'github-actions[bot]'};
 const current={id:100,head_branch:'main',event:'workflow_dispatch',display_title:RECOVERY_TITLE,actor,triggering_actor:actor,status:'in_progress',run_attempt:1,created_at:time(1)};
 const run=(o={})=>({id:99,head_branch:'main',event:'schedule',status:'completed',conclusion:'success',updated_at:time(160),...o});
 const review=(items,c=current)=>validateRecovery({workflow_runs:[c,...items]},100,now);
 assert.equal(review([run()]),true);
 // Ordinary manual previews must not certify a full registration.
 assert.equal(review([run({event:'workflow_dispatch',updated_at:time(1),display_title:'Kings Driver Register Onboarding Check'})]),true);
 assert.throws(()=>review([run({updated_at:time(149)})]),/already-fresh/);
 assert.throws(()=>review([run({event:'workflow_dispatch',actor,triggering_actor:actor,run_attempt:1,display_title:RECOVERY_TITLE,updated_at:time(10)})]),/already-fresh/);
 assert.throws(()=>review([run({updated_at:time(59),conclusion:'failure'})]),/cooldown/);
 assert.throws(()=>review([run({status:'in_progress'})]),/competing/);
 assert.throws(()=>review([run({updated_at:time(-6)})]),/completion-time/);
 assert.throws(()=>review([run({head_branch:'feature'})]),/history/);
 assert.throws(()=>review([run()],{...current,actor:{login:'human'}}),/current-recovery/);
 assert.throws(()=>review([run()],{...current,triggering_actor:{login:'human'}}),/current-recovery/);
 assert.throws(()=>review([run()],{...current,run_attempt:2}),/current-recovery/);
 assert.throws(()=>review([run()],{...current,created_at:time(31)}),/recovery-age/);
});
