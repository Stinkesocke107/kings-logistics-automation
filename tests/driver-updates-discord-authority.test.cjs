'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {sandbox}=require('./sandbox.cjs');
const {GUILD_ID}=require('../driver-register-completeness');
const {DRIVER_ROLE_ID,currentDrivers,resolveDriverMembershipRoles}=require('../driver-welcome-register-review');
const TRIAL='100000000000000001',FAKE='100000000000000002',LEAD='100000000000000003';
const A='100000000000000010',B='100000000000000011',C='100000000000000012',BOT='100000000000000013';
const role=(id,name)=>({id,name,permissions:'0'});
const roles=[role(GUILD_ID,'@everyone'),role(DRIVER_ROLE_ID,'| Kings Driver'),role(TRIAL,'Kings Trial'),role(FAKE,'Kings Driver'),role(LEAD,'Leadership')];
const member=(id,roles)=>({user:{id,username:'SYNTHETIC',bot:false},roles});
const members=[member(A,[DRIVER_ROLE_ID,TRIAL]),member(B,[TRIAL]),member(C,[FAKE])];
const json=value=>new Response(JSON.stringify(value),{status:200});
test('Driver Updates, register and onboarding select the same pinned Driver and unique Trial role, never name-popularity',()=>{
 const found=resolveDriverMembershipRoles(roles,{requireTrial:true});
 assert.equal(found.driverRole.id,DRIVER_ROLE_ID);
 assert.equal(found.trialRole.id,TRIAL);
 assert.deepEqual(currentDrivers(roles,members),[{discordId:A,role:'Driver'},{discordId:B,role:'Trial'}]);
 assert.throws(()=>resolveDriverMembershipRoles(roles.filter(r=>r.id!==DRIVER_ROLE_ID)),/Authoritative Kings Driver/);
 assert.throws(()=>resolveDriverMembershipRoles([...roles,role('100000000000000099','Kings Trial')],{requireTrial:true}),/Ambiguous Kings Trial/);
 assert.throws(()=>resolveDriverMembershipRoles(roles.filter(r=>r.id!==TRIAL),{requireTrial:true}),/Trial role unavailable/);
});
function fixture(){
 let current=members;
 const s=sandbox('driver-updates.js',{fetch:async(url,options)=>{
   assert.equal(options.method,'GET');
   const p=url.replace('https://discord.com/api/v10','');
   if(p==='/guilds/'+GUILD_ID+'/roles')return json(roles);
   if(p.startsWith('/guilds/'+GUILD_ID+'/members?'))return json(current);
   if(p==='/users/@me')return json({id:BOT,bot:true});
   if(p==='/guilds/'+GUILD_ID+'/channels')return json([]);
   throw Error('Unexpected mocked route');
 }});
 s.run('getCurrentMembers=async()=>{throw Error("SIMULATED_TMP_OUTAGE");}');
 return {s,setMembers:v=>{current=v;}};
}
test('real-shaped Discord-only baseline and repeat succeed during TMP outage, no public post or fake zero',async()=>{
 const f=fixture(),s=f.s;
 await s.run('checkDriverUpdates()');
 const summary=JSON.parse(s.files.get('data/driver-updates-summary.json'));
 assert.equal(summary.currentDrivers,2);
 assert.equal(summary.currentFullDrivers,1);assert.equal(summary.currentTrialDrivers,1);
 assert.equal(summary.discordDriverRoleId,DRIVER_ROLE_ID);
 assert.equal(summary.truckersmpAdvisoryStatus,'unavailable');
 assert.equal(summary.truckersmpAdvisoryDrivers,null);assert.equal(summary.safelyMatchedToTruckersmp,null);
 const state=s.run('loadState().state');
 assert.equal(state.members.length,2);
 assert.equal(state.members.find(m=>m.discordUserId===A).membershipRole,'driver');
 const raw=s.files.get('data/driver-members.json');
 await s.run('checkDriverUpdates()');
 assert.equal(s.files.get('data/driver-members.json'),raw);
 assert.ok(s.calls.every(call=>call.options.method==='GET'&&!call.url.includes('truckersmp.com')));
});
test('single removal does not replace durable membership summary or baseline before second observation',async()=>{
 const f=fixture(),s=f.s;await s.run('checkDriverUpdates()');
 const original=s.files.get('data/driver-updates-summary.json'),baseline=s.files.get('data/driver-members.json');
 f.setMembers([member(A,[DRIVER_ROLE_ID]),member(B,[LEAD]),member(C,[FAKE])]);
 await s.run('checkDriverUpdates()');
 assert.equal(s.files.get('data/driver-updates-summary.json'),original);
 assert.equal(s.files.get('data/driver-members.json'),baseline);
 assert.ok(s.files.has('data/driver-change-guard.json'));
 await s.run('checkDriverUpdates()');
 const summary=JSON.parse(s.files.get('data/driver-updates-summary.json')),after=s.run('loadState().state');
 assert.equal(summary.currentDrivers,1);assert.equal(after.pendingDepartures.length,1);
 assert.equal(after.pendingDepartures[0].discordUserId,B);
 assert.equal(after.pendingDepartures[0].noKingsRoleChecks,0);
 assert.ok(s.calls.every(call=>call.options.method==='GET'));
});
test('updated staff positions and current affiliations prevent false public departures',()=>{
 const s=sandbox('driver-updates.js');
 for(const name of ['Leadership','Founder & CEO','Advisor','Head of HR','HR Manager','External Staff','Development Team Lead','Official Streamer']){
  assert.equal(s.run('isKingsAffiliationRole('+JSON.stringify(name)+')'),true,name);
 }
 for(const name of ['English','Notification Updates','Staff Access']){
  assert.equal(s.run('isKingsAffiliationRole('+JSON.stringify(name)+')'),false,name);
 }
});
