'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {GUILD_ID}=require('../driver-register-completeness');
const {DRIVER_ROLE_ID}=require('../driver-welcome-register-review');
const {planTrialReview,verifyHrDestination,runDriverTrialReview,HR_CHANNEL_ID,APPROVED_HR_SERVICE_BOT_ID,sealTrialEvidence,openTrialEvidence}=require('../driver-trial-review');
const TRIAL='100000000000000001',BOT_ROLE='100000000000000002',HR='100000000000000003',OUT='100000000000000004';
const BOT='100000000000000005',OWNER='100000000000000006',A='100000000000000007',B='100000000000000008',
 C='100000000000000009',D='100000000000000010',E='100000000000000011',HUMAN='100000000000000012';
const state=()=>({version:3,initializedAt:null,updatedAt:null,notified:[]});
const now=new Date('2026-12-19T20:00:00Z'),join='2026-11-01T00:00:00Z';
const member=(id,roles,bot=false)=>({user:{id,bot},roles,joined_at:join});
const role=(id,name,permissions='0',tags)=>({id,name,permissions,...(tags?{tags}:{})});
const roles=[role(GUILD_ID,'@everyone'),role(TRIAL,'Kings Trial'),role(DRIVER_ROLE_ID,'Kings Driver'),
 role(BOT_ROLE,'Kings bot','8',{bot_id:BOT}),role(HR,'Head of HR'),role(OUT,'Director')];
const members=[member(BOT,[BOT_ROLE],true),member(OWNER,[]),member(HUMAN,[HR]),member(A,[TRIAL]),
 member(B,[TRIAL]),member(C,[TRIAL,DRIVER_ROLE_ID]),member(D,[TRIAL]),member(E,[DRIVER_ROLE_ID])];
const sf=iso=>String((BigInt(Date.parse(iso))-1420070400000n)<<22n);
const event=(id,iso,key)=>({id:sf(iso),target_id:id,action_type:25,changes:[{key,new_value:[{id:TRIAL}]}]});
const entries=[
 event(A,'2026-12-11T19:00:00Z','$add'),
 event(B,'2026-12-10T00:00:00Z','$add'),
 event(B,'2026-12-12T00:00:00Z','$remove'),
 event(B,'2026-12-17T00:00:00Z','$add'),
 event(C,'2026-12-10T01:00:00Z','$add')
].sort((a,b)=>BigInt(a.id)>BigInt(b.id)?-1:1);
const channel={id:HR_CHANNEL_ID,guild_id:GUILD_ID,type:0,permission_overwrites:[
 {id:GUILD_ID,type:0,allow:'0',deny:'1024'},
 {id:HR,type:0,allow:'1024',deny:'0'}
]};
const keyFor=(id,date)=>crypto.createHash('sha256').update(id+'|'+date).digest('hex');
test('verified Trial role, seven exact days, regrant resets Trial; Driver+Trial excluded; missing evidence never guessed',()=>{
 const rows=planTrialReview({roles,members,audit:{entries,complete:true},now});
 assert.deepEqual(rows.map(x=>[x.discordId,x.status]),[[A,'due'],[B,'in-progress'],[D,'unverified']]);
 assert.equal(rows[2].grantedAt,null);
 assert.equal(rows[1].grantedAt,'2026-12-17T00:00:00.000Z');
 assert.throws(()=>planTrialReview({roles,members,audit:{entries,complete:false},now}),/Verified membership batch/);
 assert.throws(()=>planTrialReview({roles:[...roles,role('100000000000000099','Kings Trial')],members,audit:{entries,complete:true},now}),/ambiguous/);
 const boundary=planTrialReview({roles,members,audit:{entries:[event(A,'2026-12-12T20:00:00Z','$add')],complete:true},now});
 assert.equal(boundary.find(x=>x.discordId===A).status,'due');
 const recent=planTrialReview({roles,members,audit:{entries:[event(A,'2026-12-19T19:59:30Z','$add')],complete:true},now});
 assert.equal(recent.find(x=>x.discordId===A).status,'settling');
});
test('private HR destination rejects unrelated view-role, direct member and effective admin grants',()=>{
 const ctx={channel,roles,members,botId:BOT,ownerId:OWNER};
 assert.equal(verifyHrDestination(ctx),true);
 assert.throws(()=>verifyHrDestination({...ctx,channel:{...channel,permission_overwrites:[...channel.permission_overwrites,{id:OUT,type:0,allow:'1024',deny:'0'}]}}),/unapproved role/);
 assert.throws(()=>verifyHrDestination({...ctx,channel:{...channel,permission_overwrites:[...channel.permission_overwrites,{id:A,type:1,allow:'1024',deny:'0'}]}}),/unapproved member/);
 assert.throws(()=>verifyHrDestination({...ctx,roles:roles.map(r=>r.id===OUT?{...r,permissions:'8'}:r),members:members.map(m=>m.user.id===A?{...m,roles:[TRIAL,OUT]}:m)}),/Administrator accounts \(human=1, other bots=0\)/);
 const otherBot=member('100000000000000090',[BOT_ROLE],true);
 assert.throws(()=>verifyHrDestination({...ctx,members:[...members,otherBot]}),/Administrator accounts \(human=0, other bots=1\)/);
});
function fixture({messages=[],currentMembers=members}={}){
 const calls=[],writes=[];let counter=100000000000000100n;
 const json=x=>new Response(JSON.stringify(x),{status:200});
 const transport=async(url,o)=>{
  const p=url.replace('https://discord.com/api/v10',''),method=o.method;
  calls.push({p,method});
  if(p==='/users/@me')return json({id:BOT,bot:true});
  if(p==='/guilds/'+GUILD_ID)return json({id:GUILD_ID,owner_id:OWNER});
  if(p==='/guilds/'+GUILD_ID+'/roles')return json(roles);
  if(p.startsWith('/guilds/'+GUILD_ID+'/members?'))return json(currentMembers);
  if(p.startsWith('/guilds/'+GUILD_ID+'/audit-logs?'))return json({audit_log_entries:entries});
  if(p==='/channels/'+HR_CHANNEL_ID)return json(channel);
  if(p==='/channels/'+HR_CHANNEL_ID+'/messages?limit=100')return json(messages);
  if(p.startsWith('/guilds/'+GUILD_ID+'/members/'))return json(currentMembers.find(m=>m.user.id===p.split('/').at(-1)));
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
test('preview reads real-shaped Discord sources, sends nothing and leaves history intact',async()=>{
 const f=fixture(),s=state();let saved=0,source=null;
 const r=await runDriverTrialReview({token:'test',state:s,saveState:()=>saved++,keyFor,transport:f.transport,now,onSourceSummary:summary=>{source=summary;}});
 assert.equal(source.trialOnly,3);assert.equal(source.due,1);
 assert.equal(r.trialOnly,3);assert.equal(r.due,1);assert.equal(r.unverified,1);assert.equal(r.pending,2);
 assert.equal(saved,0);assert.ok(f.calls.every(c=>c.method==='GET'&&!c.p.includes('truckersmp')));
});
test('live notice only for due and unknown Trial, exact readback, repeat is idempotent and can recover state after failed commit',async()=>{
 const f=fixture(),s=state();let saved=0;
 const opt={token:'test',state:s,mode:'live',saveState:()=>saved++,keyFor,transport:f.transport,now};
 const r=await runDriverTrialReview(opt);
 assert.equal(r.sent,2);assert.equal(saved,3);assert.equal(s.notified.length,2);
 assert.ok(f.writes.some(m=>m.content.includes('7 Days Reached')));
 assert.ok(f.writes.some(m=>m.content.includes('Start Date Needs Verification')));
 assert.ok(f.writes.every(m=>!m.content.includes(C)&&!m.content.includes(B)&&m.content.includes('No roles are changed automatically')));
 assert.equal((await runDriverTrialReview(opt)).sent,0);assert.equal(f.writes.length,2);
 const recovered=await runDriverTrialReview({...opt,state:state()});
 assert.equal(recovered.recovered,2);assert.equal(f.writes.length,2);
 assert.ok(f.calls.every(c=>c.method==='GET'||(c.method==='POST'&&c.p==='/channels/'+HR_CHANNEL_ID+'/messages')));
});

test('only the pinned service bot identity is trusted, not lookalikes or humans',()=>{
 const serviceRole='100000000000000099';
 const extra=role(serviceRole,'Service integration','8',{bot_id:APPROVED_HR_SERVICE_BOT_ID});
 const service={...member(APPROVED_HR_SERVICE_BOT_ID,[serviceRole],true),user:{id:APPROVED_HR_SERVICE_BOT_ID,bot:true,username:'Different username'}};
 const grant={...channel,permission_overwrites:[...channel.permission_overwrites,{id:serviceRole,type:0,allow:'1024',deny:'0'},{id:APPROVED_HR_SERVICE_BOT_ID,type:1,allow:'1024',deny:'0'}]};
 const ctx={channel:grant,roles:[...roles,extra],members:[...members,service],botId:BOT,ownerId:OWNER};
 assert.equal(verifyHrDestination(ctx),true);
 const impersonator={...member('100000000000000091',[serviceRole],true),user:{id:'100000000000000091',bot:true,username:'GalaxyBot'}};
 assert.throws(()=>verifyHrDestination({...ctx,members:[...ctx.members,impersonator]}),/other bots=1/);
 assert.throws(()=>verifyHrDestination({...ctx,members:[...members,{...service,user:{...service.user,bot:false}}]}),/unapproved role/);
 assert.throws(()=>verifyHrDestination({...ctx,members:[...members]}),/unapproved role/);
 assert.throws(()=>verifyHrDestination({...ctx,members:ctx.members.map(m=>m.user.id===A?member(A,[serviceRole]):m)}),/human=1, other bots=0/);
});


test('confirmed Driver Trial evidence survives audit retention only with overlapping history and same server membership',async()=>{
 const f=fixture(),s=state();
 const opt={token:'test',state:s,mode:'live',saveState:()=>{},keyFor,transport:f.transport,now};
 await runDriverTrialReview(opt);
 const evidence=s.trialEvidence;
 assert.equal(evidence.active.length,2);
 // A's grant ages out; the current window still overlaps the last observation.
 const later=new Date('2027-01-25T20:00:00Z');
 const plan=(extra={})=>planTrialReview({roles,members,audit:{entries:[],complete:true},now:later,evidence,keyFor,...extra});
 const row=plan().find(x=>x.discordId===A);
 assert.equal(row.status,'due');
 assert.equal(row.grantedAt,'2026-12-11T19:00:00.000Z');
 assert.equal(plan({now:new Date('2027-03-20T00:00:00Z')}).find(x=>x.discordId===A).status,'unverified');
 assert.equal(plan({members:members.map(m=>m.user.id===A?{...m,joined_at:'2027-01-01T00:00:00Z'}:m)}).find(x=>x.discordId===A).status,'unverified');
 assert.equal(plan({now,audit:{entries:[],complete:true}}).find(x=>x.discordId===A).status,'unverified','missing in-window grant cannot be assumed');
 const laterEvents=[event(A,'2027-01-23T00:00:00Z','$remove'),event(A,'2027-01-24T00:00:00Z','$add')];
 assert.equal(plan({audit:{entries:laterEvents,complete:true}}).find(x=>x.discordId===A).status,'in-progress');
 assert.throws(()=>plan({evidence:{...evidence,roleId:'100000000000000099'}}),/identity changed/);
 const key=Buffer.alloc(32,7),sealed=sealTrialEvidence(evidence,key);
 assert.equal(JSON.stringify(sealed).includes('2026-12-11'),false);
 assert.equal(JSON.stringify(sealed).includes(A),false);
 assert.deepEqual(openTrialEvidence(sealed,key),evidence);
 assert.throws(()=>openTrialEvidence(sealed,Buffer.alloc(32,8)),/refusing to reset/);
 const tampered={...sealed,authTag:Buffer.alloc(16,0).toString('base64')};
 assert.throws(()=>openTrialEvidence(tampered,key),/refusing to reset/);
});
test('Driver Trial role removal or regrant during review aborts before notice POST',async()=>{
 const f=fixture(),s=state();let auditLookups=0;
 const opt={token:'test',state:s,mode:'live',saveState:()=>{},keyFor,now,transport:async(url,o)=>{
  if(url.includes('/audit-logs?')&&++auditLookups===2){
   return new Response(JSON.stringify({audit_log_entries:[event(A,'2026-12-19T20:00:01Z','$remove')]}),{status:200});
  }
  return f.transport(url,o);
 }};
 await assert.rejects(runDriverTrialReview(opt),/role evidence changed during review/);
 assert.equal(f.writes.length,0);
});
test('same-day unchanged Driver Trial observations avoid redundant persistence',async()=>{
 const f=fixture(),s=state();let saves=0;
 const opt={token:'test',state:s,mode:'live',saveState:()=>saves++,keyFor,now,transport:f.transport};
 await runDriverTrialReview(opt); assert.equal(saves,3);
 await runDriverTrialReview({...opt,now:new Date(now.getTime()+60000)});
 assert.equal(saves,3);
});
test('existing probation state preserves legacy dedupe keys and persists only authenticated Trial evidence',async()=>{
 const {sandbox}=require('./sandbox.cjs');
 const legacy={...state(),initializedAt:'2026-09-18T00:00:00.000Z',updatedAt:'2026-09-18T00:00:00.000Z',
  notified:[{key:'a'.repeat(64),notifiedAt:null}]};
 const f=fixture(),s=structuredClone(legacy);
 await runDriverTrialReview({token:'test',state:s,mode:'live',saveState:()=>{},keyFor,transport:f.transport,now});
 const ctx=sandbox('probation.js',{files:{'data/probation-state.json':JSON.stringify(legacy)}});
 assert.equal(ctx.run('loadState().notified[0].key'),legacy.notified[0].key);
 ctx.run('saveState('+JSON.stringify(s)+')');
 const persisted=ctx.files.get('data/probation-state.json');
 assert.equal(JSON.parse(persisted).trialEvidence.encrypted,true);
 assert.equal(persisted.includes('2026-12-11T19:00:00.000Z'),false);
 assert.equal(persisted.includes(A),false);
 assert.equal(ctx.run('JSON.stringify(loadState().trialEvidence)'),JSON.stringify(s.trialEvidence));
 assert.equal(ctx.run('loadState().notified[0].key'),legacy.notified[0].key);
 const invalid=JSON.parse(persisted); invalid.trialEvidence.authTag=Buffer.alloc(16,0).toString('base64');
 const corrupt=sandbox('probation.js',{files:{'data/probation-state.json':JSON.stringify(invalid)}});
 assert.throws(()=>corrupt.run('loadState()'),/refusing to reset/);
});
