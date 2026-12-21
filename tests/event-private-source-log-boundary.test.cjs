'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
test('private original Event pipelines suppress raw logs and GitHub step summaries in all modes',()=>{
 const workflow=fs.readFileSync(path.join(__dirname,'../.github/workflows/event-leadership-reports.yml'),'utf8');
 const lines=workflow.split('\n');
 const loops=lines.map((l,i)=>({l,i})).filter(x=>x.l.includes('for script in convoy-checker.js convoy-truckersmp-sync.js convoy-finalize.js convoy-overview.js'));
 assert.equal(loops.length,6);
 for(const {i} of loops){
  assert.match(lines.slice(i-4,i).join('\n'),/unset GITHUB_STEP_SUMMARY/);
  assert.match(lines.slice(i,i+6).join('\n'),/node "\$script" >\/dev\/null 2>&1/);
  const stepStart=lines.slice(0,i).findLastIndex(line=>line.startsWith('      - name:'));
  assert.ok(stepStart>=0);
  assert.match(lines.slice(stepStart,i).join('\n'),/KINGS_API_HEALTH_DIR: \$\{\{ runner\.temp \}\}\/[a-z-]+/);
 }
 assert.doesNotMatch(workflow,/^\s*node convoy-checker\.js\s*$/m);
});

test('closed-month backup association runs only after stored backup readback in the existing read-only job',()=>{
 const workflow=fs.readFileSync(path.join(__dirname,'../.github/workflows/event-leadership-reports.yml'),'utf8');
 const job=workflow.slice(workflow.indexOf('  event_original_backup:'),workflow.indexOf('\n  report:'));
 assert.match(job,/needs: \[classify_event_route, convoy_statistics_monthly\]/);
 assert.match(job,/needs\.classify_event_route\.result == 'success'/);
 assert.match(job,/needs\.classify_event_route\.outputs\.route == 'normal'/);
 assert.match(job,/permissions:\s*contents: read\s*actions: read/);
 assert.match(job,/DISCORD_WRITE_MODE: 'false'/);
 assert.match(job,/CONVOY_FINALIZE_WRITE_MODE: 'false'/);
 assert.match(job,/cmp -s output\/event-original-backup.encrypted.json "output\/restore-\$n\/event-original-backup.encrypted.json"\s*node event-original-backup.js verify/);
 assert.match(job,/RESTORED_BACKUP: \$\{\{ steps.restore.outputs.file \}\}/);
 assert.match(job,/node convoy-monthly-cleanup.js "\$RESTORED_BACKUP"/);
 assert.doesNotMatch(job,/continue-on-error: true/);
});

test('Event report uses runner-local API health while preserving encrypted-only safe push',()=>{
 const workflow=fs.readFileSync(path.join(__dirname,'../.github/workflows/event-leadership-reports.yml'),'utf8');
 const job=workflow.slice(workflow.lastIndexOf('\n  report:'));
 const report=job.slice(job.indexOf('      - name: Create Event Leadership report'),job.indexOf('      - name: Save Event Leadership report state'));
 assert.match(report,/KINGS_API_HEALTH_DIR: \$\{\{ runner\.temp \}\}\/event-leadership-report-api-health/);
 assert.match(job,/git add data\/event-leadership-report-state\.json\s*git commit[^\n]*\n\s*bash scripts\/git-safe-push\.sh main/);
 assert.doesNotMatch(job,/git add (?:-A|--all|\.)/);
});

test('isolated resilience observations do not rewrite the tracked shared API-health fixture',()=>{
 const os=require('node:os');const {execFileSync}=require('node:child_process');
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'kings-event-health-'));
 try{
  const checkout=path.join(temp,'checkout');const local=path.join(checkout,'data','api-health');const isolated=path.join(temp,'health');
  fs.mkdirSync(local,{recursive:true});
  const modulePath=path.join(checkout,'api-resilience.js');
  fs.copyFileSync(path.join(__dirname,'../api-resilience.js'),modulePath);
  const tracked=path.join(local,'truckersmp-convoy-event-sync.json');
  const sentinel=JSON.stringify({status:'degraded',consecutiveFailures:1,lastError:'synthetic'});
  fs.writeFileSync(tracked,sentinel);
  const script="global.fetch=async()=>Response.json({response:{}});require(process.argv[1]).resilientFetchJson('https://example.invalid',{label:'truckersmp-convoy-event-sync',retries:0}).catch(()=>process.exitCode=1)";
  const env={...process.env};delete env.KINGS_API_HEALTH_DIR;delete env.KINGS_API_HEALTH_NAMESPACE;
  execFileSync(process.execPath,['-e',script,modulePath],{env});
  assert.notEqual(fs.readFileSync(tracked,'utf8'),sentinel);
  fs.writeFileSync(tracked,sentinel);
  execFileSync(process.execPath,['-e',script,modulePath],{env:{...env,KINGS_API_HEALTH_DIR:isolated}});
  assert.equal(fs.readFileSync(tracked,'utf8'),sentinel);
  assert.equal(JSON.parse(fs.readFileSync(path.join(isolated,'truckersmp-convoy-event-sync.json'),'utf8')).status,'healthy');
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
});
