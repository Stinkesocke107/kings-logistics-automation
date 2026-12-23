'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {GUILD_ID,REGISTER_CHANNEL_ID}=require('../driver-register-completeness');
const {DRIVER_ROLE_ID}=require('../driver-welcome-register-review');
const {planAutomaticDriverRegister,botCanWriteRegister,runAutomaticDriverRegister,firstGrantAllowedByHistory}=require('../driver-discord-auto-register');
const {advanceCheckpoint}=require('../driver-membership-checkpoint');
const {encrypt,MARKER,FILE}=require('../driver-membership-checkpoint-sync');
const SECRET='test-only-driver-history-encryption-key-123456';
const {parseDriverIdentityRecord,formatAutomaticRecord}=require('../driver-identity-register');
const NOW=new Date('2026-12-19T19:00:00Z');
const HR='1383508442857340969',CEO='100000000000000011',HEAD='100000000000000012',MANAGER='100000000000000013';
const BOT='100000000000000001', OWNER='100000000000000002', A='100000000000000003', B='100000000000000004',
 C='100000000000000005', D='100000000000000006', E='100000000000000007', F='100000000000000008',
 G='100000000000000009', BOT_ROLE='100000000000000010';
const roleList=[{id:GUILD_ID,name:'@everyone',permissions:'0'},
 {id:DRIVER_ROLE_ID,name:'Kings Driver',permissions:'0'},
 {id:BOT_ROLE,name:'Kings Systems',permissions:'0',managed:true,tags:{bot_id:BOT}}];
const member=id=>({user:{id,bot:false},roles:[DRIVER_ROLE_ID],joined_at:'2026-12-15T00:00:00Z'});
const botMember={user:{id:BOT,bot:true},roles:[BOT_ROLE]};
const channel={id:REGISTER_CHANNEL_ID,guild_id:GUILD_ID,type:0,name:'driver-loyalty-records',
 permission_overwrites:[{id:GUILD_ID,type:0,allow:'0',deny:'1024'},
 {id:BOT_ROLE,type:0,allow:String((1n<<10n)|(1n<<11n)|(1n<<14n)|(1n<<16n)),deny:'0'}]};
const snowflake=at=>((BigInt(Date.parse(at))-1420070400000n)<<22n).toString();
const event=(id,at,key='$add')=>({id:snowflake(at),target_id:id,action_type:25,changes:[{key,new_value:[{id:DRIVER_ROLE_ID}]}]});
const postBaseline='2026-12-19T18:40:00Z';
const prior='2026-12-18T18:40:00Z';
const knownDate=new Date('2024-01-02T00:00:00Z');
const knownContent=formatAutomaticRecord(B,knownDate);
const registered={enabled:true,channelId:REGISTER_CHANNEL_ID,identities:new Map([[B,parseDriverIdentityRecord(knownContent)]])};
test('CEO-approved post-baseline grant creates only missing registration and retains original record',()=>{
 const result=planAutomaticDriverRegister({roles:roleList,members:[member(A),member(B)],register:registered,
   audit:{entries:[event(A,postBaseline),event(B,'2026-12-19T18:41:00Z')],complete:true},now:NOW});
 assert.equal(result.plan.create.length,1);
 assert.equal(result.plan.create[0].userId,A);
 assert.equal(result.plan.create[0].joinedAt.toISOString(),new Date(postBaseline).toISOString());
 assert.deepEqual(result.plan.retain,[B]);
 assert.deepEqual([...result.firstMembershipIds],[A]);
});
test('known earlier or contradictory events, missing evidence, pre-baseline and unsettled grants stay in review',()=>{
 const result=planAutomaticDriverRegister({roles:roleList,members:[member(A),member(B),member(C),member(D),member(E),member(F),member(G)],register:registered,
   audit:{entries:[event(A,prior,'$remove'),event(A,postBaseline),event(C,'2026-12-18T18:41:00Z'),
    event(E,'2026-12-19T18:59:30Z'),event(F,'2026-12-19T18:42:00Z'),event(F,'2026-12-19T18:43:00Z','$remove'),
    event(G,'2026-12-19T18:44:00Z'),event(G,'2026-12-19T18:45:00Z')],complete:true},now:NOW});
 assert.equal(result.plan.create.length,0);
 assert.equal(result.plan.review.length,6);
 assert.deepEqual(result.reasons,{noGrant:1,knownPriorOrConflicting:3,beforeBaseline:1,unsettled:1});
});
test('unverified or truncated evidence and guild-join chronology do not create an original date',()=>{
 const base={roles:roleList,members:[{...member(A),joined_at:'2026-12-19T18:50:00Z'},member(B)],register:registered,
  audit:{entries:[event(A,postBaseline)],complete:true},now:NOW};
 assert.equal(planAutomaticDriverRegister(base).plan.create.length,0);
 assert.throws(()=>planAutomaticDriverRegister({...base,audit:{...base.audit,complete:false}}),/Verified bounded audit/);
 assert.throws(()=>planAutomaticDriverRegister({...base,audit:{...base.audit,entries:[event(A,'2026-01-01T00:00:00Z')]}}),/Verified bounded audit/);
});
test('bot permission check honors role and individual denies',()=>{
 assert.equal(botCanWriteRegister(channel,roleList,[botMember],BOT),true);
 assert.equal(botCanWriteRegister({...channel,permission_overwrites:[...channel.permission_overwrites,{id:BOT,type:1,allow:'0',deny:'2048'}]},roleList,[botMember],BOT),false);
});
function mock({auditStatus=200,denySend=false,history=[event(A,postBaseline)],returnDecision=false,denyHr=false,knownHistoricalOriginal=false,missingCheckpoint=false,corruptCheckpoint=false,lateGrantConflict=false,lateGuildJoin=false}={}){
 const messages=[{id:snowflake('2026-12-19T18:00:00Z'),author:{id:OWNER,bot:false},content:knownContent}];
 const calls=[];
 const baseline=advanceCheckpoint({records:new Map([[B,knownDate],...(knownHistoricalOriginal?[[A,new Date('2023-01-02')]]:[])]),
   members:[member(B)],audit:{complete:true,entries:[]},roleId:DRIVER_ROLE_ID,now:new Date('2026-12-19T18:36:00Z')});
 const bytes=encrypt(baseline,SECRET);if(corruptCheckpoint)bytes[15]^=1;
 const aid='100000000000000015';
 if(!missingCheckpoint)messages.unshift({id:snowflake('2026-12-19T18:36:00Z'),channel_id:REGISTER_CHANNEL_ID,
   author:{id:BOT,bot:true},type:0,embeds:[],content:MARKER,attachments:[{id:aid,filename:FILE,size:bytes.length,
   url:'https://cdn.discordapp.com/attachments/'+REGISTER_CHANNEL_ID+'/'+aid+'/'+FILE}]});
 let auditReads=0;
 const selected=denySend?{...channel,permission_overwrites:[...channel.permission_overwrites,{id:BOT,type:1,allow:'0',deny:'2048'}]}:channel;
 const hrRoles=[...roleList,{id:CEO,name:'Founder & CEO',permissions:'0'},
   {id:HEAD,name:'Head of HR',permissions:'0'},{id:MANAGER,name:'HR Manager',permissions:'0'}];
 const hrChannel={id:HR,guild_id:GUILD_ID,type:0,name:'hr-leadership',permission_overwrites:denyHr?[]:[
   {id:GUILD_ID,type:0,allow:'0',deny:'1024'},
   ...[CEO,HEAD,MANAGER,BOT_ROLE].map(id=>({id,type:0,allow:'66560',deny:'0'}))
 ]};
 const hrMessages=returnDecision?[{id:snowflake('2026-12-19T18:55:00Z'),
   author:{id:OWNER,bot:false},timestamp:'2026-12-19T18:55:00Z',edited_timestamp:null,webhook_id:null,
   content:'KINGS_HR_DRIVER_DECISION_V2\ndiscord_id: '+A+'\ndecision: approved\nadmission: return\nticket_id: 100000000000000014\nrecruiter_id: -\nmembership_start: 2026-12-19'}]:[];
 const base='/guilds/'+GUILD_ID, route='/channels/'+REGISTER_CHANNEL_ID+'/messages';
 const dto=(body,status=200)=>({ok:status===200,status,json:async()=>body});
 const transport=async(url,opts)=>{
   const path=url.replace('https://discord.com/api/v10','');
   calls.push({path,method:opts.method||'GET'});
   if(url.startsWith('https://cdn.discordapp.com/attachments/')){assert.equal(opts.headers,undefined);return new Response(bytes);}
   if(opts.method==='POST'){
     assert.equal(path,route);
     const data=JSON.parse(opts.body);
     assert.deepEqual(data,{content:'discord_id: '+A+'\nkings_join_date: 19.12.2026',allowed_mentions:{parse:[]}});
     const stored={id:snowflake('2026-12-19T19:01:00Z'),author:{id:BOT,bot:true},channel_id:REGISTER_CHANNEL_ID,
       type:0,edited_timestamp:null,embeds:[],attachments:[],content:data.content};
     messages.unshift(stored);return dto(stored);
   }
   assert.equal(opts.method,'GET');
   if(path==='/users/@me')return dto({id:BOT,bot:true});
   if(path===base+'/roles')return dto(hrRoles);
   if(path===base)return dto({id:GUILD_ID,owner_id:OWNER});
   if(path===base+'/channels')return dto([selected,hrChannel]);
   if(path==='/channels/'+REGISTER_CHANNEL_ID)return dto(selected);
   if(path==='/channels/'+HR)return dto(hrChannel);
   if(path.startsWith('/channels/'+HR+'/messages?'))return dto(hrMessages);
   if(path.startsWith(base+'/members?'))return dto([botMember,member(A),member(B),{user:{id:OWNER,bot:false},roles:[CEO]}]);
   if(path===base+'/members/'+A)return dto(lateGuildJoin?{...member(A),joined_at:'2026-12-19T18:55:00Z'}:member(A));
   if(path.startsWith(base+'/audit-logs?')){auditReads++;const entries=[...history];if(lateGrantConflict&&auditReads>1)entries.push(event(A,'2026-12-19T18:56:00Z','$remove'));return dto({audit_log_entries:entries.sort((a,b)=>BigInt(a.id)>BigInt(b.id)?-1:1)},auditStatus);}
   if(path.startsWith(route+'?'))return dto(messages);
   if(path.startsWith(route+'/'))return dto(messages.find(m=>m.id===path.slice(route.length+1)));
   throw Error('Unexpected mocked endpoint.');
 };
 return {transport,calls,messages};
}
test('real workflow orchestration preview reads audit, never writes; live writes once and retry reads existing',async()=>{
 const api=mock(), args={token:'dummy-test-token',transport:api.transport,now:NOW,clock:()=>NOW,secret:SECRET,channelId:HR};
 const preview=await runAutomaticDriverRegister(args);
 assert.equal(preview.membershipHistoryVerified,true);assert.equal(preview.eligible,1);assert.equal(preview.created,0);
 assert.equal(api.calls.filter(c=>c.method==='POST').length,0);
 const live=await runAutomaticDriverRegister({...args,mode:'live',authorization:'confirmed'});
 assert.equal(live.created,1);
 const replay=await runAutomaticDriverRegister({...args,mode:'live',authorization:'confirmed'});
 assert.equal(replay.created,0);assert.equal(replay.registered,2);
 assert.equal(api.calls.filter(c=>c.method==='POST').length,1);
});
test('missing audit access or write permission blocks automatic path before any post',async()=>{
 for(const api of [mock({auditStatus:403}),mock({denySend:true})]){
  await assert.rejects(runAutomaticDriverRegister({token:'dummy-test-token',transport:api.transport,now:NOW,clock:()=>NOW,secret:SECRET,mode:'live',authorization:'confirmed'}),/HTTP 403|lacks View Channel/);
  assert.equal(api.calls.filter(c=>c.method==='POST').length,0);
 }
});

test('automatic original registration holds a confirmed HR return and denies writes when HR source is missing or unsafe',async()=>{
 const api=mock({returnDecision:true});
 const args={token:'dummy-test-token',transport:api.transport,now:NOW,clock:()=>NOW,secret:SECRET,channelId:HR,mode:'live',authorization:'confirmed'};
 const summary=await runAutomaticDriverRegister(args);
 assert.equal(summary.eligible,0);assert.equal(summary.created,0);assert.equal(summary.pendingReview,1);
 assert.ok(api.calls.every(c=>c.method==='GET'));
 for(const [blocked,channelId] of [[mock(), ''],[mock({denyHr:true}),HR]]){
   await assert.rejects(runAutomaticDriverRegister({...args,transport:blocked.transport,channelId}),/HR/);
   assert.ok(blocked.calls.every(c=>c.method==='GET'));
 }
});

test('lost original register record never receives a newer original date; corrupted or missing history blocks writes',async()=>{
 const api=mock({knownHistoricalOriginal:true});
 const args={token:'dummy-test-token',transport:api.transport,now:NOW,clock:()=>NOW,secret:SECRET,channelId:HR,mode:'live',authorization:'confirmed'};
 const summary=await runAutomaticDriverRegister(args);
 assert.equal(summary.eligible,0);assert.equal(summary.historyReview,1);assert.equal(summary.pendingReview,1);
 assert.ok(api.calls.every(c=>c.method==='GET'));
 for(const blocked of [mock({missingCheckpoint:true}),mock({corruptCheckpoint:true})]){
   await assert.rejects(runAutomaticDriverRegister({...args,transport:blocked.transport}));
   assert.ok(blocked.calls.every(c=>c.method==='GET'));
 }
});
test('a late role removal or changed guild membership after preflight stops the register POST',async()=>{
 const args={token:'dummy-test-token',now:NOW,clock:()=>NOW,secret:SECRET,channelId:HR,mode:'live',authorization:'confirmed'};
 for(const blocked of [mock({lateGrantConflict:true}),mock({lateGuildJoin:true})]){
   await assert.rejects(runAutomaticDriverRegister({...args,transport:blocked.transport}),/history changed|role no longer verified/);
   assert.ok(blocked.calls.every(c=>c.method==='GET'));
 }
});
test('first-grant history guard excludes older grants, observed prior or interrupted membership, accepts only the new exact proven grant',()=>{
 const entry={userId:A,joinedAt:new Date(postBaseline)};
 const baseline=advanceCheckpoint({records:new Map(),members:[member(B)],audit:{complete:true,entries:[]},
    roleId:DRIVER_ROLE_ID,now:new Date('2026-12-19T18:36:00Z')});
 const state=advanceCheckpoint({prior:baseline,records:new Map(),members:[member(A),member(B)],
    audit:{complete:true,entries:[event(A,postBaseline)]},roleId:DRIVER_ROLE_ID,now:NOW});
 assert.equal(firstGrantAllowedByHistory(entry,state),true);
 assert.equal(firstGrantAllowedByHistory(entry,{...state,initializedAt:'2026-12-19T18:41:00.000Z'}),false);
 const a=state.rows.find(r=>r.id===A);
 for(const bad of [{...a,original:'2024-01-02T00:00:00.000Z'},{...a,events:[{id:snowflake(prior),active:true,at:prior},...a.events]},
   {...a,observations:[{status:'active',at:'2026-12-19T18:37:00.000Z',joinedAt:member(A).joined_at},...a.observations]},
   {...a,observations:[{status:'absent',at:'2026-12-19T18:50:00.000Z',joinedAt:null},...a.observations]}]){
   assert.equal(firstGrantAllowedByHistory(entry,{...state,rows:state.rows.map(r=>r.id===A?bad:r)}),false);
 }
});
