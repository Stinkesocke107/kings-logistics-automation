'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {test}=require('node:test');
const {currentConvoyEvidence}=require('../production-proof-collector');

const NOW=Date.parse('2026-11-28T21:00:00.000Z');
const ID='987654321098765432';
function report(changes={}) {
  return {
    version:1,mode:'read-only-verification',
    checkedAt:new Date(NOW).toISOString(),
    entries:[{eventId:'42',state:'in-window',verified:true,
      announcementFound:true,announcementMatches:1,announcementMessageId:ID}],
    summary:{entries:1,inWindow:1,verifiedInWindow:1,
      missingInWindow:0,duplicates:0,errors:0},
    ...changes
  };
}

test('a current original event with one bot-owned stored post is an observation, not CEO release',()=>{
  assert.equal(currentConvoyEvidence(report(),NOW),true);
});
test('empty current source does not inherit a stored historical convoy proof',()=>{
  assert.equal(currentConvoyEvidence(report({entries:[],summary:{
    entries:0,inWindow:0,verifiedInWindow:0,
    missingInWindow:0,duplicates:0,errors:0
  }}),NOW),false);
});
test('duplicate announcement cannot become a current unique publication proof',()=>{
  assert.equal(currentConvoyEvidence(report({summary:{
    entries:1,inWindow:0,verifiedInWindow:0,
    missingInWindow:0,duplicates:1,errors:0
  }}),NOW),false);
});
test('no message ID or inconsistent source scope fails closed',()=>{
  assert.equal(currentConvoyEvidence(report({entries:[{
    state:'in-window',verified:true,announcementMatches:1,
    announcementFound:true,announcementMessageId:null
  }]}),NOW),false);
  assert.equal(currentConvoyEvidence(report({summary:{
    entries:1,inWindow:2,verifiedInWindow:2,
    missingInWindow:0,duplicates:0,errors:0
  }}),NOW),false);
});
test('stale and future timestamps cannot claim a current live observation',()=>{
  assert.equal(currentConvoyEvidence(report({checkedAt:new Date(NOW-60*60*1000).toISOString()}),NOW),false);
  assert.equal(currentConvoyEvidence(report({checkedAt:new Date(NOW+3*60*1000).toISOString()}),NOW),false);
});
test('a genuine missing in-window announcement is not a passing observation',()=>{
  assert.equal(currentConvoyEvidence(report({summary:{
    entries:1,inWindow:1,verifiedInWindow:0,
    missingInWindow:1,duplicates:0,errors:0
  }}),NOW),false);
});
test('manual Invitation Tracker source failure must fail GitHub Actions',()=>{
  const workflow=fs.readFileSync(path.resolve(__dirname,'../.github/workflows/event-leadership-reports.yml'),'utf8');
  const start=workflow.indexOf('  invitation_source_verify:');
  const end=workflow.indexOf('\n  capacity_source_verify:',start);
  assert.ok(start>=0&&end>start);
  const section=workflow.slice(start,end);
  assert.match(section,/continue-on-error:\s*\$\{\{\s*github\.event_name == 'push'\s*\}\}/);
  assert.doesNotMatch(section,/continue-on-error:\s*true/);
  assert.match(section,/inputs\.report == 'invitation-check'/);
});
test('cached historical convoy proof cannot be presented as a fresh current proof',()=>{
  const source=fs.readFileSync(path.resolve(__dirname,'../production-proof-collector.js'),'utf8');
  assert.match(source,/HISTORICAL-PROOF-ONLY/);
  assert.match(source,/currentLiveObservation/);
  assert.match(source,/historicalStatus:existing\.status/);
});
