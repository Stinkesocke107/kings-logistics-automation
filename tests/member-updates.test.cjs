'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {snapshot,classify,plans,payload,encrypt,decrypt,sync,auditMemberReceipts,GUILD,CHANNEL,WAIT,STAFF_ROLE_ID}=require('../member-updates');
const {DRIVER_ROLE_ID}=require('../driver-welcome-register-review');
const {HIERARCHY,STAFF_HIERARCHY_ROLE_IDS,EXTERNAL_STAFF_ROLE_IDS}=require('../kings-staff-role-source');
const id=n=>STAFF_HIERARCHY_ROLE_IDS[HIERARCHY[n-1]]||String(100000000000000000n+BigInt(n));
const STAFF=STAFF_ROLE_ID,LEAD=id(4),HR=id(6),RECRUITER=id(7),EVENTS=id(8),COORD=id(9),TRIAL=id(10),ASSET=id(11),BOT=id(98),A=id(99),B=id(97);
const names=['Leadership','Management','Director','Team Lead','Staff','Human Resources','Recruiter','Events','Event Coordinator','Kings Trial','Staff Access'];
const roles=[{id:GUILD,name:'@everyone',permissions:'0'},{id:DRIVER_ROLE_ID,name:'| Kings Driver',permissions:'0'},
 ...names.map((name,i)=>({name,id:i===4?STAFF: id(i+1),permissions:'0'})),{id:id(90),name:'Bot',permissions:'84992'}];
const member=(id,roles=[])=>({user:{id,bot:id===BOT,username:'SYNTHETIC'},roles});
const roster=(a,b=[])=>[member(A,a),member(B,b),member(BOT,[id(90)])];
const view=(a,b=[])=>snapshot(roles,roster(a,b));
const state=(a,b=[])=>({schema:'discord-member-updates-v1',updatedAt:new Date(Date.now()-60000).toISOString(),signature:view(a,b).signature,rows:[...view(a,b).rows]});
const changes=(a,b)=>plans(state(a),view(b),view(b)).events;
test('only actual main Driver and Staff roles determine public membership',()=>{
 assert.equal(changes([], [TRIAL]).length,0);
 assert.equal(changes([TRIAL],[DRIVER_ROLE_ID])[0].type,'driver-welcome');
 assert.equal(changes([], [STAFF,RECRUITER])[0].type,'staff-welcome');
 assert.equal(changes([], [LEAD,RECRUITER]).length,0);
 assert.equal(changes([DRIVER_ROLE_ID,STAFF,RECRUITER],[DRIVER_ROLE_ID])[0].type,'staff-left');
 assert.equal(changes([DRIVER_ROLE_ID,STAFF,RECRUITER],[STAFF,RECRUITER])[0].type,'driver-left');
 assert.equal(changes([DRIVER_ROLE_ID,STAFF,RECRUITER],[])[0].type,'combined-left');
 assert.equal(changes([], [DRIVER_ROLE_ID,STAFF,RECRUITER])[0].type,'combined-welcome');
});
test('staff welcome waits for a position; corrections and changing second observations are held',()=>{
 assert.equal(plans(state([]),view([STAFF]),view([STAFF])).deferred,1);
 assert.equal(plans(state([]),view([STAFF,RECRUITER]),view([])).events.length,0);
 assert.equal(plans(state([]),view([STAFF,RECRUITER]),view([STAFF,COORD])).events.length,0);
 assert.equal(plans(state([]),view([]),view([DRIVER_ROLE_ID])).events.length,0);
 assert.equal(plans(state([]),view([STAFF,RECRUITER]),view([STAFF,RECRUITER])).events.length,1);
});
test('promotion, neutral demotion, department switch, additional and removed position are one event',()=>{
 assert.equal(changes([STAFF,RECRUITER],[STAFF,LEAD,RECRUITER])[0].type,'promotion');
 assert.equal(changes([STAFF,LEAD,RECRUITER],[STAFF,RECRUITER])[0].type,'position');
 assert.equal(changes([STAFF,HR,RECRUITER],[STAFF,EVENTS,COORD])[0].type,'department');
 assert.equal(changes([STAFF,RECRUITER],[STAFF,RECRUITER,COORD])[0].type,'additional');
 assert.equal(changes([STAFF,RECRUITER,COORD],[STAFF,RECRUITER])[0].type,'position');
 assert.equal(changes([STAFF,RECRUITER],[STAFF,RECRUITER,ASSET]).length,0);
});
test('embeds identify the one person and roles without pinging entire roles or displaying a ban reason',()=>{
 const e=changes([DRIVER_ROLE_ID,STAFF,RECRUITER],[])[0];
 const p=payload(e,DRIVER_ROLE_ID,'12345678901234567890123456789012',new Date().toISOString());
 assert.equal(p.content,'<@'+A+'>');assert.deepEqual(p.allowed_mentions,{parse:[],users:[A],roles:[]});
 assert.equal(p.embeds[0].title,'Kings Logistics Departure');
 assert.deepEqual(p.embeds[0].fields,[{name:'Previous roles',value:'<@&'+DRIVER_ROLE_ID+'>\n<@&'+RECRUITER+'>',inline:false}]);
 assert.equal(p.embeds[0].color,0x182DFF);assert.equal(p.embeds[0].image,undefined);
 assert.doesNotMatch(JSON.stringify(p),/ban|kick|fired|dismissal/i);
});
test('same ID role rename does not generate a personnel event; authority replacement blocked',()=>{
 const old=state([STAFF,RECRUITER]);
 const r=roles.map(x=>x.id===RECRUITER?{...x,name:'Media Designer'}:x);
 const changed=snapshot(r,roster([STAFF,RECRUITER]));
 assert.equal(plans(old,changed,changed).events.length,0);
 assert.throws(()=>plans({...old,signature:'wrong'},changed,changed),/authority roles changed/);
});
test('member snapshot is authenticated and encrypted; wrong key or corrupt state fails closed',()=>{
 const old=state([STAFF,RECRUITER]);const key='x'.repeat(32);
 const encrypted=encrypt(old,key);assert.ok(!JSON.stringify(encrypted).includes(A));
 assert.deepEqual(decrypt(encrypted,key),old);
 assert.throws(()=>decrypt(encrypted,'y'.repeat(32)));
 assert.throws(()=>decrypt(encrypt({...old,rows:[[A,{driver:false,staff:false}]]},key),key));
});
const snow=()=>String((BigInt(Date.now()-1420070400000)<<22n)+1n);
function fixture(initial){
 let current=initial,stored=null,posts=0,waits=0,history=[],failReadback=false,failSave=false;
 const get=async p=>{
  if(p.endsWith('/roles'))return roles;
  if(p.includes('/members?'))return current;
  if(p==='/channels/'+CHANNEL)return {id:CHANNEL,guild_id:GUILD,type:0,name:'👥︱member-updates',permission_overwrites:[]};
  if(p==='/users/@me')return {id:BOT,bot:true};
  if(p.includes('/messages?'))return history;
  if(p.includes('/messages/')){
   if(failReadback)throw Error('simulated lost readback');
   return history.find(m=>p.endsWith('/'+m.id));
  }
  throw Error('unexpected GET');
 };
 const post=async(p,body)=>{
  assert.equal(p,'/channels/'+CHANNEL+'/messages');
  posts++;const message={id:snow(),channel_id:CHANNEL,author:{id:BOT},content:body.content,
    embeds:body.embeds,mentions:[{id:A}],mention_everyone:false,mention_roles:[]};
  history.unshift(message);return message;
 };
 const run=()=>sync({get,post,key:'x'.repeat(32),load:()=>stored,save:s=>{if(failSave)throw Error('simulated lost state save');stored=s;},wait:async ms=>{assert.equal(ms,WAIT);waits++;}});
 return {run,get,set:v=>{current=v;},counts:()=>({posts,waits}),getState:()=>stored,fail:v=>{failReadback=v;},failSave:v=>{failSave=v;},history};
}
test('initial baseline never backfills and one stable change posts once with readback',async()=>{
 const f=fixture(roster([DRIVER_ROLE_ID]));
 assert.deepEqual(await f.run(),{baseline:true,events:0,deferred:0});
 f.set(roster([DRIVER_ROLE_ID,STAFF,RECRUITER]));
 assert.equal((await f.run()).events,1);
 const after=f.getState().publicationReceipts;
 assert.equal(after.length,1);
 assert.equal((await f.run()).events,0);
 assert.deepEqual(f.getState().publicationReceipts,after);
 assert.deepEqual(f.counts(),{posts:1,waits:1});
});
test('retries recover bot-owned message without a duplicate after a lost readback',async()=>{
 const f=fixture(roster([DRIVER_ROLE_ID]));
 await f.run();const before=f.getState();f.set(roster([DRIVER_ROLE_ID,STAFF,RECRUITER]));
 // Ensure Discord's time-based history cursor is strictly after baseline.
 await new Promise(r=>setTimeout(r,5));
 f.fail(true);await assert.rejects(f.run(),/lost readback/);
 assert.equal(f.getState(),before);f.fail(false);
 assert.equal((await f.run()).events,1);assert.equal(f.counts().posts,1);
 assert.equal(f.getState().publicationReceipts.length,1);
});
test('real Member Update receipt is saved only with the verified baseline, survives encryption and is privately rechecked',async()=>{
 const f=fixture(roster([DRIVER_ROLE_ID])),key='x'.repeat(32);
 await f.run();const before=f.getState();
 // Simulate an existing pre-receipt journal: do not infer historical posts.
 delete before.publicationReceipts;
 assert.deepEqual(await auditMemberReceipts({get:()=>{throw Error('unexpected GET');},key,state:before}),
  {status:'NO_RECEIPTS',retained:0,verified:0,unverified:0});
 f.set(roster([DRIVER_ROLE_ID,STAFF,RECRUITER]));
 await new Promise(r=>setTimeout(r,5));
 f.failSave(true);await assert.rejects(f.run(),/lost state save/);
 assert.equal(f.getState(),before);assert.equal(f.counts().posts,1);
 f.failSave(false);assert.equal((await f.run()).events,1);assert.equal(f.counts().posts,1);
 const state=f.getState(),[r]=state.publicationReceipts;
 assert.equal(r.eventType,'staff-welcome');assert.equal(r.channelId,CHANNEL);assert.equal(r.botId,BOT);
 assert.equal(r.messageId,f.history[0].id);assert.match(r.reference,/^[a-f0-9]{32}$/);assert.match(r.digest,/^[a-f0-9]{64}$/);
 assert.ok(!JSON.stringify(r).includes(A));assert.ok(!JSON.stringify(r).includes(RECRUITER));
 assert.ok(!JSON.stringify(r).includes('Congratulations'));
 const container=encrypt(state,key);assert.ok(!JSON.stringify(container).includes(r.messageId));
 assert.deepEqual(decrypt(container,key),state);
 const verify=()=>auditMemberReceipts({get:f.get,key,state});
 assert.deepEqual(await verify(),{status:'VERIFIED_RETAINED_RECEIPTS',retained:1,verified:1,unverified:0});
 const old=f.history[0].embeds[0].description;
 f.history[0].embeds[0].description='changed';
 assert.deepEqual(await verify(),{status:'UNVERIFIED_RECEIPTS',retained:1,verified:0,unverified:1});
 f.history[0].embeds[0].description=old;
 f.history[0].mention_everyone=true;
 assert.equal((await verify()).unverified,1);
 f.history[0].mention_everyone=false;
 assert.equal((await verify()).verified,1);
 f.history.length=0;
 assert.equal((await verify()).unverified,1);assert.equal(f.counts().posts,1);
 for(const receipts of [[r,r],[{...r,digest:'fake'}],[{...r,channelId:'0'}],[{...r,memberId:A}],[{...r,verifiedAt:'bad'}],null]){
  assert.throws(()=>decrypt(encrypt({...state,publicationReceipts:receipts},key),key),/receipt journal invalid/);
 }
});
test('receipt retention is bounded without replacing valid old history or exposing evidence in normal status',async()=>{
 const f=fixture(roster([DRIVER_ROLE_ID]));
 await f.run();const original=f.getState();
 original.publicationReceipts=Array.from({length:256},(_,i)=>({
  reference:i.toString(16).padStart(32,'0'),eventType:'driver-welcome',
  messageId:String(200000000000000000n+BigInt(i)),channelId:CHANNEL,botId:BOT,
  digest:'a'.repeat(64),verifiedAt:original.updatedAt
 }));
 const old=original.publicationReceipts.slice();
 f.set(roster([DRIVER_ROLE_ID,STAFF,RECRUITER]));
 const result=await f.run();
 assert.deepEqual(result,{baseline:false,events:1,deferred:0});
 assert.equal(f.getState().publicationReceipts.length,256);
 assert.deepEqual(f.getState().publicationReceipts.slice(0,255),old.slice(1));
 assert.equal(f.getState().publicationReceipts[255].messageId,f.history[0].id);
});
test('new welcome review accepts only unified Driver welcome, uses actual destination and never a Staff-only welcome',()=>{
 const {parseWelcomeMessage,buildWelcomeRows}=require('../driver-welcome-register-review');
 const date=new Date(Date.now()-10000).toISOString();
 const make=e=>({id:id(101),channel_id:CHANNEL,author:{id:BOT,bot:true},timestamp:date,...payload(e,DRIVER_ROLE_ID,'a'.repeat(32),date)});
 const welcome=make(changes([], [DRIVER_ROLE_ID])[0]);
 const parsed=parseWelcomeMessage(welcome,id(102));
 assert.equal(parsed.discordId,A);assert.equal(parsed.sourceChannelId,CHANNEL);
 assert.match(buildWelcomeRows([{discordId:A,role:'Driver'}],new Map([[A,parsed]]),GUILD,id(103))[0].text,new RegExp(CHANNEL+'/'));
 assert.equal(parseWelcomeMessage(make(changes([], [STAFF,RECRUITER])[0]),id(102)),null);
 assert.equal(parseWelcomeMessage({...welcome,channel_id:id(104)},id(102)),null);
});
test('both legacy workflow publishers delegated while existing statistics scripts remain scheduled',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
 const driver=read('.github/workflows/driver-updates.yml'),staff=read('.github/workflows/staff-management.yml');
 assert.match(driver,/run: node member-updates\.js/);
 assert.match(driver,/KINGS_MEMBER_UPDATES_MODE: 'unified'/);
 assert.match(driver,/run: node driver-updates\.js/);
 assert.match(driver,/data\/member-updates\.json/);
 assert.match(staff,/KINGS_MEMBER_UPDATES_MODE: 'unified'/);
 assert.match(staff,/run: node staff-discord-updates\.js/);
 assert.doesNotMatch(staff,/run: node member-updates\.js/);
 assert.match(read('driver-updates.js'),/if\(events.length && process.env.KINGS_MEMBER_UPDATES_MODE!=='unified'\)/);
 assert.match(read('staff-discord-updates.js'),/KINGS_MEMBER_UPDATES_MODE==='unified'\?\[\]:changes/);
});

test('explicit test delivery uses bot example without any ping and verified role display, one isolated TEST message and exact readback on retry',async()=>{
 const {testDelivery}=require('../member-updates');
 const history=[];let posts=0;const key='x'.repeat(32);
 const baseline=new Date(Date.now()-60000).toISOString();
 const get=async p=>{
   if(p.endsWith('/roles'))return roles;
   if(p.includes('/members?'))return roster([DRIVER_ROLE_ID]);
   if(p==='/channels/'+CHANNEL)return {id:CHANNEL,guild_id:GUILD,type:0,name:'👥︱member-updates',permission_overwrites:[]};
   if(p==='/users/@me')return {id:BOT,bot:true};
   if(p.includes('/messages?'))return history;
   if(p.includes('/messages/'))return history.find(m=>p.endsWith('/'+m.id));
   throw Error('Unexpected read');
 };
 const post=async(p,body)=>{
   assert.equal(p,'/channels/'+CHANNEL+'/messages');
   assert.match(body.content,/TEST ONLY/);
   assert.equal(body.content,"**TEST ONLY — no member roles have changed.**");
   assert.deepEqual(body.allowed_mentions,{parse:[],users:[],roles:[]});
   assert.match(body.embeds[0].title,/^TEST — Staff Promotion/);
   assert.match(body.embeds[0].description,/not a real promotion/);
   assert.match(body.embeds[0].fields[0].value,new RegExp(STAFF));
   assert.match(body.embeds[0].fields[1].value,new RegExp(LEAD));
   assert.equal(body.embeds[0].color,0x182DFF);
   const message={...body,id:snow(),author:{id:BOT},channel_id:CHANNEL,mention_roles:[],mention_everyone:false,mentions:[]};
   posts++;history.push(message);return message;
 };
 const run=()=>testDelivery({get,post,key,testId:'a'.repeat(40),baseline});
 const first=await run();assert.equal(first.recovered,false);assert.equal(posts,1);
 const repeat=await run();assert.equal(repeat.recovered,true);assert.equal(repeat.messageId,first.messageId);assert.equal(posts,1);
 await assert.rejects(testDelivery({get,post,key,testId:'invalid',baseline}),/identity\/time missing/);
});
test('test mode is explicitly gated and cannot execute real sync or state persistence in the same workflow run',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const y=fs.readFileSync(path.join(__dirname,'../.github/workflows/driver-updates.yml'),'utf8');
 assert.match(y,/member_updates_test:\n[^]*type: boolean\n[^]*default: false/);
 assert.match(y,/github.event_name == 'push' && contains\(github.event.head_commit.message, '\[member-updates-test\]'\)/);
 assert.match(y,/if: env.MEMBER_UPDATES_TEST == 'true'[^]*node member-updates\.js --test-delivery/);
 assert.match(y,/Sync public Member Updates\n\s*if: env.MEMBER_UPDATES_TEST != 'true'/);
 assert.match(y,/Check Kings Driver Updates\n\s*if: always\(\) && !cancelled\(\) && env.MEMBER_UPDATES_TEST != 'true'/);
 assert.match(y,/Save Driver Data and API Health Together\n\s*if: always\(\) && env.MEMBER_UPDATES_TEST != 'true'/);
});

test('external team correction never becomes a public Member Update for an existing internal Staff member',()=>{
 const before=view([STAFF,RECRUITER]).rows.get(A),after={...before,details:before.details.slice()};
 const ext=EXTERNAL_STAFF_ROLE_IDS.media;
 before.details=[...before.details,{id:ext,label:'Media Team',department:'Media',kind:'position'}];
 assert.equal(classify(before,after,new Set([STAFF,RECRUITER,ext])),null);
 assert.equal(classify(before,after,new Set([STAFF,RECRUITER])),null);
 assert.equal(classify(before,{...after,rank:{id:LEAD,level:4}},new Set([STAFF,RECRUITER,LEAD])).type,'promotion');
});
