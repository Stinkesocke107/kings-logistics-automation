'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {sandbox}=require('./sandbox.cjs');
const guild='1114967437788577792',id='999000000000000001';
const channel={id,guild_id:guild,type:0,name:'hr-leadership'};
const json=x=>new Response(JSON.stringify(x),{status:200});
test('probation refuses wrong guild, DM, wrong ID or missing guild for fixed channel',async()=>{
  for(const bad of [{...channel,guild_id:'999000000000000002'},{...channel,type:1},{...channel,id:'999000000000000003'},{...channel,guild_id:undefined}]){
    const s=sandbox('probation.js',{env:{HR_LEADERSHIP_CHANNEL_ID:id},fetch:async()=>json(bad)});
    await assert.rejects(s.run('resolveHrChannel()'),/channel identity is invalid/);
    assert.equal(s.calls.length,1);
  }
});
test('probation refuses ambiguous exact match or fuzzy near match',async()=>{
  for(const list of [[channel,{...channel,id:'999000000000000003'}],[{...channel,name:'hr-leadership-public'}]]){
    const s=sandbox('probation.js',{fetch:async()=>json(list)});
    await assert.rejects(s.run('resolveHrChannel()'),/missing or ambiguous/);
    assert.equal(s.calls.length,1);
  }
});
test('probation information is ticket-only, no mentions and stable bounded retry nonce',async()=>{
  const bodies=[];
  const s=sandbox('probation.js',{fetch:async(url,options)=>{
    if(options.method==='POST'){bodies.push(JSON.parse(options.body));return json({id:'999000000000000004'});}
    return json([channel]);
  }});
  const cmd='sendProbationReminder({tmpId:42,username:"SYNTHETIC",joinedAt:"2026-11-01T00:00:00.000Z"})';
  await s.run(cmd);await s.run(cmd);
  assert.equal(bodies.length,2);
  assert.equal(bodies[0].nonce,bodies[1].nonce);
  assert.equal(bodies[0].nonce.length,25);
  assert.equal(bodies[0].enforce_nonce,true);
  assert.deepEqual(bodies[0].allowed_mentions,{parse:[]});
  assert.match(bodies[0].content,/Current TruckersMP VTC joined/);
  assert.doesNotMatch(bodies[0].content,/\*\*Joined Kings:\*\*|\*\*Status:\*\* Active Kings Driver/);
  assert.match(bodies[0].content,/Information only.*No reply, reaction or command/s);
  assert.match(bodies[0].content,/decisions take place in the relevant HR ticket/);
});
test('probation API error does not expose private payload or channel ID',async()=>{
  const s=sandbox('probation.js',{fetch:async()=>new Response('PRIVATE_DRIVER_NAME',{status:403})});
  await assert.rejects(s.run('discord("/channels/'+id+'")'),e=>e.message.includes('HTTP 403')&&!e.message.includes('PRIVATE_DRIVER_NAME')&&!e.message.includes(id));
});
test('awards CLI selects last closed UTC month by default; explicit month still supported',()=>{
  const source=fs.readFileSync(path.join(__dirname,'../kings-monthly-awards-review.js'),'utf8');
  // One captured UTC clock is used for both the default month and review.
  assert.match(source,/const now=new Date\(\);process\.stdout\.write\(renderReview\(process\.argv\[2\]\|\|previousClosedUtcMonth\(now\),now\)\)/);
});

test('probation rejects empty, duplicate, malformed and error-envelope VTC sources without persisting or notifying',async()=>{
 const good={user_id:42,username:'SYNTHETIC',joinDate:'2026-11-01T00:00:00Z'};
 for(const body of [
   {error:true,response:{members:[good]}},
   {error:false,response:{members:[]}},
   {error:false,response:{members:[good,good]}},
   {error:false,response:{members:[{...good,joinDate:'2026-02-30'}]}},
   {error:false,response:{members:[{...good,username:''}]}}
 ]){
   const s=sandbox('probation.js',{fetch:async()=>json(body)});
   await assert.rejects(s.run('checkProbations()'));
   assert.equal(s.files.has('data/probation-state.json'),false);
   assert.equal(s.calls.length,1);
 }
});
test('canonical VTC timestamps preserve existing membership keys',async()=>{
 const s=sandbox('probation.js',{fetch:async()=>json({error:false,response:{members:[{user_id:42,username:'SYNTHETIC',joinDate:'2026-11-01 01:00:00'}]}})});
 const m=await s.run('getCurrentMembers()');
 assert.equal(m[0].joinedAt,'2026-11-01T01:00:00.000Z');
 assert.equal(s.run('membershipKey(42,"2026-11-01T01:00:00.000Z")'),s.run('membershipKey("42","2026-11-01T01:00:00.000Z")'));
});
test('duplicate or noncanonical saved probation keys and dates never become a valid dedupe baseline',()=>{
 const valid={version:3,initializedAt:'2026-11-01T00:00:00.000Z',updatedAt:'2026-11-01T00:00:00.000Z',notified:[{key:'a'.repeat(64),notifiedAt:null}]};
 for(const value of [
  {...valid,notified:[...valid.notified,...valid.notified]},
  {...valid,notified:[{key:'A'.repeat(64),notifiedAt:null}]},
  {...valid,updatedAt:'2026-02-30'},
  {...valid,notified:[{key:'a'.repeat(64),notifiedAt:'2026-02-30'}]}
 ]){
  const raw=JSON.stringify(value);
  const s=sandbox('probation.js',{files:{'data/probation-state.json':raw}});
  assert.throws(()=>s.run('loadState()'),/refusing to reset/);
  assert.equal(s.files.get('data/probation-state.json'),raw);
 }
});
test('active HR dashboard never substitutes first observation or future date for VTC membership age',()=>{
 const s=sandbox('leadership-dashboard.js');
 const data={driver:{drivers:[
  {current:true,joinDate:'2026-11-29T00:00:00Z'},
  {current:true,joinDate:null,firstObservedAt:'2026-12-01T00:00:00Z'},
  {current:true,joinDate:'2026-12-03T00:00:00Z'},
  {current:true,joinDate:'2026-02-30'},
  {current:true,joinDate:'2026-11-01'}
 ]},loa:{leaves:[]},hrWeekly:{publishedWeeks:[]},hrReports:{monthlyReports:[]},driverLoyaltySummary:null};
 const b=s.run('buildHr('+JSON.stringify(data)+','+Date.parse('2026-12-02T00:00:00Z')+')');
 const field=b.fields.find(f=>f.name.includes('VTC Driver & HR Overview'));
 assert.match(field.value,/First 7d \(VTC date only\) \*\*1\*\*/);
 assert.match(field.value,/VTC join date unavailable \*\*3\*\*/);
 assert.match(b.description,/not original Kings dates or confirmed probation starts/);
});
