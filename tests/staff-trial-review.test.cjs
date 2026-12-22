'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {GUILD_ID}=require('../driver-register-completeness');
const {HR_CHANNEL_ID,APPROVED_HR_SERVICE_BOT_ID}=require('../driver-trial-review');
const {staffTrialRole,planStaffTrialReview,runStaffTrialReview,makeKey,emptyState,encryptState,decryptState}=require('../staff-trial-review');
const {HIERARCHY,STAFF_HIERARCHY_ROLE_IDS}=require('../kings-staff-role-source');
const id=n=>STAFF_HIERARCHY_ROLE_IDS[HIERARCHY[n-21]]||String(100000000000000000n+BigInt(n));
const TRIAL=id(1),BOT=id(2),OWNER=id(3),HR=id(4),BOTROLE=id(5),SERVICE=id(6),A=id(7),B=id(8),C=id(9),D=id(10),E=id(11),F=id(12),HRPERSON=id(13);
const STAFF=id(25),LEAD=id(21);
const role=(id,name,permissions='0',tags)=>({id,name,permissions,...(tags?{tags}:{})});
const roles=[role(GUILD_ID,'@everyone'),role(TRIAL,'Trial Staff'),role(BOTROLE,'Automation','8',{bot_id:BOT}),
 role(HR,'Head of HR'),role(SERVICE,'GalaxyBot','8',{bot_id:APPROVED_HR_SERVICE_BOT_ID}),
 ...['Leadership','Management','Director','Team Lead','Staff'].map((name,i)=>role(id(21+i),name))];
const now=new Date('2026-12-20T04:00:00Z'),join='2026-10-25T00:00:00.000Z';
const member=(id,roles,bot=false)=>({user:{id,bot},roles,joined_at:join});
const members=[member(BOT,[BOTROLE],true),member(OWNER,[]),member(HRPERSON,[HR]),
 member(APPROVED_HR_SERVICE_BOT_ID,[SERVICE],true),member(A,[STAFF,TRIAL]),member(B,[TRIAL]),member(C,[TRIAL]),
 member(D,[TRIAL,LEAD]),member(E,[STAFF]),member(F,[TRIAL],true)];
const sf=iso=>String((BigInt(Date.parse(iso))-1420070400000n)<<22n);
const event=(target_id,iso,key='$add')=>({id:sf(iso),target_id,action_type:25,changes:[{key,new_value:[{id:TRIAL}]}]});
const ordered=arr=>[...arr].sort((a,b)=>BigInt(a.id)>BigInt(b.id)?-1:1);
const entries=ordered([event(A,'2026-12-06T04:00:00Z'),event(B,'2026-11-24T05:00:00Z'),event(B,'2026-12-16T03:01:00Z','$remove'),event(B,'2026-12-16T03:02:00Z'),event(D,'2026-12-05T05:00:00Z')]);
const channel={id:HR_CHANNEL_ID,guild_id:GUILD_ID,type:0,permission_overwrites:[{id:GUILD_ID,type:0,allow:'0',deny:'1024'},{id:HR,type:0,allow:'1024',deny:'0'}]};
const secret='test'.repeat(12),keyFor=v=>makeKey(secret,v);
const plan=(opts={})=>planStaffTrialReview({roles,members,audit:{entries,complete:true},state:emptyState(),keyFor,now,...opts});
test('Staff Trial verified at exact 14 days; current role, regrant, unknown dates, higher-tier conflict and bots handled separately',()=>{
  const result=plan();
  assert.deepEqual(result.rows.map(r=>[r.discordId,r.status]),[[A,'due'],[B,'in-progress'],[C,'unverified'],[D,'conflict']]);
  assert.equal(result.rows.find(r=>r.discordId===C).grantedAt,null);
  assert.equal(result.rows.find(r=>r.discordId===B).grantedAt,'2026-12-16T03:02:00.000Z');
  assert.equal(result.rows.find(r=>r.discordId===A).grantedAt,'2026-12-06T04:00:00.000Z');
  assert.throws(()=>plan({audit:{entries,complete:false}}),/Verified membership batch/);
  assert.throws(()=>plan({roles:[...roles,role(id(99),'| Trial Staff')]}),/ambiguous/);
});
test('only proven active grant survives retention when audit window overlaps; gaps, repeated grants and rejoin cannot invent a date',()=>{
 const first=plan();
 const state={version:1,roleId:TRIAL,active:first.active,notified:[]};
 const later=new Date('2027-01-20T04:00:00Z');
 const p=plan({state,now:later,audit:{entries:[],complete:true}});
 assert.equal(p.rows.find(r=>r.discordId===A).status,'due');
 assert.equal(p.rows.find(r=>r.discordId===A).grantedAt,'2026-12-06T04:00:00.000Z');
 const gap=plan({state,now:new Date('2027-03-20T04:00:00Z'),audit:{entries:[],complete:true}});
 assert.equal(gap.rows.find(r=>r.discordId===A).status,'unverified');
 const repeated=plan({state,audit:{entries:ordered([...entries,event(A,'2026-12-19T13:00:00Z')]),complete:true}});
 assert.equal(repeated.rows.find(r=>r.discordId===A).status,'unverified');
 const rejoined=plan({state,members:members.map(m=>m.user.id===A?{...m,joined_at:'2026-12-15T00:00:00Z'}:m),audit:{entries:[],complete:true}});
 assert.equal(rejoined.rows.find(r=>r.discordId===A).grantedAt,null);
 assert.throws(()=>plan({state:{...state,roleId:id(99)}}),/identity changed/);
});
test('encrypted state authenticates previous evidence; no raw identity or role-grant date in serialized envelope',()=>{
 const state={version:1,roleId:TRIAL,active:plan().active,notified:[]},envelope=encryptState(state,secret);
 assert.equal(JSON.stringify(envelope).includes(A),false);
 assert.equal(JSON.stringify(envelope).includes('2026-12-06'),false);
 assert.deepEqual(decryptState(envelope,secret),state);
 assert.throws(()=>decryptState(envelope,'x'.repeat(32)),/refusing to reset/);
});
function fixture({messages=[],roster=members,roleList=roles,channelInfo=channel,audit=entries}={}){
 const calls=[],writes=[];let counter=100000000000000100n;
 const json=x=>new Response(JSON.stringify(x),{status:200});
 const transport=async(url,o)=>{
  const p=url.replace('https://discord.com/api/v10',''),method=o.method;calls.push({p,method});
  if(p==='/users/@me')return json({id:BOT,bot:true});
  if(p==='/guilds/'+GUILD_ID)return json({id:GUILD_ID,owner_id:OWNER});
  if(p==='/guilds/'+GUILD_ID+'/roles')return json(roleList);
  if(p.startsWith('/guilds/'+GUILD_ID+'/members?'))return json(roster);
  if(p.startsWith('/guilds/'+GUILD_ID+'/audit-logs?'))return json({audit_log_entries:audit});
  if(p==='/channels/'+HR_CHANNEL_ID)return json(channelInfo);
  if(p==='/channels/'+HR_CHANNEL_ID+'/messages?limit=100')return json(messages);
  if(p.startsWith('/guilds/'+GUILD_ID+'/members/'))return json(roster.find(m=>m.user.id===p.split('/').at(-1)));
  if(p==='/channels/'+HR_CHANNEL_ID+'/messages'&&method==='POST'){
   const body=JSON.parse(o.body);assert.deepEqual(body.allowed_mentions,{parse:[]});assert.equal(body.enforce_nonce,true);
   const msg={id:String(counter++),content:body.content,author:{id:BOT,bot:true},channel_id:HR_CHANNEL_ID};
   messages.unshift(msg);writes.push(msg);return json(msg);
  }
  if(p.startsWith('/channels/'+HR_CHANNEL_ID+'/messages/'))return json(messages.find(m=>m.id===p.split('/').at(-1)));
  throw Error('Unexpected mocked route');
 };
 return {transport,calls,writes,messages};
}
test('preview is read-only, no role source returns unknown rather than invented zero',async()=>{
 const f=fixture(),state=emptyState();let saves=0;
 const opt={token:'test',state,keyFor,saveState:()=>saves++,now,transport:f.transport};
 const r=await runStaffTrialReview(opt);
 assert.equal(r.trialMembers,4);assert.equal(r.due,1);assert.equal(r.unverified,1);assert.equal(r.conflict,1);
 assert.equal(r.deliveryGate,'verified');assert.equal(saves,0);assert.ok(f.calls.every(c=>c.method==='GET'));
 const missing=fixture({roleList:roles.filter(r=>r.id!==TRIAL),roster:members.filter(m=>!m.roles.includes(TRIAL))});
 const m=await runStaffTrialReview({...opt,transport:missing.transport});
 assert.equal(m.roleStatus,'missing');assert.equal(m.trialMembers,null);assert.equal(saves,0);
});
test('live notices are private, mention-free, exact readback, once per grant and recoverable after failed push',async()=>{
 const f=fixture(),state=emptyState();let saves=0;
 const opt={token:'test',state,keyFor,saveState:()=>saves++,now,mode:'live',transport:f.transport};
 const r=await runStaffTrialReview(opt);
 assert.equal(r.sent,3);assert.equal(state.notified.length,3);assert.equal(saves,4);
 assert.ok(f.writes.some(m=>m.content.includes('14 Days Reached')));
 assert.ok(f.writes.some(m=>m.content.includes('Start Date Needs Verification')));
 assert.ok(f.writes.some(m=>m.content.includes('Role Combination Needs Review')));
 assert.ok(f.writes.every(m=>!m.content.includes(B)&&!m.content.includes(F)&&m.content.includes('no automatic role change')));
 assert.equal((await runStaffTrialReview(opt)).sent,0);assert.equal(f.writes.length,3);
 assert.equal((await runStaffTrialReview({...opt,state:emptyState()})).recovered,3);
 assert.equal(f.writes.length,3);
 assert.ok(f.calls.every(c=>c.method==='GET'||(c.method==='POST'&&c.p==='/channels/'+HR_CHANNEL_ID+'/messages')));
});
test('unauthorized HR viewer blocks notices and persistence; prior GalaxyBot exemption does not authorize other bots',async()=>{
 const f=fixture({channelInfo:{...channel,permission_overwrites:[...channel.permission_overwrites,{id:STAFF,type:0,allow:'1024',deny:'0'}]}});
 let saves=0;
 await assert.rejects(runStaffTrialReview({token:'test',state:emptyState(),keyFor,saveState:()=>saves++,now,mode:'live',transport:f.transport}),/unapproved role/);
 assert.equal(saves,0);assert.equal(f.writes.length,0);
});
test('Staff Management keeps Trial independent of TMP and persists only encrypted journal plus aggregate summary',()=>{
 const workflow=require('node:fs').readFileSync(require('node:path').join(__dirname,'../.github/workflows/staff-management.yml'),'utf8');
 assert.match(workflow,/id: staff_trial_review\n\s+if: always\(\) && !cancelled\(\)/);
 assert.match(workflow,/STAFF_TRIAL_MODE: 'live'/);
 assert.match(workflow,/data\/staff-trial-review\.json data\/staff-trial-review-summary\.json/);
});

test('role removal or regrant during notice review aborts before POST even if current role still present',async()=>{
 const f=fixture();let lookup=0;
 const opt={token:'test',state:emptyState(),keyFor,saveState:()=>{},now,mode:'live',transport:async(url,o)=>{
  if(url.includes('/audit-logs?')&&++lookup===2){
    return new Response(JSON.stringify({audit_log_entries:[event(A,'2026-12-20T04:00:01Z','$remove')]}),{status:200});
  }
  return f.transport(url,o);
 }};
 await assert.rejects(runStaffTrialReview(opt),/role evidence changed during review/);
 assert.equal(f.writes.length,0);
});

test('CEO-confirmed Trial Staff role is authoritative and distinct from Kings Trial driver role',()=>{
 const driver=role(id(99),'| Kings Trial');
 assert.equal(staffTrialRole([driver,role(TRIAL,'Trial Staff')]).id,TRIAL);
 assert.equal(staffTrialRole([driver]),null);
 assert.equal(staffTrialRole([role(id(98),'Staff Trial'),role(id(97),'Kings Staff Trial'),driver]),null);
 assert.throws(()=>staffTrialRole([role(TRIAL,'Trial Staff'),role(id(98),'│ Trial Staff')]),/ambiguous/);
});
