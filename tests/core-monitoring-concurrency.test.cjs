'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const workflow=fs.readFileSync(path.join(__dirname,'..','.github','workflows','system-monitoring.yml'),'utf8');
test('Monitoring cannot cancel an active alert and persistence pass when a new trigger arrives',()=>{
  assert.match(workflow,/group: kings-system-monitoring[\s\S]*?cancel-in-progress: false/);
  assert.doesNotMatch(workflow,/cancel-in-progress: true/);
});
test('Queued monitoring passes read latest main and refresh after recovery before generating health',()=>{
  assert.match(workflow,/actions\/checkout@[^\n]+\n\s+with:\n\s+# [^\n]+\n\s+ref: main\n\s+fetch-depth: 0/);
  assert.ok(workflow.indexOf('git merge --ff-only origin/main')<workflow.indexOf('node system-monitoring.js'));
  assert.ok(workflow.indexOf('run: node system-alerts.js')<workflow.indexOf('name: Save Monitoring State'));
});
