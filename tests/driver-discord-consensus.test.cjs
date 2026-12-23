'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {isDiscordDriver,discordDriverConsensus}=require('../driver-discord-consensus');
const {sandbox}=require('./sandbox.cjs');
const now=Date.now(),updatedAt=new Date(now-1000).toISOString();
const driver={version:4,source:'discord-kings-driver-role',loaRetired:true,currentDrivers:71,trialOnly:1,registeredKingsDates:71,unregisteredDrivers:0,updatedAt,onlineNow:null,onlineObservationStatus:'not-applicable-discord-only'};
const updates={authority:'discord-driver-and-trial-role-v2',currentDrivers:72,currentFullDrivers:71,currentTrialDrivers:1,updatedAt};
const loyalty={version:4,source:'management-private-kings-date-register',registrationChannelActive:true,currentDrivers:71,registeredKingsDates:71,unregisteredDrivers:0,updatedAt};
test('Discord Driver, Trial and register cohorts reconcile independently from VTC',()=>{
 assert.equal(isDiscordDriver(driver),true);
 assert.equal(discordDriverConsensus(driver,updates,loyalty,now).issues.length,0);
 const deep=sandbox('data-integrity.js');
 const data={driver,driverUpdates:updates,driverHistory:{currentDrivers:72},loyalty,live:{members:110},achievements:{currentDrivers:110,trackedCurrentDrivers:110},milestones:{memberCountAtLastUpdate:110},statistics:{history:[{members:110}]}};
 const result=deep.run('(()=>{const issues=[],checks=[];checkMemberConsensus('+JSON.stringify(data)+',issues,checks);return {issues,checks};})()');
 assert.equal(result.issues.length,0);
 assert.ok(result.checks.some(c=>c.check==='integrity-discord-driver-count-consensus'&&c.ok));
 const stats=require('../kings-staff-statistics-source');
 const staff={version:1,authority:'discord',mode:'live',positionSchema:'discord-staff-positions-v2',
  updatedAt,currentStaff:5,staffWithConcretePosition:4,staffWithKnownDepartment:3,
  truckersmpCrossCheckMode:'not-applicable-discord-only',truckersmpCurrentStaff:null,crossConfirmedStaff:null,
  sourceMismatches:null,crossCheckSources:null,
  discordStatistics:stats.projectStaffStatistics(stats.recordStaffStatistics(null,{at:updatedAt,previousStaff:5,currentStaff:5,
    counts:{joined:0,left:0,promotions:0,positionChanges:0,reviewRequired:0}}))};
 const monitor=sandbox('system-monitoring.js',{files:{
  'data/staff-discord-updates-summary.json':JSON.stringify(staff),
  'data/driver-management-summary.json':JSON.stringify(driver),'data/driver-updates-summary.json':JSON.stringify(updates),
  'data/driver-loyalty-roles-summary.json':JSON.stringify(loyalty),'data/live-tracker-snapshot.json':'{"members":110}'
 }});
 const checked=monitor.run('(()=>{const issues=[];const checks=checkCrossSystemIntegrity(issues);return {issues,checks};})()');
 assert.equal(checked.issues.length,0);
 assert.ok(checked.checks.some(c=>c.check==='integrity-discord-driver-count-consensus'&&c.ok));
});
test('genuine role/register differences and malformed or stale sources remain visible',()=>{
 const mismatched=discordDriverConsensus(driver,{...updates,currentFullDrivers:65,currentDrivers:66},{...loyalty,registeredKingsDates:70,unregisteredDrivers:1},now);
 assert.equal(mismatched.issues.find(i=>i.id==='integrity-discord-driver-count-consensus').severity,'critical');
 assert.ok(mismatched.issues.some(i=>i.id==='integrity-discord-register-consensus'));
 for(const bad of [{...updates,updatedAt:new Date(now-3*3600000).toISOString()},{...updates,currentDrivers:71},{...updates,currentFullDrivers:null}]){
  assert.ok(discordDriverConsensus(driver,bad,loyalty,now).issues.some(i=>i.id==='integrity-discord-member-updates-source'));
 }
 assert.ok(discordDriverConsensus({...driver,onlineNow:0},updates,loyalty,now).issues.some(i=>i.id==='integrity-discord-driver-source'));
 assert.ok(discordDriverConsensus({...driver,loaRetired:false},updates,loyalty,now).issues.some(i=>i.id==='integrity-discord-driver-source'));
 assert.ok(discordDriverConsensus(driver,updates,null,now).issues.some(i=>i.id==='integrity-discord-loyalty-source'));
});
test('VTC membership disagreements still fail instead of being suppressed by Discord cutover',()=>{
 const deep=sandbox('data-integrity.js');
 const data={driver,driverUpdates:updates,driverHistory:{currentDrivers:72},loyalty,live:{members:110},achievements:{currentDrivers:100,trackedCurrentDrivers:100},milestones:{memberCountAtLastUpdate:80},statistics:{history:[{members:90}]}};
 const result=deep.run('(()=>{const issues=[],checks=[];checkMemberConsensus('+JSON.stringify(data)+',issues,checks);return {issues,checks};})()');
 assert.equal(result.issues.filter(i=>i.severity==='critical').length,2);
 assert.ok(result.issues.some(i=>i.id==='integrity-milestone-driver-count'));
 assert.ok(result.issues.some(i=>i.id==='integrity-statistics-driver-count'));
});
test('unified operational Driver Updates avoids external lookups and refreshes an unchanged summary at most hourly',async()=>{
 const s=sandbox('driver-updates.js',{env:{KINGS_MEMBER_UPDATES_MODE:'unified'}});
 const member={discordUserId:'123456789012345678',membershipRole:'driver',username:'Example'};
 const role={id:'123456789012345671',name:'Kings Driver'};
 s.context.members=[member];s.context.role=role;
 s.run("getCurrentMembers=async()=>{throw Error('external request is forbidden')};getDiscordAuthoritativeDrivers=async (tmp,options)=>{if(tmp!==null||!options.discordOnly)throw Error('wrong source');return {drivers:members,driverRole:role,identitySourceStatus:'not-applicable-discord-only'}}");
 await s.run('checkDriverUpdates()');
 assert.equal(s.calls.length,0);
 const file='data/driver-updates-summary.json';
 const first=JSON.parse(s.files.get(file));
 assert.equal(first.truckersmpAdvisoryStatus,'not-applicable-discord-only');
 assert.equal(first.truckersmpAdvisoryDrivers,null);
 assert.equal(first.currentFullDrivers,1);
 assert.equal(s.run("saveDriverUpdatesSummary(members,null,role,'not-applicable-discord-only',true)"),false);
 s.files.set(file,JSON.stringify({...first,updatedAt:new Date(now-2*3600000).toISOString()}));
 assert.equal(s.run("saveDriverUpdatesSummary(members,null,role,'not-applicable-discord-only',true)"),true);
});
