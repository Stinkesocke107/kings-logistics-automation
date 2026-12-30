'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {operationalReadinessFromIssues,requireOperationalReadiness}=require('../system-health-readiness');
test('historical Final Freeze warnings remain published and do not veto their own replacement',()=>{
 const issue={id:'workflow-failed:final-freeze-verification.yml',severity:'warning',message:'previous gate failed'};
 const issues=[issue];const r=operationalReadinessFromIssues(issues);
 assert.equal(r.status,'HEALTHY');assert.equal(r.warnings,0);assert.equal(r.diagnosticsCount,1);
 assert.equal(issues.length,1);assert.equal(requireOperationalReadiness({issues,operationalReadiness:r}).status,'HEALTHY');
});
test('real failing Kings production services and monitoring always veto readiness',()=>{
 for(const id of ['workflow-failed:news.yml','workflow-failed:self-healing.yml',
  'workflow-overdue:system-monitoring.yml','workflow-failed:convoy-checker.yml','workflow-failed:driver-updates.yml']){
  const r=operationalReadinessFromIssues([{id,severity:'warning'}]);
  assert.equal(r.status,'DEGRADED',id);assert.equal(r.warnings,1,id);
 }
 const x=operationalReadinessFromIssues([{id:'convoy-completeness-stale',severity:'critical'}]);
 assert.equal(x.status,'UNHEALTHY');assert.equal(x.criticalIssues,1);
});
test('unmodified reports or tampered readiness fail closed',()=>{
 const issues=[{id:'workflow-failed:news.yml',severity:'warning'}];
 assert.throws(()=>requireOperationalReadiness({issues}),/missing/);
 assert.throws(()=>requireOperationalReadiness({issues,operationalReadiness:{status:'HEALTHY'}}),/does not match/);
});

test('all post-monitor integrity/security mergers re-evaluate operational readiness from the same full issue set',()=>{
 const fs=require('node:fs');const path=require('node:path');
 for(const name of ['data-integrity.js','system-hardening.js','security-audit.js','discord-permission-audit.js']){
  const code=fs.readFileSync(path.join(__dirname,'..',name),'utf8');
  assert.match(code,/require\('\.\/system-health-readiness'\)/,name);
  assert.match(code,/health\.operationalReadiness = operationalReadinessFromIssues\(health\.issues\);/,name);
 }
});

test('stale resolved alerts remain in history without being mistaken for current outages',()=>{
 const {reconcileOperationalAlerts}=require('../system-health-readiness');
 const issues=[{id:'workflow-failed:final-freeze-verification.yml',severity:'warning'}];
 const operationalReadiness=operationalReadinessFromIssues(issues);
 const result=reconcileOperationalAlerts({issues,operationalReadiness},{
   active:{'workflow-failed:final-freeze-verification.yml':{},'workflow-overdue:news-production-verification.yml':{}},
   pending:{}
 });
 assert.equal(result.activeCurrent.length,0);
 assert.equal(result.retainedHistorical.length,2);
 assert.equal(result.currentIssueCount,0);
});
test('a real currently active workflow alert still blocks technical acceptance',()=>{
 const {reconcileOperationalAlerts}=require('../system-health-readiness');
 const issues=[{id:'workflow-failed:driver-updates.yml',severity:'critical'}];
 const operationalReadiness=operationalReadinessFromIssues(issues);
 const result=reconcileOperationalAlerts({issues,operationalReadiness},{
   active:{'workflow-failed:driver-updates.yml':{}},pending:{}
 });
 assert.deepEqual(result.activeCurrent,['workflow-failed:driver-updates.yml']);
 assert.equal(operationalReadiness.status,'UNHEALTHY');
});
test('Core and Final Freeze check live alert issues rather than raw historical counts',()=>{
 const fs=require('node:fs'),path=require('node:path');
 for(const name of ['core-e2e-verifier.js','final-freeze-verifier.js']){
  const code=fs.readFileSync(path.join(__dirname,'..',name),'utf8');
  assert.ok(code.includes('reconcileOperationalAlerts'),name);
  assert.doesNotMatch(code,/check\('No active System Alerts remain'/,name);
 }
 const workflow=fs.readFileSync(path.join(__dirname,'..','.github','workflows','system-monitoring.yml'),'utf8');
 assert.match(workflow,/workflow_run:[\s\S]*Kings News Production Verification/);
 assert.match(workflow,/Kings Final Freeze Verification/);
});

test('Final Freeze verifies read-only and leaves technical alert publishing to Kings Monitoring',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const root=path.resolve(__dirname,'..');
 const freeze=fs.readFileSync(path.join(root,'.github/workflows/final-freeze-verification.yml'),'utf8');
 const monitor=fs.readFileSync(path.join(root,'.github/workflows/system-monitoring.yml'),'utf8');
 assert.doesNotMatch(freeze,/run: node system-alerts\.js/);
 assert.match(monitor,/run: node system-alerts\.js/);
 assert.match(freeze,/run: node core-baseline-verifier\.js/);
 assert.match(freeze,/node final-freeze-verifier\.js/);
});

test('all three existing acceptance workflows collect independent evidence after a failed operational check without soft-failing it',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const root=path.resolve(__dirname,'..');
 for(const name of ['core-e2e-verification.yml','core-baseline-verification.yml','final-freeze-verification.yml']){
  const workflow=fs.readFileSync(path.join(root,'.github/workflows',name),'utf8');
  assert.match(workflow,/id: acceptance_prerequisites/);
  const steps=workflow.split('      - name: ').slice(1);
  const probes=steps.filter(s=>/^(?:Build .*health snapshot|Verify Weekly Reports|Verify Monthly Report|Verify [Pp]ublic Convoy|Perform isolated Backup|Verify complete Backup|Aggregate |Create (?:Stable Core|Point 23 technical)|Evaluate final live-proof)/.test(s));
  assert.ok(probes.length>=6,name);
  for(const probe of probes)assert.match(probe,/if: \$\{\{ !cancelled\(\) && steps\.acceptance_prerequisites\.outcome == 'success' \}\}/,probe.split('\n')[0]);
  for(const aggregate of probes.filter(s=>/^(?:Aggregate |Create (?:Stable Core|Point 23 technical)|Evaluate final live-proof)/.test(s))){
   const envLine=aggregate.split('\n').find(l=>l.includes('KINGS_ACCEPTANCE_UPSTREAM_OK:'));
   assert.ok(envLine);
   assert.match(envLine,/steps\.acceptance_prerequisites\.outcome == 'success'/);
   assert.doesNotMatch(envLine,/success\(\)/,'status functions are only valid in step if conditions');
   const earlier=steps.slice(0,steps.indexOf(aggregate));
   const required=earlier.map(s=>s.match(/^        id: (acceptance_\w+)$/m)?.[1]).filter(Boolean);
   for(const id of required)assert.ok(envLine.includes("steps."+id+".outcome == 'success'"),id);
   assert.equal((envLine.match(/\.outcome == 'success'/g)||[]).length,required.length);
  }
  assert.doesNotMatch(workflow,/continue-on-error:\s*true/);
  assert.match(workflow,/KINGS_API_HEALTH_DIR: 'tmp\/core-acceptance-api-health'/);
 }
 const freeze=fs.readFileSync(path.join(root,'.github/workflows/final-freeze-verification.yml'),'utf8');
 for(const name of ['Create immutable final baseline reference','Persist final freeze state']){
  const step=freeze.split('      - name: '+name+'\n')[1].split('      - name: ')[0];
  assert.match(step,/if: \$\{\{ success\(\) && steps\.final_gate\.outcome == 'success' && steps\.final_gate\.outputs\.final_ready == 'true' \}\}/);
 }
});

const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync,spawnSync}=require('node:child_process');
function acceptanceFixture(t){
 const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'kings-acceptance-diag-'));
 t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}));
 const root=path.resolve(__dirname,'..');
 for(const f of ['core-e2e-verifier.js','core-baseline-verifier.js','final-freeze-verifier.js','system-health-readiness.js'])fs.copyFileSync(path.join(root,f),path.join(cwd,f));
 const write=(f,value)=>{
  const dest=path.join(cwd,f);fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.writeFileSync(dest,typeof value==='string'?value:JSON.stringify(value)+'\n');
 };
 const read=f=>JSON.parse(fs.readFileSync(path.join(cwd,f),'utf8'));
 const git=(...args)=>execFileSync('git',args,{cwd,stdio:['ignore','pipe','pipe']});
 write('.gitignore','output/\nbackup-staging/\n');
 git('init','--initial-branch=main');git('config','user.name','Acceptance fixture');git('config','user.email','fixture@example.test');
 const commit=()=>{git('add','.');git('commit','-m','synthetic offline test fixture');};
 const run=(file,upstream)=>spawnSync(process.execPath,[path.join(cwd,file)],{cwd,encoding:'utf8',
   env:{...process.env,GITHUB_REF_NAME:'main',KINGS_ACCEPTANCE_UPSTREAM_OK:upstream}});
 return {cwd,write,read,git,commit,run};
}

test('Core E2E and Stable Baseline emit rejected aggregates even when state and generated evidence are absent',t=>{
 const f=acceptanceFixture(t);f.commit();
 const e=f.run('core-e2e-verifier.js','false');
 assert.equal(e.status,1,e.stdout+e.stderr);
 const e2e=f.read('output/core-e2e-verification.json');
 assert.equal(e2e.healthy,false);
 assert.ok(e2e.checks.some(c=>c.name.includes('All preceding required')&&!c.ok));
 assert.ok(e2e.checks.some(c=>c.name.includes('Required state exists and parses')&&!c.ok));
 assert.ok(e2e.checks.some(c=>c.name.includes('Backup layers are healthy')&&!c.ok));
 const b=f.run('core-baseline-verifier.js','false');
 assert.equal(b.status,1,b.stdout+b.stderr);
 const baseline=f.read('output/core-baseline-verification.json');
 assert.equal(baseline.healthy,false);
 assert.equal(baseline.baseline.status,'BASELINE-REJECTED');
 assert.ok(baseline.checks.some(c=>c.name.includes('All preceding required')&&!c.ok));
});

function finalFixture(t){
 const f=acceptanceFixture(t),w=f.write;
 const issues=[];
 w('data/system-health.json',{issues,operationalReadiness:operationalReadinessFromIssues(issues),summary:{apiServicesHealthy:20,apiServicesChecked:20}});
 w('output/api-resilience-final-report.json',{healthy:true,issues:[],productionApiHealth:{degraded:0,down:0,invalid:0,openCircuits:0}});
 w('output/git-state-hardening-final-report.json',{healthy:true,issues:[],workflowAudit:{stateWritingWorkflows:3,protectedStateWritingWorkflows:3}});
 w('output/self-healing-stress-verification.json',{healthy:true,status:'VERIFIED-SELF-HEALING-STRESS',summary:{failed:0}});
 w('output/core-e2e-verification.json',{healthy:true,summary:{failed:0}});
 w('output/core-baseline-verification.json',{healthy:true,baseline:{status:'VERIFIED-STABLE-BASELINE',id:'fixture',version:'1',protectedCoreFingerprintSha256:'test',protectedCoreFiles:50}});
 w('backup-staging/backup-health.json',{healthy:true});w('backup-staging/backup-final-health.json',{healthy:true});
 w('backup-staging/backup-restore-verification.json',{healthy:true,summary:{manifestFiles:3,restoredFiles:3,checksumsVerified:3}});
 w('data/self-healing-state.json',{mode:'technical-safe-self-healing',repairs:{'live-tracker':{},'driver-updates':{},'core-backup':{}}});
 w('data/system-alerts-state.json',{active:{},pending:{}});
 // Only synthetic offline fixtures. These IDs are NEVER sent or persisted to production.
 const proof={version:1,verifiedAt:'2026-10-01T00:00:00Z',discordMessageId:'1',discordChannelId:'2',discordBotId:'3'};
 w('data/public-convoy-live-proof.json',{...proof,status:'VERIFIED-LIVE-PUBLIC-CONVOY-35810',eventId:35810});
 w('data/news-live-proof.json',{...proof,status:'VERIFIED-LIVE-NEWS',articleId:70784,duplicateMatches:1,discordWebhookId:'4'});
 w('data/hr-weekly-live-proof.json',{...proof,status:'VERIFIED-LIVE-HR-WEEKLY',targetWeek:{key:'fixture'},statePublished:true});
 w('data/monthly-live-proof.json',{...proof,status:'VERIFIED-LIVE-MONTHLY-2026-09',targetMonth:{key:'2026-09'},officialReportMatches:1});
 w('data/final-freeze-state.json',{status:'prior-state',marker:'do-not-overwrite'});
 for(const file of ['README.md','docs/final-core-documentation.md','docs/core-baseline-2026-10-01.md','docs/self-healing-2026-10-01.md','docs/self-healing-stress-2026-10-01.md'])w(file,'fixture');
 f.commit();return f;
}
test('Final Freeze records every blocker and never overwrites final state when any earlier required workflow step failed',t=>{
 const f=finalFixture(t);
 const before=fs.readFileSync(path.join(f.cwd,'data/final-freeze-state.json'),'utf8');
 const r=f.run('final-freeze-verifier.js','false');
 assert.equal(r.status,1,r.stdout+r.stderr);
 const report=f.read('output/final-freeze-verification.json');
 assert.equal(report.status,'FINAL-FREEZE-BLOCKED');
 assert.equal(report.finalReady,false);
 assert.equal(report.liveProofs.ready,true);
 assert.deepEqual(report.technical.issues,['All preceding required workflow steps succeeded']);
 assert.equal(fs.readFileSync(path.join(f.cwd,'data/final-freeze-state.json'),'utf8'),before);
});
test('Final Freeze still records missing data and malformed readiness as blockers, without mistaking missing proofs for success',t=>{
 const f=finalFixture(t),before=fs.readFileSync(path.join(f.cwd,'data/final-freeze-state.json'),'utf8');
 fs.rmSync(path.join(f.cwd,'output/core-e2e-verification.json'));
 f.write('data/system-health.json',{issues:[],operationalReadiness:{status:'HEALTHY'}});
 f.write('data/monthly-live-proof.json','{bad json');
 f.git('add','data');f.git('commit','-m','offline invalid inputs');
 const r=f.run('final-freeze-verifier.js','true');
 assert.equal(r.status,1,r.stdout+r.stderr);
 const report=f.read('output/final-freeze-verification.json');
 assert.equal(report.finalReady,false);
 assert.equal(report.liveProofs.ready,false);
 assert.ok(report.technical.issues.some(x=>x.includes('Required report exists and parses: output/core-e2e-verification.json')));
 assert.ok(report.technical.issues.includes('Operational readiness matches the complete published findings'));
 assert.equal(fs.readFileSync(path.join(f.cwd,'data/final-freeze-state.json'),'utf8'),before);
});
test('all-green synthetic Final Freeze can pass only with explicit successful upstream workflow evidence',t=>{
 const f=finalFixture(t);
 const r=f.run('final-freeze-verifier.js','true');
 assert.equal(r.status,0,r.stdout+r.stderr);
 const report=f.read('output/final-freeze-verification.json');
 assert.equal(report.finalReady,true);
 assert.equal(report.technical.failed,0);
 assert.equal(f.read('data/final-freeze-state.json').status,'FINAL-FREEZE-VERIFIED');
});
