'use strict';
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const {archivedThreads,combineThreads,threadMessages}=require('./event-original-source-pagination');
const {GUILD,FORUM:INVITATION}=require('./event-invitation-tracker-source');
const CENTER='1550619824005062697',FORUMS=[CENTER,INVITATION];
const API='https://discord.com/api/v10',DOMAIN='kings-event-original-evidence-backup-v1';
const MiB=1024*1024,MAX_FILE=32*MiB,MAX_BYTES=96*MiB,MAX_META=24*MiB,MAX_ENVELOPE=220*MiB;
const ID=/^[1-9]\d{16,21}$/;
function fail(){throw Error('Protected original Event backup unverified');}
const id=x=>typeof x==='string'&&ID.test(x);
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const keys=(x,fields)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===fields.slice().sort().join(',');
function derive(secret){
 if(typeof secret!=='string'||Buffer.byteLength(secret)<32)fail();
 return crypto.createHash('sha256').update(DOMAIN+'\0').update(secret).digest();
}
function decode(x,limit){
 if(typeof x!=='string'||x.length>Math.ceil(limit/3)*4||x.length%4!==0)fail();
 const b=Buffer.from(x,'base64');if(b.length>limit||b.toString('base64')!==x)fail();return b;
}
const forumValid=(f,expected)=>f?.id===expected&&f.guild_id===GUILD&&Number(f.type)===15;
const threadValid=(t,f)=>id(t?.id)&&t.parent_id===f&&(t.guild_id==null||t.guild_id===GUILD)&&typeof t.thread_metadata?.archived==='boolean';
const messageValid=(m,t)=>id(m?.id)&&m.channel_id===t&&Array.isArray(m.attachments);
function attachmentURL(a,t){
 if(!id(a?.id)||!id(t)||!Number.isSafeInteger(a.size)||a.size<0||a.size>MAX_FILE||typeof a.url!=='string')fail();
 let u;try{u=new URL(a.url);}catch{fail();}
 const p=u.pathname.split('/');
 if(u.protocol!=='https:'||u.hostname!=='cdn.discordapp.com'||u.port||u.username||u.password||u.hash||
   p.length!==5||p[1]!=='attachments'||p[2]!==t||p[3]!==a.id||!p[4])fail();
 return u.href;
}
async function boundedBody(response,limit){
 if(!response||response.ok!==true||response.status!==200)fail();
 const length=response.headers?.get('content-length');
 if(length!=null&&(!/^\d+$/.test(length)||Number(length)>limit))fail();
 const reader=response.body?.getReader();if(!reader)fail();
 const chunks=[];let total=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;
  total+=value.byteLength;if(total>limit)fail();chunks.push(Buffer.from(value));
 }}finally{try{await reader.cancel();}catch{}reader.releaseLock();}
 return Buffer.concat(chunks,total);
}
function reader(token,transport){
 if(typeof token!=='string'||token.length<20||token.length>1024||/[\r\n]/.test(token))fail();
 return {
  async get(route){
   if(!/^\/(?:channels\/[1-9]\d{16,21}(?:\/threads\/archived\/public\?[^#]*|\/messages\?[^#]*)?|guilds\/[1-9]\d{16,21}\/threads\/active)$/.test(route))fail();
   const b=await boundedBody(await transport(API+route,{method:'GET',redirect:'error',
    headers:{Authorization:'Bot '+token},signal:AbortSignal.timeout(20000)}),4*MiB);
   try{return JSON.parse(b.toString('utf8'));}catch{fail();}
  },
  async file(a,t){
   // No token forwarded to the allowlisted CDN; no external embeds or links.
   const b=await boundedBody(await transport(attachmentURL(a,t),{method:'GET',redirect:'error',
    signal:AbortSignal.timeout(60000)}),a.size);
   if(b.length!==a.size)fail();return b;
  }
 };
}
function budget(){
 const counts={threads:0,messages:0,files:0,bytes:0};let meta=0;
 return {counts,add(kind,value){
  counts[kind]++;
  if(kind==='files')counts.bytes+=value.size;
  else if(kind!=='threads'||value)meta+=Buffer.byteLength(JSON.stringify(value));
  if(counts.threads>1000||counts.messages>25000||counts.files>3000||counts.bytes>MAX_BYTES||meta>MAX_META)fail();
 },forum(value){meta+=Buffer.byteLength(JSON.stringify(value));if(meta>MAX_META)fail();}};
}
async function inventory(get,f,active){
 if(!Array.isArray(active?.threads))fail();
 const list=combineThreads(active.threads.filter(t=>t?.parent_id===f),await archivedThreads(get,f),f);
 if(list.size>1000||[...list.values()].some(t=>!threadValid(t,f)))fail();
 return list;
}
function signature(list){
 return JSON.stringify([...list.values()].map(t=>[t.id,t.parent_id,t.thread_metadata,
   t.last_message_id??null,t.message_count??null,t.applied_tags??null]).sort((a,b)=>a[0].localeCompare(b[0])));
}
const COVERAGE='bounded-visible-original-forum-scan-not-complete-historical-coverage';
function validateBackup(data){
 if(!keys(data,['version','observedAt','coverage','forums','counts'])||data.version!==1||data.coverage!==COVERAGE||
  typeof data.observedAt!=='string'||!Number.isFinite(Date.parse(data.observedAt))||
  new Date(data.observedAt).toISOString()!==data.observedAt||
  !Array.isArray(data.forums)||data.forums.length!==2)fail();
 const b=budget(),threads=new Set(),messages=new Set(),attachments=new Set();
 for(const [i,s] of data.forums.entries()){
  if(!keys(s,['forum','threads'])||!forumValid(s.forum,FORUMS[i])||!Array.isArray(s.threads))fail();
  b.forum(s.forum);
  for(const row of s.threads){
   if(!keys(row,['thread','messages','files'])||!threadValid(row.thread,FORUMS[i])||threads.has(row.thread.id)||
     !Array.isArray(row.messages)||!row.messages.length||row.messages.length>=1000||!Array.isArray(row.files))fail();
   threads.add(row.thread.id);b.add('threads',row.thread);
   const expected=new Map();let previous=null,starter=false;
   for(const m of row.messages){
    if(!messageValid(m,row.thread.id)||messages.has(m.id)||(previous!==null&&BigInt(m.id)>=BigInt(previous)))fail();
    previous=m.id;messages.add(m.id);starter ||= m.id===row.thread.id;b.add('messages',m);
    for(const a of m.attachments){
     attachmentURL(a,row.thread.id);if(attachments.has(a.id))fail();
     attachments.add(a.id);expected.set(a.id,{a,m});if(attachments.size>3000)fail();
    }
   }
   if(!starter||expected.size!==row.files.length)fail();
   for(const f of row.files){
    if(!keys(f,['attachmentId','messageId','size','sha256','bytes']))fail();
    const e=expected.get(f.attachmentId);
    if(!e||e.m.id!==f.messageId||e.a.size!==f.size)fail();
    expected.delete(f.attachmentId);b.add('files',f);
    const bytes=decode(f.bytes,MAX_FILE);if(bytes.length!==f.size||hash(bytes)!==f.sha256)fail();
   }
   if(expected.size)fail();
  }
 }
 if(!keys(data.counts,Object.keys(b.counts))||Object.keys(b.counts).some(k=>data.counts[k]!==b.counts[k]))fail();
 return b.counts;
}
async function captureBackup({token,transport=fetch,now=()=>Date.now()}={}){
 const {get,file}=reader(token,transport),b=budget(),signatures=new Map();
 const active=await get('/guilds/'+GUILD+'/threads/active');
 const data={version:1,observedAt:null,coverage:COVERAGE,forums:[],counts:b.counts};
 for(const f of FORUMS){
  const forum=await get('/channels/'+f);if(!forumValid(forum,f))fail();b.forum(forum);
  const list=await inventory(get,f,active);signatures.set(f,signature(list));
  const section={forum,threads:[]};data.forums.push(section);
  for(const thread of list.values()){
   b.add('threads',thread);
   const messages=await threadMessages(get,thread.id),row={thread,messages,files:[]};
   section.threads.push(row);
   for(const m of messages){
    if(!messageValid(m,thread.id))fail();b.add('messages',m);
    for(const a of m.attachments){
     attachmentURL(a,thread.id);b.add('files',a);
     const bytes=await file(a,thread.id);
     row.files.push({attachmentId:a.id,messageId:m.id,size:bytes.length,sha256:hash(bytes),bytes:bytes.toString('base64')});
    }
   }
  }
 }
 // Abort on changed visible thread inventories/tags/counts during capture.
 // Discord does not provide a transactional snapshot of message edits.
 const end=await get('/guilds/'+GUILD+'/threads/active');
 for(const f of FORUMS)if(signature(await inventory(get,f,end))!==signatures.get(f))fail();
 const n=now();if(!Number.isSafeInteger(n)||n<=0)fail();data.observedAt=new Date(n).toISOString();
 validateBackup(data);return data;
}
function sealBackup(data,secret){
 validateBackup(data);
 const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',derive(secret),iv);
 c.setAAD(Buffer.from(DOMAIN));
 const encrypted=Buffer.concat([c.update(JSON.stringify(data),'utf8'),c.final()]);
 const result={version:1,encrypted:true,algorithm:'aes-256-gcm',iv:iv.toString('base64'),authTag:c.getAuthTag().toString('base64'),ciphertext:encrypted.toString('base64')};
 if(Buffer.byteLength(JSON.stringify(result))>MAX_ENVELOPE)fail();return result;
}
function openBackup(envelope,secret){
 try{
  if(!keys(envelope,['version','encrypted','algorithm','iv','authTag','ciphertext'])||
    envelope.version!==1||envelope.encrypted!==true||envelope.algorithm!=='aes-256-gcm')fail();
  const iv=decode(envelope.iv,12),tag=decode(envelope.authTag,16);if(iv.length!==12||tag.length!==16)fail();
  const d=crypto.createDecipheriv('aes-256-gcm',derive(secret),iv);
  d.setAAD(Buffer.from(DOMAIN));d.setAuthTag(tag);
  const data=JSON.parse(Buffer.concat([d.update(decode(envelope.ciphertext,MAX_ENVELOPE)),d.final()]).toString('utf8'));
  validateBackup(data);return data;
 }catch{fail();}
}
function verifyFile(file,secret){
 const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>MAX_ENVELOPE)fail();
 return openBackup(JSON.parse(fs.readFileSync(file,'utf8')),secret);
}
async function main(){
 const mode=process.argv[2],file=process.argv[3],secret=process.env.EVENT_LEADERSHIP_STATE_KEY;
 if(!file||!['capture','verify'].includes(mode))fail();derive(secret);
 if(mode==='capture'){
  const data=await captureBackup({token:process.env.DISCORD_BOT_TOKEN});
  const envelope=sealBackup(data,secret);
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  fs.writeFileSync(file,JSON.stringify(envelope),{flag:'wx',mode:0o600});
 }
 const c=verifyFile(file,secret).counts;
 console.log('EVENT_ORIGINAL_BACKUP_'+(mode==='capture'?'SEALED_AND_VERIFIED':'STORED_READBACK_VERIFIED')+
   ' threads='+c.threads+' messages='+c.messages+' attachments='+c.files+' bytes='+c.bytes);
}
if(require.main===module)main().catch(()=>{console.error('EVENT_ORIGINAL_BACKUP_UNVERIFIED');process.exitCode=1;});
module.exports={CENTER,INVITATION,captureBackup,validateBackup,sealBackup,openBackup,verifyFile,attachmentURL};
