'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {routes,supportRoute,supporterPreview,discordBoosterCount,socialDeliveryPreview,previousClosedUtcMonth}=require('../kings-non-event-contracts');
const {assessDailyUtcSchedule}=require('../scheduled-cadence-health');
test('support routes are private and ticket-only with at most five fields',()=>{
  assert.equal(Object.keys(routes).length,7);
  for(const id of Object.keys(routes)){
    const r=supportRoute(id);
    assert.ok(r.fields.length<=5);
    assert.equal(new Set(r.fields).size,r.fields.length);
    assert.equal(r.decisionLocation,'ticket');
    assert.equal(r.private,true);
    assert.equal(r.automaticDecision,false);
    assert.equal(r.configured,false);
  }
  for(const id of ['events','verification-roles','role-requests','help-questions','__proto__','constructor'])assert.throws(()=>supportRoute(id));
});
test('supporter evidence fails closed and any verified support gets umbrella role',()=>{
  assert.equal(supporterPreview({verified:true}).desiredRoles,null);
  const base={verified:true,complete:true,activeBoost:false,activeCircle:false,purchases:[]};
  assert.deepEqual(supporterPreview(base).desiredRoles,[]);
  assert.deepEqual(supporterPreview({...base,activeBoost:true}).desiredRoles,['Kings Supporter']);
  assert.deepEqual(supporterPreview({...base,activeCircle:true}).desiredRoles,['Kings Supporter']);
  assert.deepEqual(supporterPreview({...base,purchases:['Kings Wear','Kings Wear']}).desiredRoles,['Kings Supporter','Kings Wear']);
  assert.equal(supporterPreview({...base,purchases:['CEO']}).desiredRoles,null);
  assert.equal(supporterPreview({...base,activeBoost:true}).roleWrites,0);
});
const boostDate='2026-12-28T07:00:00.000Z',boostAt='2026-12-28T08:00:00.000Z';
const boostId='123456789012345690',fakeId='123456789012345691';
const boostRoles=[{id:boostId,name:'Renamed native role',managed:true,tags:{premium_subscriber:null}},
  {id:fakeId,name:'Server Booster',managed:false}];
const boostMember=(n,roles=[],extra={},bot=false)=>({user:{id:String(100000000000000000n+BigInt(n)),bot},roles,...extra});
test('native managed role counts distinct humans, not custom roles, bots or boost units',()=>{
  const members=[boostMember(1,[boostId],{premium_since:boostDate}),
    boostMember(2,[boostId]),boostMember(3,[fakeId],{premium_since:null}),boostMember(4,[],{},true)];
  assert.equal(discordBoosterCount(boostRoles,members,boostAt),2);
  assert.equal(discordBoosterCount(boostRoles,[boostMember(1,[fakeId])],boostAt),0);
  assert.equal(discordBoosterCount([boostRoles[1]],members,boostAt),null);
  assert.equal(discordBoosterCount([{...boostRoles[0],managed:false},boostRoles[1]],members,boostAt),null);
  assert.equal(discordBoosterCount([...boostRoles,{id:'123456789012345692',managed:true,tags:{premium_subscriber:null}}],members,boostAt),null);
});
test('booster anomalies are unavailable: contradictory/invalid dates, invalid roles, duplicate IDs, bot holders',()=>{
  for(const ms of [
    [],[boostMember(1,[boostId],{premium_since:null})],[boostMember(1,[],{premium_since:boostDate})],
    [boostMember(1,[boostId],{premium_since:'bad'})],[boostMember(1,[boostId],{premium_since:'2026-12-29T00:00:00Z'})],
    [boostMember(1,[boostId],{},true)],[boostMember(1,[boostId,boostId])],[boostMember(1,['123456789012345699'])],
    [boostMember(1),boostMember(1)]
  ])assert.equal(discordBoosterCount(boostRoles,ms,boostAt),null);
  assert.equal(discordBoosterCount([...boostRoles,boostRoles[0]],[boostMember(1)],boostAt),null);
});
test('PostPing requires exact account and complete human observation, never self-certifies',()=>{
  const base={platform:'tiktok',account:'@kings__logistics',sourceVerified:true,storedDeliveryVerified:true,uniqueDeliveryVerified:true};
  assert.deepEqual(socialDeliveryPreview(base),{status:'OBSERVATION_REPORTED',liveVerified:false});
  assert.equal(socialDeliveryPreview({...base,uniqueDeliveryVerified:false}).status,'EVIDENCE_REQUIRED');
  assert.equal(socialDeliveryPreview({...base,account:'other'}).status,'ACCOUNT_NOT_CONFIGURED');
});
test('monthly award preparation uses previous closed UTC month including January rollover',()=>{
  assert.equal(previousClosedUtcMonth('2026-12-02T07:00:00Z'),'2026-11');
  assert.equal(previousClosedUtcMonth('2027-01-01T00:00:00Z'),'2026-12');
  assert.throws(()=>previousClosedUtcMonth('invalid'));
});
const config={hour:7,minute:17,graceMinutes:120};
const run=(created_at,id)=>({event:'schedule',created_at,id});
test('today early run cannot hide yesterday missing occurrence during grace',()=>{
  const r=assessDailyUtcSchedule([run('2026-12-02T07:15:00Z',1)],{...config,now:'2026-12-02T08:00:00Z'});
  assert.equal(r.status,'missing');assert.equal(r.expectedAt,'2026-12-01T07:17:00.000Z');
});
test('first scheduled occurrence determines cadence, not later duplicate',()=>{
  const r=assessDailyUtcSchedule([run('2026-12-02T13:00:00Z',2),run('2026-12-02T07:20:00Z',1)],{...config,now:'2026-12-02T14:00:00Z'});
  assert.equal(r.status,'on-time');assert.equal(r.runId,1);
});
test('seconds beyond grace are classified late',()=>{
  const r=assessDailyUtcSchedule([run('2026-12-02T09:17:01Z',1)],{...config,now:'2026-12-02T10:00:00Z'});
  assert.equal(r.status,'late');
});
