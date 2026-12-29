'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {WORKFLOW_REGISTRY,SCHEDULED_WORKFLOWS,ON_DEMAND_WORKFLOWS,assertRegistry} = require('../kings-workflow-registry.js');
const {sandbox} = require('./sandbox.cjs');
const root=path.resolve(__dirname,'..');
const dir=path.join(root,'.github','workflows');

test('all Kings workflows have explicit ownership, cadence mode, and health policy', () => {
  assert.doesNotThrow(assertRegistry);
  const files=fs.readdirSync(dir).filter(n=>/\.ya?ml$/i.test(n)).sort();
  const registered=WORKFLOW_REGISTRY.map(w=>w.file).sort();
  assert.deepEqual(registered,files,'Every workflow file must be registered: no invisible systems');
  assert.equal(WORKFLOW_REGISTRY.length,46);
  assert.equal(SCHEDULED_WORKFLOWS.length,25);
  assert.equal(ON_DEMAND_WORKFLOWS.length,21);
  for(const item of WORKFLOW_REGISTRY){
    const yaml=fs.readFileSync(path.join(dir,item.file),'utf8');
    const actuallyScheduled=/^  schedule:/m.test(yaml);
    assert.equal(item.mode==='scheduled',actuallyScheduled,item.file+' schedule classification disagrees with production');
    if(item.mode==='manual'){
      assert.match(yaml,/^  workflow_dispatch:/m,item.file+' should be operator-started');
    }
    if(item.mode==='scheduled'){
      assert.ok(item.maxAgeMinutes>0,item.file);
      assert.ok(['warning','critical'].includes(item.severity),item.file);
    }
  }
});

test('health monitoring checks every scheduled workflow, counts manual tools and detects unregistered files',()=>{
  const source=fs.readFileSync(path.join(root,'system-monitoring.js'),'utf8');
  assert.match(source,/const WORKFLOWS = SCHEDULED_WORKFLOWS;/);
  assert.match(source,/function checkWorkflowRegistryCoverage\(issues\)/);
  assert.match(source,/workflowRegistryComplete: workflowRegistry\.complete/);
  assert.match(source,/workflowsRegistered: workflowRegistry\.registered/);
  assert.match(source,/workflowsScheduled: workflowRegistry\.scheduled/);
  assert.match(source,/workflowsOnDemand: workflowRegistry\.onDemand/);
  assert.doesNotMatch(source,/const WORKFLOWS = \[/);
});

test('Discord Kings System Monitor aggregates every area without stale leadership workflow references', () => {
  const workflows=SCHEDULED_WORKFLOWS.map(item=>({file:item.file,area:item.area,ok:true,label:item.label}));
  const health={
    checkedAt:'2026-10-20T11:00:00Z',status:'HEALTHY',
    summary:{workflowsHealthy:workflows.length,workflowsChecked:workflows.length,
      deepIntegrityHealthy:8,deepIntegrityChecks:8,securityHealthy:6,securityChecks:6,
      discordPermissionHealthy:4,discordPermissionChecks:4},
    workflowRegistry:{registered:WORKFLOW_REGISTRY.length,scheduled:SCHEDULED_WORKFLOWS.length,
      onDemand:ON_DEMAND_WORKFLOWS.length},
    workflows,data:{freshness:[{file:'data/statistics.json',ok:true}]},issues:[]
  };
  const s=sandbox('system-monitor-discord.js',{files:{'data/system-health.json':JSON.stringify(health)},
    env:{DISCORD_BOT_TOKEN:'test-only'}});
  const msg=s.run('buildMessage('+JSON.stringify(health)+')');
  assert.match(msg,/46 total workflows \(21 on-demand\)/);
  for(const phrase of ['Drivers, Probation & Awards','Convoy Center & Events','HR & Staff Systems',
    'Live Tracker & Statistics','Leadership & Periodic Reports','Backup & Restore Health','News & Changelog']){
    assert.ok(msg.includes(phrase),phrase);
  }
  assert.ok(msg.includes('25/25 scheduled healthy'),msg);
  assert.ok(!msg.includes('Unknown'),msg);
  assert.ok(msg.length<1950,'Discord output exceeds the safe message limit');
  assert.match(msg,/Read-only monitoring/);
  for(const group of new Set(SCHEDULED_WORKFLOWS.map(x=>x.area))){
    const output=s.run('workflowGroupLine('+JSON.stringify(health)+','+JSON.stringify(group)+','+JSON.stringify(group)+')');
    assert.match(output,/healthy$/,group);
  }
});


test('published workflow inventory stays synchronized with the source registry', () => {
  const doc=fs.readFileSync(path.join(root,'docs','KINGS-ALL-SYSTEMS-INVENTORY.md'),'utf8');
  const count=WORKFLOW_REGISTRY.length;
  assert.ok(doc.includes('('+count+' aktive Workflows)'), 'Public inventory heading must show current count');
  assert.ok(doc.includes('**'+count+' erfasst**'), 'Public inventory summary must show current count');
  assert.ok(doc.includes('**'+SCHEDULED_WORKFLOWS.length+' automatisch eingeplant**'), 'Scheduled count in documentation must match registry');
  assert.ok(doc.includes('**'+ON_DEMAND_WORKFLOWS.length+' ohne eigenen Dauer-Zeitplan**'), 'On-demand count in documentation must match registry');

  // Only Markdown rows with real workflow filenames count. Historic numbers
  // in narrative text must never accidentally satisfy the live inventory.
  const rows=[...doc.matchAll(/^\| `([\w-]+\.yml)` \| ([^|]+)\| ([^|]+)\|/gm)]
    .map(([,file,operation,freshness])=>({file,operation:operation.trim(),freshness:freshness.trim()}));
  assert.deepEqual(rows.map(row=>row.file).sort(),
    WORKFLOW_REGISTRY.map(workflow=>workflow.file).sort(),
    'Each actual workflow must appear exactly once in the published inventory');

  const operationByFile=new Map(rows.map(({file,operation})=>[file,operation]));
  for (const workflow of WORKFLOW_REGISTRY) {
    const operation=operationByFile.get(workflow.file);
    if (workflow.mode==='scheduled') {
      assert.equal(operation,'Automatisch',workflow.file);
      const freshness=rows.find(row=>row.file===workflow.file).freshness;
      const minutes=freshness.match(/\b(\d+) Min\./);
      assert.ok(minutes,workflow.file+' must document its monitoring freshness limit');
      assert.equal(Number(minutes[1]),workflow.maxAgeMinutes,workflow.file+' freshness differs from live registry');
    }
    else if (workflow.mode==='manual') assert.equal(operation,'Nur manuell',workflow.file);
    else assert.match(operation,/^Bei Codeänderungen/,workflow.file);
  }
});


test('README cites the live registry without presenting historical test counts as current', () => {
  const readme=fs.readFileSync(path.join(root,'README.md'),'utf8');
  assert.ok(readme.includes(WORKFLOW_REGISTRY.length+' registered workflows'));
  assert.ok(readme.includes(SCHEDULED_WORKFLOWS.length+' scheduled'));
  assert.ok(readme.includes(ON_DEMAND_WORKFLOWS.length+' on-demand'));
  assert.doesNotMatch(readme,/suite passes \*\*107\/107 tests\*\*/);
});


test('retired HR command workflow is manual offline verification, not a second production producer',()=>{
  const yaml=fs.readFileSync(path.join(dir,'hr-leadership.yml'),'utf8');
  const scheduler=fs.readFileSync(path.join(dir,'central-scheduler.yml'),'utf8');
  const notice=fs.readFileSync(path.join(dir,'probation.yml'),'utf8');
  const dashboard=fs.readFileSync(path.join(dir,'leadership-dashboard.yml'),'utf8');
  assert.match(yaml,/workflow_dispatch:/);
  assert.doesNotMatch(yaml,/^  schedule:|^  push:|secrets\.|contents: write|git add|git-safe-push|run: node hr-probation\.js/m);
  assert.match(yaml,/node --test tests\/hr-probation-human-authority\.test\.cjs/);
  assert.doesNotMatch(scheduler,/hr-leadership\.yml|Kings HR Leadership Overview|Kings HR Legacy Review Verification/);
  assert.match(notice,/run: node probation\.js/);
  assert.match(dashboard,/run: node leadership-dashboard\.js/);
  assert.equal(WORKFLOW_REGISTRY.find(w=>w.file==='hr-leadership.yml').mode,'manual');
});

test('four retired HR and Driver report workflows cannot publish legacy reports but retain diagnostics and history',()=>{
  const read=name=>fs.readFileSync(path.join(dir,name+'.yml'),'utf8');
  for(const name of ['driver-leadership-reports','driver-weekly-summary','hr-leadership-reports','hr-weekly-summary']){
    const yaml=read(name);
    assert.doesNotMatch(yaml,/^  schedule:/m);
    assert.match(yaml,/^  workflow_dispatch:/m);
    assert.match(yaml,/LEADERSHIP_CONSOLIDATED_ONLY: 'true'/);
    assert.doesNotMatch(read('central-scheduler'),new RegExp('dispatch_if_due '+name+'\\.yml'));
    assert.match(yaml,/contents: read/);
    assert.doesNotMatch(yaml,/contents: write|git add|git-safe-push|daily-publish|monthly-publish|^\s*- publish\s*$|run: node (?:driver-leadership-reports|driver-weekly-summary|hr-leadership-reports|hr-weekly-summary-runner|hr-weekly-summary)\.js/m);
    assert.match(yaml,/node --test .*tests\/report-publication-journal-guard\.test\.cjs/);
    if(name!=='driver-leadership-reports') {
      assert.doesNotMatch(yaml,/secrets\.|LEADERSHIP_CONSOLIDATED_ONLY:\s*'false'/);
    }
  }
  assert.match(read('driver-leadership-reports'),/welcome-review-preview[\s\S]*welcome-review-publish/);
  assert.match(read('driver-leadership-reports'),/default: "archive-verify"/);
  assert.match(read('driver-leadership-reports'),/Read-only Welcome Review privacy preflight\n\s+if: github.event_name == 'push'/);
  assert.match(read('leadership-dashboard'),/^  schedule:/m);
  assert.match(read('leadership-dashboard-verification'),/^  workflow_run:/m);
  assert.match(read('weekly-reports-verification'),/^  schedule:/m);
});

test('retired TruckersMP Staff writer and report schedule cannot run as production paths',()=>{
 const staff=fs.readFileSync(path.join(dir,'staff-management.yml'),'utf8');
 const archive=fs.readFileSync(path.join(dir,'staff-leadership-reports.yml'),'utf8');
 assert.doesNotMatch(staff,/run: node staff-management\.js|data\/staff-management(?:-summary)?\.json|data\/api-health/);
 assert.match(staff,/run: node staff-discord-updates\.js/);
 assert.match(staff,/run: node staff-trial-review\.js/);
 assert.match(staff,/Require actual Discord Staff observation success/);
 assert.doesNotMatch(archive,/^  schedule:|^  push:|secrets\.|contents: write|git add|git-safe-push|run: node staff-leadership-reports\.js/m);
 assert.match(archive,/workflow_dispatch:/);
 assert.equal(WORKFLOW_REGISTRY.find(w=>w.file==='staff-leadership-reports.yml').mode,'manual');
});

test('retired Management reports are offline archives, not duplicate scheduled publishers',()=>{
 const read=name=>fs.readFileSync(path.join(dir,name+'.yml'),'utf8');
 for(const [name,mode] of [['management-weekly-overview','manual'],['management-monthly-report','on-change']]){
   const yaml=read(name);
   assert.match(yaml,/^  workflow_dispatch:/m);
   assert.doesNotMatch(yaml,/^  schedule:|secrets\.|contents: write|git add|git-safe-push|^\s*- publish\s*$|run: node (?:management-weekly-overview-v3|management-monthly-report)\.js/m);
   assert.match(yaml,/contents: read/);
   assert.match(yaml,/LEADERSHIP_CONSOLIDATED_ONLY: 'true'/);
   assert.match(yaml,/node --test .*tests\/report-publication-journal-guard\.test\.cjs/);
   assert.equal(WORKFLOW_REGISTRY.find(w=>w.file===name+'.yml').mode,mode);
   assert.doesNotMatch(read('central-scheduler'),new RegExp('dispatch_if_due '+name+'\\.yml'));
 }
 for(const name of ['leadership-dashboard','weekly-reports-verification','monthly-report','monthly-report-verification']){
   assert.match(read(name),/^  schedule:/m,name+' must remain scheduled');
 }
});
