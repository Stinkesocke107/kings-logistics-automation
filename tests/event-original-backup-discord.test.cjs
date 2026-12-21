'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs');
const {inspectAccess,allowed,publish,restore,archiveInfo,client}=require('../event-original-backup-discord');
const {CENTER,INVITATION,sealBackup}=require('../event-original-backup');
const {GUILD}=require('../event-invitation-tracker-source');
const {PERMISSIONS:P}=require('../discord-permission-audit');
const id=n=>String(1550619824005062000n+BigInt(n)),BOT=id(1),OWNER=id(2),CEO=id(3),BOTROLE=id(4),CHANNEL=id(5),OTHER=id(6),GALAXY='697498867754729482',GALROLE=id(7),OTHERROLE=id(8);
const RUN='12345678901',SECRET='x'.repeat(32);
const required=P.VIEW_CHANNEL|P.SEND_MESSAGES|P.ATTACH_FILES|P.READ_MESSAGE_HISTORY;
const role=(id,name,permissions=0n,extra={})=>({id,name,permissions:String(permissions),...extra});
const member=(id,roles,bot=false)=>({user:{id,bot},roles});
const overwrite=(id,type,allow=0n,deny=0n)=>({id,type,allow:String(allow),deny:String(deny)});
function accessFixture(){
 return {guild:{id:GUILD,owner_id:OWNER},guildId:GUILD,channelId:CHANNEL,botId:BOT,
  roles:[role(GUILD,'@everyone'),role(CEO,'| Founder & CEO',P.ADMINISTRATOR),role(BOTROLE,'Kings Systems',required,{managed:true,tags:{bot_id:BOT}}),role(GALROLE,'GalaxyBot',P.ADMINISTRATOR),role(OTHERROLE,'Staff')],
  members:[member(OWNER,[CEO]),member(BOT,[BOTROLE],true),member(GALAXY,[GALROLE],true),member(OTHER,[OTHERROLE])],
  channel:{id:CHANNEL,guild_id:GUILD,type:0,name:'🔒 | system-backups',permission_overwrites:[overwrite(GUILD,0,0n,P.VIEW_CHANNEL),overwrite(BOTROLE,0,required),overwrite(CEO,0,P.VIEW_CHANNEL)]}};
}
function encrypted(size=5,partial=false){
 const t=id(21),a=id(22),bytes=crypto.randomBytes(size),declared=size+(partial?1:0);
 const thread={id:t,parent_id:CENTER,guild_id:GUILD,thread_metadata:{archived:true}};
 const attachment={id:a,size:declared,filename:'PRIVATE.png',url:'https://cdn.discordapp.com/attachments/'+t+'/'+a+'/PRIVATE.png'};
 const message={id:t,channel_id:t,content:'PRIVATE ORIGINAL',attachments:[attachment]};
 const data={version:3,observedAt:'2026-12-21T00:00:00.000Z',coverage:'bounded-visible-original-forum-scan-not-complete-historical-coverage',
  forums:[{forum:{id:CENTER,guild_id:GUILD,type:15},threads:[{thread,messages:[message],files:[{attachmentId:a,messageId:t,size,sha256:crypto.createHash('sha256').update(bytes).digest('hex'),bytes:bytes.toString('base64'),declaredSize:declared,originalSizeMatches:!partial,omittedReason:null}]}]},{forum:{id:INVITATION,guild_id:GUILD,type:15},threads:[]}],
  counts:{threads:1,messages:1,files:1,bytes:size,mismatched:partial?1:0,omitted:0},completeOriginalBytes:!partial};
 return Buffer.from(JSON.stringify(sealBackup(data,SECRET)));
}
function fake(){
 const f=accessFixture(),messages=[],files=new Map();let sends=0,reads=0,alter=false,failAck=false,denyAfter=Infinity;
 const get=async route=>{
  if(route==='/guilds/'+GUILD)return f.guild;
  if(route==='/guilds/'+GUILD+'/roles')return f.roles;
  if(route.startsWith('/guilds/'+GUILD+'/members?'))return f.members;
  if(route==='/channels/'+CHANNEL){if(sends>=denyAfter)return {...f.channel,permission_overwrites:[...f.channel.permission_overwrites,overwrite(OTHERROLE,0,P.VIEW_CHANNEL)]};return f.channel;}
  if(route.startsWith('/channels/'+CHANNEL+'/messages?'))return messages.slice().reverse();
  if(route.startsWith('/channels/'+CHANNEL+'/messages/'))return messages.find(m=>m.id===route.split('/').at(-1));
  assert.fail('Unexpected GET');
 };
 const post=async(channel,content,part)=>{
  assert.equal(channel,CHANNEL);const msg={id:id(100+sends),channel_id:CHANNEL,author:{id:BOT,bot:true},content,attachments:[]};sends++;
  if(part){const a={id:id(500+sends),filename:part.name,size:part.bytes.length};a.url='https://cdn.discordapp.com/attachments/'+CHANNEL+'/'+a.id+'/'+a.filename;msg.attachments.push(a);files.set(a.id,Buffer.from(part.bytes));}
  messages.push(msg);if(failAck)throw Error('lost acknowledgement');return msg;
 };
 const download=async a=>{reads++;const b=Buffer.from(files.get(a.id));if(alter)b[0]^=1;return b;};
 return {api:{get,post,download},f,messages,counts:()=>({sends,reads}),corrupt:()=>{alter=true;},loseAck:()=>{failAck=true;},stopAfter:n=>{denyAfter=n;}};
}
const args=(x,bytes)=>({api:x.api,guildId:GUILD,channelId:CHANNEL,botId:BOT,runId:RUN,secret:SECRET,bytes});
test('only approved owner/CEO, actual bot and explicitly authorized Galaxy administrator can see backup channel',()=>{
 const f=accessFixture();let s=inspectAccess(f);assert.equal(allowed(s),true);assert.equal(s.galaxyAdmin,1);
 for(const mutate of [
  f=>f.channel.permission_overwrites.push(overwrite(OTHERROLE,0,P.VIEW_CHANNEL)),
  f=>f.roles.find(r=>r.id===OTHERROLE).permissions=String(P.ADMINISTRATOR),
  f=>f.channel.permission_overwrites.shift(),
  f=>f.channel.permission_overwrites.push(overwrite(GALAXY,1,P.VIEW_CHANNEL)),
  f=>{f.roles.find(r=>r.id===GALROLE).permissions='0';f.channel.permission_overwrites.push(overwrite(GALROLE,0,P.VIEW_CHANNEL));},
  f=>{f.roles.find(r=>r.id===BOTROLE).permissions='0';f.channel.permission_overwrites[1].allow=String(P.VIEW_CHANNEL);}
 ]){const f=accessFixture();mutate(f);assert.equal(allowed(inspectAccess(f)),false);}
 const wrong=accessFixture();wrong.channel.name='event-leadership';assert.throws(()=>inspectAccess(wrong),e=>e.code==='ACCESS_UNVERIFIED');
});
test('multipart encrypted partial archive is independently reconstructed, authenticated and sealed once; same bytes are not sent twice',async()=>{
 const x=fake(),bytes=encrypted(7*1024*1024,true);assert.ok(archiveInfo(bytes,SECRET,RUN).total>1);
 const first=await publish(args(x,bytes));assert.equal(first.info.state,'PARTIAL');assert.equal(first.sent,first.info.total);assert.equal(x.counts().sends,first.info.total+1);
 assert.ok(x.messages.every(m=>!m.content.includes('PRIVATE')&&!m.content.includes(SECRET)));
 const second=await publish(args(x,bytes));assert.equal(second.sent,0);assert.equal(x.counts().sends,first.info.total+1);
 const independent=await restore(args(x,undefined));assert.equal(independent.info.hash,first.info.hash);assert.equal(independent.sealed,true);
 await assert.rejects(publish(args(x,encrypted(4,true))),e=>e.code==='HISTORY_CONFLICT');
});
test('unapproved viewers block every upload, including a change after the first part',async()=>{
 const x=fake();x.f.channel.permission_overwrites.push(overwrite(OTHERROLE,0,P.VIEW_CHANNEL));
 await assert.rejects(publish(args(x,encrypted())),e=>e.code==='ACCESS_BLOCKED');assert.equal(x.counts().sends,0);
 const y=fake();y.stopAfter(1);await assert.rejects(publish(args(y,encrypted())),e=>e.code==='ACCESS_BLOCKED');assert.equal(y.counts().sends,1);assert.equal(y.messages.some(m=>m.content.includes('manifest=VERIFIED')),false);
});
test('corrupt readback or lost POST acknowledgement never seals or reposts automatically',async()=>{
 const x=fake();x.corrupt();await assert.rejects(publish(args(x,encrypted())),e=>e.code==='READBACK_UNVERIFIED');assert.equal(x.counts().sends,1);
 const y=fake(),bytes=encrypted();y.loseAck();await assert.rejects(publish(args(y,bytes)),/lost acknowledgement/);assert.equal(y.counts().sends,1);
 const z=fake();await publish(args(z,bytes));z.messages.push({...z.messages[0],id:id(999)});await assert.rejects(restore(args(z)),e=>e.code==='HISTORY_CONFLICT');
});
test('remote restore fails with missing part, missing manifest, other author, or wrong key',async()=>{
 for(const mutation of [x=>x.messages.shift(),x=>x.messages.pop(),x=>{x.messages[0].author.id=OTHER;}]){
  const x=fake();await publish(args(x,encrypted()));mutation(x);await assert.rejects(restore(args(x)),e=>['HISTORY_CONFLICT','READBACK_UNVERIFIED'].includes(e.code));
 }
 const x=fake();await publish(args(x,encrypted()));await assert.rejects(restore({...args(x),secret:'y'.repeat(32)}),e=>e.code==='ARCHIVE_UNVERIFIED');
});
test('transport never forwards credentials to CDN and performs exactly one POST on failed acknowledgement',async()=>{
 let posts=0,downloads=0;const api=client({token:'synthetic-test-bot-token-not-real',transport:async(url,opts)=>{
  if(url.startsWith('https://cdn.discordapp.com')){downloads++;assert.equal(opts.headers.Authorization,undefined);return new Response(Buffer.from([1]));}
  assert.equal(opts.redirect,'error');assert.equal(opts.method,'POST');posts++;assert.ok(opts.headers.Authorization.startsWith('Bot '));return new Response('private failure',{status:429});
 }});
 await assert.rejects(api.post(CHANNEL,'marker',null),e=>e.code==='HTTP_429');assert.equal(posts,1);
 await api.download({id:id(20),size:1,url:'https://cdn.discordapp.com/attachments/'+CHANNEL+'/'+id(20)+'/file.bin'},CHANNEL);assert.equal(downloads,1);
});
test('existing workflow preserves verified GitHub copy and never runs cleanup for partial backups; independent remote verify is GET-only',()=>{
 const w=fs.readFileSync(require('node:path').join(__dirname,'../.github/workflows/event-leadership-reports.yml'),'utf8');
 assert.match(w,/retention-days: 90/);assert.match(w,/steps\.restore\.outputs\.complete == 'true'/);assert.match(w,/EVENT_ORIGINAL_BACKUP_PARTIAL_NO_CLEANUP"\s+exit 2/);
 assert.match(w,/DISCORD_SYSTEM_BACKUP_CHANNEL_ID: \$\{\{ secrets\.DISCORD_SYSTEM_BACKUP_CHANNEL_ID \}\}/);assert.match(w,/event-original-backup-discord\.js verify "\$BACKUP_RUN_ID"/);
});
test('private diagnostic callback runs only after authenticated archive and full ACL/manifest checks',async()=>{
 const x=fake();await publish(args(x,encrypted(5,true)));let calls=0;
 const onVerified=async data=>{calls++;assert.equal(data.counts.mismatched,1);};
 await restore({...args(x),onVerified});assert.equal(calls,1);
 await assert.rejects(restore({...args(x),onVerified,requireManifest:false}),e=>e.code==='CONFIG');
 x.f.channel.permission_overwrites.push(overwrite(OTHERROLE,0,P.VIEW_CHANNEL));
 await assert.rejects(restore({...args(x),onVerified}),e=>e.code==='ACCESS_BLOCKED');assert.equal(calls,1);
 const y=fake();await publish(args(y,encrypted()));y.messages.pop();
 await assert.rejects(restore({...args(y),onVerified}),e=>e.code==='READBACK_UNVERIFIED');assert.equal(calls,1);
});
