'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
test('private original Event pipelines suppress raw logs and GitHub step summaries in all modes',()=>{
 const workflow=fs.readFileSync(path.join(__dirname,'../.github/workflows/event-leadership-reports.yml'),'utf8');
 const lines=workflow.split('\n');
 const loops=lines.map((l,i)=>({l,i})).filter(x=>x.l.includes('for script in convoy-checker.js convoy-truckersmp-sync.js convoy-finalize.js convoy-overview.js'));
 assert.equal(loops.length,5);
 for(const {i} of loops){
  assert.match(lines.slice(i-4,i).join('\n'),/unset GITHUB_STEP_SUMMARY/);
  assert.match(lines.slice(i,i+6).join('\n'),/node "\$script" >\/dev\/null 2>&1/);
 }
 assert.doesNotMatch(workflow,/^\s*node convoy-checker\.js\s*$/m);
});
