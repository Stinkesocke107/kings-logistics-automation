'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {buildPanel,renderPanel}=require('../kings-support-center-preview');
const {routes}=require('../kings-non-event-contracts');
test('all eight non-Event routes have deployable human copy and bounded fields',()=>{
 const p=buildPanel();
 assert.deepEqual(p.items.map(i=>i.id),Object.keys(routes));
 assert.equal(p.eventRoutesIncluded,false);assert.equal(p.discordWrites,0);
 assert.equal(p.liveVerified,false);
 for(const i of p.items){
  assert.ok(i.title&&i.description&&i.openingMessage&&i.owner);
  assert.equal(i.private,true);assert.equal(i.automaticDecision,false);assert.equal(i.configured,false);
  assert.ok(i.form.length<=5);
  for(const f of i.form){assert.ok(f.label.length<=45&&f.placeholder.length<=100);assert.ok(f.maxLength<=4000);}
 }
});
test('support form remains privacy aware and does not request credentials or exact birthday',()=>{
 const p=buildPanel(),d=p.items.find(i=>i.id==='driver-application');
 assert.ok(d.form.some(f=>f.id==='age-eligibility'&&f.placeholder.includes('do not enter your full date of birth')));
 assert.match(p.description,/Do not share passwords, payment details/);
 assert.ok(!p.items.some(i=>i.form.some(f=>/password|birthdate|payment/.test(f.id))));
});
test('external and Driver support options use established roles and categories',()=>{
 const p=buildPanel();
 assert.equal(p.items.find(i=>i.id==='external-application').form.find(f=>f.id==='requested-role').placeholder,'External Event, Official Streamer, External Media');
 assert.equal(p.items.find(i=>i.id==='driver-support').form.find(f=>f.id==='support-type').placeholder,'Trucky, Add-On, Save Edit, Other');
});
test('setup guide is clearly not a Galaxy import and excludes Event ticket routes',()=>{
 const text=renderPanel();assert.match(text,/Not a Galaxy import or live configuration/);
 assert.doesNotMatch(text,/## (Event Question|Slot Request|Invite Kings)/);
 assert.match(text,/Management \/ Head Management Application/);
});
