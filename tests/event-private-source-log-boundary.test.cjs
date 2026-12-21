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
 }
 assert.doesNotMatch(workflow,/^\s*node convoy-checker\.js\s*$/m);
});

test('closed-month backup association runs only after stored backup readback in the existing read-only job',()=>{
 const workflow=fs.readFileSync(path.join(__dirname,'../.github/workflows/event-leadership-reports.yml'),'utf8');
 const job=workflow.slice(workflow.indexOf('  event_original_backup:'),workflow.indexOf('\n  report:'));
 assert.match(job,/needs: convoy_statistics_monthly/);
 assert.match(job,/permissions:\s*contents: read\s*actions: read/);
 assert.match(job,/DISCORD_WRITE_MODE: 'false'/);
 assert.match(job,/CONVOY_FINALIZE_WRITE_MODE: 'false'/);
 assert.match(job,/cmp -s output\/event-original-backup.encrypted.json "output\/restore-\$n\/event-original-backup.encrypted.json"\s*node event-original-backup.js verify/);
 assert.match(job,/RESTORED_BACKUP: \$\{\{ steps.restore.outputs.file \}\}/);
 assert.match(job,/node convoy-monthly-cleanup.js "\$RESTORED_BACKUP"/);
 assert.doesNotMatch(job,/continue-on-error: true/);
});
