'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {buildPanel,renderPanel}=require('../kings-support-center-preview');
const {routes}=require('../kings-non-event-contracts');
test('all seven current non-Event ticket forms have deployable human copy and bounded fields',()=>{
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
 assert.equal(p.items.find(i=>i.id==='driver-support').form.find(f=>f.id==='support-type').placeholder,'Add-On, Save Edit, Other');
});
test('setup guide is clearly not a Galaxy import and excludes Event ticket routes',()=>{
 const text=renderPanel();assert.match(text,/Not a Galaxy import or live configuration/);
 assert.doesNotMatch(text,/## (Event Question|Slot Request|Invite Kings)/);
 assert.match(text,/Management \/ Leadership Application/);
});

test('current Ticket Center has exactly six ticket panel links and two direct non-ticket links',()=>{
 const p=buildPanel();
 assert.deepEqual(p.entries.map(e=>e.title),['Driver Application','Staff & Community Applications','Support Center','Driver Support','Event Support','Partnerships','Role Requests','Help & Questions']);
 assert.equal(p.entries.filter(e=>e.kind==='ticket-panel'||e.kind==='existing-event-panel').length,6);
 assert.deepEqual(p.entries.filter(e=>e.kind==='direct-no-ticket').map(e=>e.id),['role-requests','help-questions']);
 assert.ok(p.entries.every(e=>e.url===null&&e.destinationVerified===false));
 assert.equal(p.panels.length,5);
 assert.ok(!p.items.some(i=>['verification-roles','role-requests','help-questions','event-support'].includes(i.id)));
 assert.equal(p.items.find(i=>i.id==='management-application').panelId,'support-center');
 assert.equal(p.items.find(i=>i.id==='external-application').panelId,'staff-community-applications');
 assert.ok(p.items.every(i=>i.welcomeEmbed.title&&i.welcomeEmbed.description===i.openingMessage));
 assert.match(renderPanel(),/Role Requests — direct link, no ticket/);
});
