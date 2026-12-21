'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {diagnose,summary}=require('../event-original-attachment-diagnosis');
const {validateDiagnosis,encryptEventState,decryptEventState}=require('../event-leadership-state');
const {buildEventPrivateReviewEmbed,buildEventEmbed}=require('../event-leadership-dashboard-embed');
const {CENTER,INVITATION}=require('../event-original-backup');
const {GUILD}=require('../event-invitation-tracker-source');
const {seal}=require('../event-operations-dashboard-delivery');
const {publish}=require('../event-original-attachment-diagnosis-run');
const id=n=>String(777777777777777000n+BigInt(n));
const RUN='50717332955',KEY='SYNTHETIC_32_BYTE_KEY_NOT_REAL_'.repeat(2);
const NOW=Date.parse('2026-12-21T04:30:00Z');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const baseState=()=>({version:1,lastSnapshot:null,changeLog:[],publishedDailyKeys:[],publishedWeeklyKeys:[],publishedMonthlyKeys:[],weeklyReports:[],monthlyReports:[]});
function fixture(){
 const archived=Buffer.from('ffd8ff0001','hex'),bytes=Buffer.from('ffd8ff0002','hex');
 const threads=[1,2].map(n=>{
  const t=id(n),a=id(n+10),forum=n===1?CENTER:INVITATION;
  const thread={id:t,parent_id:forum,guild_id:GUILD,thread_metadata:{archived:true}};
  const attachment={id:a,size:6,filename:'PRIVATE.png',url:'https://cdn.discordapp.com/attachments/'+t+'/'+a+'/PRIVATE.png?ex=stale',content_type:'image/png'};
  const message={id:t,channel_id:t,content:'PRIVATE ORIGINAL',attachments:[attachment]};
  return {forum:{id:forum,guild_id:GUILD,type:15},thread,message,attachment,files:[{attachmentId:a,messageId:t,size:archived.length,declaredSize:6,
   sha256:hash(archived),bytes:archived.toString('base64'),originalSizeMatches:false,omittedReason:null}]};
 });
 const data={version:3,completeOriginalBytes:false,counts:{mismatched:2,omitted:0},forums:threads.map(t=>({forum:t.forum,threads:[{thread:t.thread,messages:[t.message],files:t.files}]}))};
 const getCalls=[],fileCalls=[];let change=false,unavailable=false,match=false,changed=false;
 const source={get:async route=>{
  getCalls.push(route);
  for(const t of threads){
   if(route==='/channels/'+t.forum.id)return t.forum;
   if(route==='/channels/'+t.thread.id)return t.thread;
   if(route==='/channels/'+t.thread.id+'/messages/'+t.message.id){
    if(unavailable&&t.thread.id===id(2))throw Error('PRIVATE URL');
    const fresh={...t.attachment,url:t.attachment.url.replace('stale','fresh')};
    if(change&&t.thread.id===id(2))fresh.filename='DIFFERENT.png';
    return {...t.message,attachments:[fresh]};
   }
  }
  assert.fail('Unexpected GET');
 },file:async(a,t,f,bypass)=>{
  fileCalls.push({t,bypass});assert.match(a.url,/fresh$/);
  if(match)return Buffer.from('ffd8ff000102','hex'); // size alone is unverified
  if(changed&&bypass)return bytes;
  return archived;
 }};
 return {data,source,getCalls,fileCalls,change:()=>change=true,unavailable:()=>unavailable=true,match:()=>match=true,changed:()=>changed=true};
}
const run=f=>diagnose(f.data,{backupRunId:RUN,source:f.source,now:()=>NOW});
test('exactly two authenticated mismatches use only direct original messages and fresh bounded attachment GETs',async()=>{
 const f=fixture(),d=await run(f);
 assert.deepEqual(summary(d),{identified:2,stableMismatch:2,changedResponse:0,sizeMatchRecheck:0,sourceChanged:0,sourceUnavailable:0});
 assert.equal(f.getCalls.length,6);assert.deepEqual(f.fileCalls.map(x=>x.bypass),[false,true,false,true]);
 assert.doesNotMatch(JSON.stringify(d),/PRIVATE|cdn\.discordapp|sha256|base64/);
 const bad=fixture();bad.data.counts.mismatched=3;await assert.rejects(run(bad),/UNVERIFIED/);assert.equal(bad.getCalls.length,0);
});
test('changed or unavailable original fails closed; only matching declaration is downloaded',async()=>{
 const f=fixture();f.change();const d=await run(f);
 assert.equal(d.rows[1].status,'source-changed');assert.equal(f.fileCalls.length,2);
 const x=fixture();x.unavailable();const a=await run(x);assert.equal(a.rows[1].status,'source-unavailable');
 const y=fixture();y.changed();assert.equal((await run(y)).rows[0].status,'changed-response');
 const z=fixture();z.match();assert.equal((await run(z)).rows[0].status,'changed-response'); // false signature never certified by size
 const w=fixture();w.source.file=async()=>Buffer.from('123456');assert.equal((await run(w)).rows[0].status,'size-match-recheck');
});
test('strict state and encrypted-only private projection retain two links but never leak to team dashboard',async()=>{
 const d=await run(fixture()),state={...baseState(),originalAttachmentDiagnosis:d};
 const sealed=encryptEventState(state,KEY);assert.doesNotMatch(JSON.stringify(sealed),new RegExp(id(1)+'|'+id(2)));
 assert.deepEqual(decryptEventState(sealed,KEY),state);
 const priv=buildEventPrivateReviewEmbed(state,KEY,NOW),team=buildEventEmbed(state,KEY,NOW);
 const field=priv.fields.find(x=>x.name.includes('Original attachments'));
 assert.ok(field);assert.match(field.value,new RegExp('https://discord.com/channels/'+GUILD+'/'+id(1)+'/'+id(1)));
 assert.match(field.value,new RegExp(id(2)+'/'+id(2)));assert.match(field.value,/request original file/);
 assert.doesNotMatch(JSON.stringify(team),new RegExp(id(1)+'|'+id(2)+'|Original attachments'));
 assert.throws(()=>validateDiagnosis({...d,rows:[{...d.rows[0],filename:'secret'},d.rows[1]]}),/UNVERIFIED/);
 assert.throws(()=>validateDiagnosis({...d,rows:[d.rows[0],d.rows[0]]}),/UNVERIFIED/);
});
async function publishFixture(){
 const d=await run(fixture()),state={...baseState(),originalAttachmentDiagnosis:d};
 const CH=id(50),BOT=id(51),OWNER=id(52),CEO=id(53),HEAD=id(54),BOTROLE=id(55),DRIVER=id(56),MEMBER=id(57),MSG=id(58);
 const VIEW=1024,SEND=2048,HISTORY=65536,ov=(id,allow,deny=0)=>({id,type:0,allow:String(allow),deny:String(deny)});
 const roles=[{id:GUILD,name:'@everyone',permissions:'0'},{id:CEO,name:'Founder & CEO',permissions:'8'},{id:HEAD,name:'Head of Events',permissions:'0'},
 {id:BOTROLE,name:'Kings Systems',permissions:'0',managed:true,tags:{bot_id:BOT}},{id:DRIVER,name:'Kings Driver',permissions:'0'}];
 const members=[{user:{id:OWNER},roles:[CEO]},{user:{id:BOT,bot:true},roles:[BOTROLE]},{user:{id:MEMBER},roles:[HEAD]}];
 const channel={id:CH,guild_id:GUILD,type:0,name:'event-operations',permission_overwrites:[ov(GUILD,0,VIEW),ov(HEAD,VIEW|SEND),ov(BOTROLE,VIEW|SEND|HISTORY)]};
 const bot={id:BOT,bot:true},guild={id:GUILD,owner_id:OWNER};
 const message={id:MSG,channel_id:CH,author:bot,embeds:[buildEventPrivateReviewEmbed(baseState(),KEY,NOW)]};
 const pointer=seal(CH,MSG,KEY),writes=[];
 let missing=false,stale=false;
 const read=(file)=>file.includes('event-leadership-report-state')?JSON.stringify(encryptEventState(state,KEY)):
  JSON.stringify({eventOperationsPointer:missing?null:pointer});
 const transport=async(url,opt)=>{
  const route=url.replace('https://discord.com/api/v10','');
  let v;
  if(opt.method==='PATCH'){
   writes.push(route);assert.equal(route,'/channels/'+CH+'/messages/'+MSG);
   if(!stale)message.embeds=JSON.parse(opt.body).embeds;v=message;
  }else{
   assert.equal(opt.method,'GET');
   if(route==='/users/@me')v=bot;
   else if(route==='/guilds/'+GUILD)v=guild;
   else if(route==='/guilds/'+GUILD+'/roles')v=roles;
   else if(route==='/guilds/'+GUILD+'/members/'+BOT)v=members[1];
   else if(route==='/guilds/'+GUILD+'/members?limit=1000')v=members;
   else if(route==='/channels/'+CH)v=channel;
   else if(route==='/channels/'+CH+'/messages?limit=100')v=[message];
   else if(route==='/channels/'+CH+'/messages/'+MSG)v=message;
   else assert.fail('unexpected GET '+route);
  }
  return Response.json(v);
 };
 return {params:{runId:RUN,secret:KEY,token:'synthetic-test-bot-token-not-real',channelId:CH,roleSecret:CEO+','+HEAD,transport,read},
  message,writes,missing:()=>missing=true,blocked:()=>channel.permission_overwrites.push(ov(DRIVER,VIEW)),stale:()=>stale=true};
}
test('only existing private fixed message can be patched and verified; no fallback create or ACL expansion',async()=>{
 const f=await publishFixture();assert.deepEqual(await publish(f.params),{identified:2,patched:1,created:0});
 assert.equal(f.writes.length,1);assert.match(JSON.stringify(f.message.embeds),/Original attachments/);
 const missing=await publishFixture();missing.missing();await assert.rejects(publish(missing.params));assert.equal(missing.writes.length,0);
 const blocked=await publishFixture();blocked.blocked();await assert.rejects(publish(blocked.params));assert.equal(blocked.writes.length,0);
 const stale=await publishFixture();stale.stale();await assert.rejects(publish(stale.params));assert.equal(stale.writes.length,1);
});
