'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {GUILD_ID,REGISTER_CHANNEL_ID,compareRegisterMembership,membershipComparisonPages}=require('../driver-register-completeness');
const {review}=require('../driver-tmp-vtc-register-review');
const {DRIVER_ROLE_ID}=require('../driver-welcome-register-review');
const {parseDriverIdentityRecord}=require('../driver-identity-register');
const A='100000000000000001', B='100000000000000002', C='100000000000000003',
 D='100000000000000004', E='100000000000000005', OWNER='100000000000000006',
 BOT='100000000000000007', MANAGER='100000000000000008',
 MGT='100000000000000009', OPS='100000000000000010', TRIAL='100000000000000011';
const DEST='100000000000000012', MSG1='1300000000000000001',
 MSG2='1300000000000000002', MSG3='1300000000000000003';
const member=(id,roles)=>({user:{id,bot:false},roles});
const members=[member(A,[DRIVER_ROLE_ID]),member(B,[TRIAL]),member(C,[]),member(E,[DRIVER_ROLE_ID]),member(MANAGER,[MGT])];
const drivers=[{discordId:A,role:'Driver'},{discordId:E,role:'Driver'},{discordId:B,role:'Trial'}];
const textRecord=id=>'discord_id: '+id+'\nkings_join_date: 1.1.2024';
const identities=new Map([A,B,C,D].map(id=>[id,parseDriverIdentityRecord(textRecord(id))]));
const recordLocations=new Map([[A,{messageId:MSG1,recordsInMessage:2}],[B,{messageId:MSG1,recordsInMessage:2}],
 [C,{messageId:MSG2,recordsInMessage:1}],[D,{messageId:MSG3,recordsInMessage:1}]]);
const register={enabled:true,channelId:REGISTER_CHANNEL_ID,identities,recordLocations};
const at=new Date('2026-12-19T19:31:00Z');
test('reverse comparison includes exactly registered non-active IDs and separate server presence',()=>{
 const report=membershipComparisonPages({drivers,members,register,checkedAt:at});
 assert.deepEqual(report.counts,{totalRecords:4,currentDrivers:2,activeRegistered:1,missingActive:1,withoutDriverRole:3,stillOnGuild:2,notOnGuild:1,currentTrialOnly:1,registeredTrialOnly:1,unregisteredTrialOnly:0,stillOnGuildWithoutDriverOrTrial:1});
 const content=report.pages.map(p=>p.content).join('\n');
 for(const id of [B,C,D])assert.ok(content.includes(id));
 assert.ok(!content.includes(A)&&!content.includes(E));
 assert.match(content,/On Discord; neither Kings Driver nor Kings Trial/);
 assert.match(content,/Kings Trial only; keep original entry/);
 assert.match(content,/Not in the current Discord roster/);
 assert.match(content,/shared message: do NOT delete the whole message/);
 assert.match(content,new RegExp(MSG1));
 assert.doesNotMatch(content,/1\.1\.2024|kings_join_date/);
});
test('comparison fails closed for missing locations, overlapping roster or zero active Drivers',()=>{
 const missing=new Map(recordLocations);missing.delete(B);
 assert.throws(()=>membershipComparisonPages({drivers,members,register:{...register,recordLocations:missing},checkedAt:at}),/Complete private/);
 assert.throws(()=>membershipComparisonPages({drivers,members:[...members,members[0]],register,checkedAt:at}),/overlapping/);
 assert.throws(()=>membershipComparisonPages({drivers:[],members,register,checkedAt:at}),/No current Kings Drivers/);
});
test('private one-time review reads all register records, targets original protected channel and does not query TMP',async()=>{
 const roles=[{id:GUILD_ID,name:'@everyone',permissions:'0'},{id:DRIVER_ROLE_ID,name:'Kings Driver'},
 {id:TRIAL,name:'Kings Trial'},{id:MGT,name:'Management'},{id:OPS,name:'Driver Operations Manager',permissions:'0'}];
 const everyone={id:GUILD_ID,type:0,allow:'0',deny:'1024'};
 const channels=[{id:REGISTER_CHANNEL_ID,guild_id:GUILD_ID,type:0,name:'driver-loyalty-records',
 permission_overwrites:[everyone,{id:MGT,type:0,allow:'1024',deny:'0'}]},
 {id:DEST,guild_id:GUILD_ID,type:0,name:'driver-leadership',permission_overwrites:[everyone,{id:OPS,type:0,allow:'1024',deny:'0'}]}];
 const calls=[];
 const response=o=>new Response(JSON.stringify(o),{status:200});
 const transport=async(url,options)=>{
  calls.push({url,method:options.method});
  assert.equal(options.method,'GET');
  const p=url.replace('https://discord.com/api/v10','');
  if(p==='/guilds/'+GUILD_ID+'/channels')return response(channels);
  if(p==='/guilds/'+GUILD_ID+'/roles')return response(roles);
  if(p==='/guilds/'+GUILD_ID)return response({owner_id:OWNER});
  if(p.startsWith('/guilds/'+GUILD_ID+'/members?'))return response(members);
  if(p==='/users/@me')return response({id:BOT,bot:true});
  if(p.startsWith('/channels/'+REGISTER_CHANNEL_ID+'/messages?'))return response([
    {id:MSG3,author:{id:MANAGER},content:textRecord(D)},
    {id:MSG2,author:{id:MANAGER},content:textRecord(C)},
    {id:MSG1,author:{id:MANAGER},content:textRecord(A)+'\n---\n'+textRecord(B)}
  ]);
  throw Error('Unexpected mocked route.');
 };
 const result=await review({token:'test',transport,mode:'audit-membership-only-preview'});
 assert.equal(result.channelId,REGISTER_CHANNEL_ID);
 assert.equal(result.counts.withoutDriverRole,3);
 assert.equal(result.counts.activeRegistered,1);
 assert.equal(result.counts.currentTrialOnly,1);
 assert.equal(result.counts.registeredTrialOnly,1);
 assert.equal(result.counts.stillOnGuildWithoutDriverOrTrial,1);
 assert.equal(result.counts.totalRecords,4);
 assert.ok(calls.every(c=>c.method==='GET'&&!c.url.includes('truckersmp.com')));
 assert.match(result.pages.map(p=>p.content).join('\n'),/shared message/);
 const overview=await review({token:'test',transport,mode:'audit-driver-only-preview'});
 assert.equal(overview.channelId,DEST);
 assert.deepEqual(overview.membership,result.counts);
 assert.doesNotMatch(JSON.stringify(overview.membership),new RegExp([A,B,C,D].join('|')));
 assert.ok(calls.every(c=>c.method==='GET'&&!c.url.includes('truckersmp.com')));
});
test('large private membership comparisons are split into bounded pages',()=>{
 const many=Array.from({length:120},(_,i)=>String(200000000000000001n+BigInt(i)));
 const loc=Object.fromEntries(many.map((id,i)=>[id,{messageId:String(300000000000000001n+BigInt(i)),recordsInMessage:1}]));
 const all={...register,identities:new Map([[A,identities.get(A)],...many.map(id=>[id,parseDriverIdentityRecord(textRecord(id))])]),
   recordLocations:new Map([[A,recordLocations.get(A)],...Object.entries(loc)])};
 const report=membershipComparisonPages({drivers,members,register:all,checkedAt:at});
 assert.equal(report.counts.withoutDriverRole,120);
 assert.ok(report.pages.length>2);
 assert.ok(report.pages.every(p=>p.content.length<=1900));
});

test('trial-only missing records do not count as missing Drivers, and double-role members are Drivers',()=>{
 const report=membershipComparisonPages({drivers:[{discordId:A,role:'Driver'},{discordId:E,role:'Driver'},{discordId:B,role:'Trial'}],members,register:{...register,identities:new Map([[A,identities.get(A)]]),recordLocations:new Map([[A,recordLocations.get(A)]])},checkedAt:at});
 assert.equal(report.counts.missingActive,1);
 assert.equal(report.counts.unregisteredTrialOnly,1);
 assert.equal(report.counts.withoutDriverRole,0);
 const roles=[{id:DRIVER_ROLE_ID,name:'Kings Driver'},{id:TRIAL,name:'Kings Trial'}];
 const roster=require('../driver-welcome-register-review').currentDrivers(roles,[member(A,[DRIVER_ROLE_ID,TRIAL]),member(B,[TRIAL])]);
 assert.deepEqual(roster,[{discordId:A,role:'Driver'},{discordId:B,role:'Trial'}]);
});

test('shared current roster classifier requires no message locators for the aggregate and preserves every identity',()=>{
 const original=[...register.identities.entries()];
 const aggregate=compareRegisterMembership({drivers,members,register:{...register,recordLocations:undefined},checkedAt:at});
 const manual=membershipComparisonPages({drivers,members,register,checkedAt:at});
 assert.deepEqual(aggregate.counts,manual.counts);
 assert.deepEqual([...register.identities.entries()],original);
 assert.equal(aggregate.counts.activeRegistered+aggregate.counts.registeredTrialOnly+
   aggregate.counts.stillOnGuildWithoutDriverOrTrial+aggregate.counts.notOnGuild,aggregate.counts.totalRecords);
 assert.doesNotMatch(JSON.stringify(aggregate.counts),new RegExp([A,B,C,D].join('|')));
});
