'use strict';
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib');
const {archivedThreads,combineThreads,threadMessages}=require('./event-original-source-pagination');
const {GUILD,FORUM:INVITATION}=require('./event-invitation-tracker-source');
const CENTER='1550619824005062697',FORUMS=[CENTER,INVITATION];
const API='https://discord.com/api/v10',DOMAIN='kings-event-original-evidence-backup-v1';
const MiB=1024*1024,MAX_FILE=32*MiB,MAX_BYTES=192*MiB,MAX_META=24*MiB,MAX_ENVELOPE=340*MiB,MAX_PLAINTEXT=300*MiB;
const ID=/^[1-9]\d{16,21}$/;
const SAFE_CODES=new Set(['INVALID','KEY','LIMIT','THREAD_LIMIT','MESSAGE_LIMIT','FILE_COUNT_LIMIT','METADATA_LIMIT','BYTE_LIMIT','ATTACHMENT_URL','ATTACHMENT_DECLARATION','ATTACHMENT_SIZE','BODY_LIMIT','API_BODY_LIMIT','ATTACHMENT_BODY_LIMIT','HTTP_401','HTTP_403','HTTP_404','HTTP_429','HTTP_5XX','HTTP_OTHER','TRANSPORT','JSON','FORUM','INVENTORY','MESSAGE_SCAN','MESSAGE_SHAPE','SOURCE_CHANGED','RESTORE']);
const SAFE_SCOPES=new Set(['CENTER_FORUM','INVITATION_FORUM','GUILD_ACTIVE','CENTER_ARCHIVE','INVITATION_ARCHIVE','CENTER_MESSAGES','INVITATION_MESSAGES','THREAD_MESSAGES','OTHER']);
function safeScope(e){return SAFE_SCOPES.has(e?.backupScope)?e.backupScope:'OTHER';}
function fail(code='INVALID',scope='OTHER'){const e=Error('Protected original Event backup unverified');e.backupCode=SAFE_CODES.has(code)?code:'INVALID';e.backupScope=SAFE_SCOPES.has(scope)?scope:'OTHER';throw e;}
function routeScope(route){
 if(route==='/channels/'+CENTER)return 'CENTER_FORUM';
 if(route==='/channels/'+INVITATION)return 'INVITATION_FORUM';
 if(route==='/guilds/'+GUILD+'/threads/active')return 'GUILD_ACTIVE';
 if(route.startsWith('/channels/'+CENTER+'/threads/archived/public?'))return 'CENTER_ARCHIVE';
 if(route.startsWith('/channels/'+INVITATION+'/threads/archived/public?'))return 'INVITATION_ARCHIVE';
 if(/\/messages(?:\?|\/)/.test(route))return 'THREAD_MESSAGES';
 return 'OTHER';
}
function safeCode(e,fallback='INVALID'){return SAFE_CODES.has(e?.backupCode)?e.backupCode:fallback;}
const id=x=>typeof x==='string'&&ID.test(x);
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const keys=(x,fields)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===fields.slice().sort().join(',');
function derive(secret){
 if(typeof secret!=='string'||Buffer.byteLength(secret)<32)fail('KEY');
 return crypto.createHash('sha256').update(DOMAIN+'\0').update(secret).digest();
}
function decode(x,limit){
 if(typeof x!=='string'||x.length>Math.ceil(limit/3)*4||x.length%4!==0)fail();
 const b=Buffer.from(x,'base64');if(b.length>limit||b.toString('base64')!==x)fail();return b;
}
const forumValid=(f,expected)=>f?.id===expected&&f.guild_id===GUILD&&Number(f.type)===15;
const threadValid=(t,f)=>id(t?.id)&&t.parent_id===f&&(t.guild_id==null||t.guild_id===GUILD)&&typeof t.thread_metadata?.archived==='boolean';
const messageValid=(m,t)=>id(m?.id)&&m.channel_id===t&&Array.isArray(m.attachments);
function attachmentURL(a,t,forum=null){
 if(!id(a?.id)||!id(t)||!Number.isSafeInteger(a.size)||a.size<0||a.size>MAX_FILE)fail('ATTACHMENT_DECLARATION');
 if(typeof a.url!=='string')fail('ATTACHMENT_URL');
 let u;try{u=new URL(a.url);}catch{fail('ATTACHMENT_URL');}
 const p=u.pathname.split('/');
 if(u.protocol!=='https:'||u.hostname!=='cdn.discordapp.com'||u.port||u.username||u.password||u.hash||
   p.length!==5||p[1]!=='attachments'||(p[2]!==t&&!(FORUMS.includes(forum)&&p[2]===forum))||p[3]!==a.id||!p[4])fail('ATTACHMENT_URL');
 return u.href;
}
// Diagnostic-only evidence from the original CDN response. Never output raw
// headers, paths, filenames, MIME strings or hashes. No signature heuristic
// is sufficient to certify an original when the declared size differs.
const KNOWN_MIMES=new Set(['image/png','image/jpeg','image/gif','image/webp','application/pdf','application/zip']);
const mime=x=>typeof x==='string'?x.split(';',1)[0].trim().toLowerCase():'';
function signatureMime(bytes){
 const prefix=x=>bytes.subarray(0,x.length).equals(x);
 if(prefix(Buffer.from('89504e470d0a1a0a','hex')))return 'image/png';
 if(prefix(Buffer.from('ffd8ff','hex')))return 'image/jpeg';
 if(prefix(Buffer.from('GIF87a'))||prefix(Buffer.from('GIF89a')))return 'image/gif';
 if(bytes.length>=12&&prefix(Buffer.from('RIFF'))&&bytes.subarray(8,12).equals(Buffer.from('WEBP')))return 'image/webp';
 if(prefix(Buffer.from('%PDF-')))return 'application/pdf';
 if(prefix(Buffer.from('504b0304','hex'))||prefix(Buffer.from('504b0506','hex')))return 'application/zip';
 return '';
}
function mismatchObservation(response,bytes,a){
 const length=response.headers?.get('content-length'),encoding=response.headers?.get('content-encoding');
 const actual=mime(response.headers?.get('content-type')),declared=mime(a.content_type),signature=signatureMime(bytes);
 return {digest:hash(bytes),length:bytes.length,lengthAbsent:length==null,lengthDiffers:length!=null&&Number(length)!==bytes.length,
  nonIdentityEncoding:encoding!=null&&encoding.trim().toLowerCase()!=='identity',
  declaredImage:declared.startsWith('image/'),signatureImage:signature.startsWith('image/'),
  headerDisagrees:KNOWN_MIMES.has(actual)&&KNOWN_MIMES.has(declared)&&actual!==declared,
  signatureDisagrees:!!signature&&KNOWN_MIMES.has(declared)&&signature!==declared};
}
function createMismatchAudit(){
 return {unresolved:0,threeResponsesIdentical:0,changedResponseBytes:0,insufficientResponses:0,
  allResponseLengthsMatch:0,missingResponseLength:0,transportLengthDiffers:0,nonIdentityEncoding:0,
  declaredImage:0,imageSignature:0,headerTypeDisagrees:0,signatureTypeDisagrees:0};
}
function recordMismatchAudit(summary,attempts){
 if(!summary)return;
 summary.unresolved++;
 if(attempts.length===3&&new Set(attempts.map(x=>x.digest)).size===1)summary.threeResponsesIdentical++;
 if(new Set(attempts.map(x=>x.digest)).size>1)summary.changedResponseBytes++;
 if(attempts.length<3)summary.insufficientResponses++;
 if(attempts.length===3&&attempts.every(x=>!x.lengthAbsent&&!x.lengthDiffers))summary.allResponseLengthsMatch++;
 for(const [field,source] of [['missingResponseLength','lengthAbsent'],['transportLengthDiffers','lengthDiffers'],
  ['nonIdentityEncoding','nonIdentityEncoding'],['declaredImage','declaredImage'],['imageSignature','signatureImage'],
  ['headerTypeDisagrees','headerDisagrees'],['signatureTypeDisagrees','signatureDisagrees']]){
  if(attempts.some(x=>x[source]))summary[field]++;
 }
}
async function boundedBody(response,limit,code){
 if(!response||response.ok!==true||response.status!==200){
  const n=response?.status;
  fail([401,403,404,429].includes(n)?'HTTP_'+n:n>=500&&n<600?'HTTP_5XX':'HTTP_OTHER');
 }
 const length=response.headers?.get('content-length');
 if(length!=null&&(!/^\d+$/.test(length)||Number(length)>limit))fail(code);
 const reader=response.body?.getReader();if(!reader)fail();
 const chunks=[];let total=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;
  total+=value.byteLength;if(total>limit)fail(code);chunks.push(Buffer.from(value));
 }}finally{try{await reader.cancel();}catch{}reader.releaseLock();}
 return Buffer.concat(chunks,total);
}
async function request(transport,url,options){
 for(let attempt=0;attempt<3;attempt++){
  let res;
  try{res=await transport(url,options());}
  catch{if(attempt===2)fail('TRANSPORT');await new Promise(r=>setTimeout(r,500*(attempt+1)));continue;}
  if(res?.status===429||(res?.status>=500&&res?.status<600)){
   if(attempt===2)return res;
   const retry=Number(res.headers?.get('retry-after')??'1');
   try{await res.body?.cancel();}catch{}
   if(Number.isFinite(retry)&&retry>10)fail(res.status===429?'HTTP_429':'HTTP_5XX');
   await new Promise(r=>setTimeout(r,1000*Math.max(0.25,Number.isFinite(retry)?retry:1)));
   continue;
  }
  return res;
 }
 fail('TRANSPORT');
}
function reader(token,transport){
 if(typeof token!=='string'||token.length<20||token.length>1024||/[\r\n]/.test(token))fail();
 return {
  async get(route){
   if(!/^\/(?:channels\/[1-9]\d{16,21}(?:\/threads\/archived\/public\?[^#]*|\/messages\?[^#]*|\/messages\/[1-9]\d{16,21})?|guilds\/[1-9]\d{16,21}\/threads\/active)$/.test(route))fail();
   try{
    const b=await boundedBody(await request(transport,API+route,()=>({method:'GET',redirect:'error',
     headers:{Authorization:'Bot '+token},signal:AbortSignal.timeout(20000)})),12*MiB,'API_BODY_LIMIT');
    try{return JSON.parse(b.toString('utf8'));}catch{fail('JSON');}
   }catch(e){fail(safeCode(e),routeScope(route));}
  },
  async file(a,t,forum,bypassCache=false,observations=null){
   // No token forwarded to the allowlisted CDN; no external embeds or links.
   const response=await request(transport,attachmentURL(a,t,forum),()=>({method:'GET',redirect:'error',
    headers:{'Accept-Encoding':'identity',...(bypassCache?{'Accept':'application/octet-stream','Cache-Control':'no-cache','Pragma':'no-cache'}:{})},signal:AbortSignal.timeout(60000)}));
   const b=await boundedBody(response,MAX_FILE,'ATTACHMENT_BODY_LIMIT');
   if(observations&&b.length!==a.size)observations.push(mismatchObservation(response,b,a));
   // Content-Length is the transport length, not necessarily decoded bytes.
   // Enforce the global bound, then independently compare actual original bytes.
   return b; // Preserve returned bytes; manifest records any size mismatch.
  }
 };
}
const OMIT_REASONS=new Set(['BYTE_LIMIT','ATTACHMENT_BODY_LIMIT','HTTP_404','HTTP_403','HTTP_429','HTTP_5XX','TRANSPORT']);
function budget(v2=false,v3=false){
 const counts={threads:0,messages:0,files:0,bytes:0,...(v2?{mismatched:0}:{}),...(v3?{omitted:0}:{})};let meta=0;
 return {counts,add(kind,value){
  counts[kind]++;
  if(kind==='files'){
   if(v3&&value.omittedReason){counts.omitted++;}
   else{counts.bytes+=value.size;if(v2&&value.originalSizeMatches===false)counts.mismatched++;}
  }else if(kind!=='threads'||value)meta+=Buffer.byteLength(JSON.stringify(value));
  if(counts.threads>1000)fail('THREAD_LIMIT');if(counts.messages>25000)fail('MESSAGE_LIMIT');
  if(counts.files>3000)fail('FILE_COUNT_LIMIT');if(counts.bytes>MAX_BYTES)fail('BYTE_LIMIT');if(meta>MAX_META)fail('METADATA_LIMIT');
 },forum(value){meta+=Buffer.byteLength(JSON.stringify(value));if(meta>MAX_META)fail('METADATA_LIMIT');}};
}
async function inventory(get,f,active){
 if(!Array.isArray(active?.threads))fail();
 let list;try{list=combineThreads(active.threads.filter(t=>t?.parent_id===f),await archivedThreads(get,f),f);}catch(e){fail(safeCode(e,'INVENTORY'),f===CENTER?'CENTER_ARCHIVE':'INVITATION_ARCHIVE');}
 if(list.size>1000)fail('LIMIT');if([...list.values()].some(t=>!threadValid(t,f)))fail('INVENTORY');
 return list;
}
function signature(list){
 return JSON.stringify([...list.values()].map(t=>[t.id,t.parent_id,t.thread_metadata,
   t.last_message_id??null,t.message_count??null,t.applied_tags??null]).sort((a,b)=>a[0].localeCompare(b[0])));
}
const COVERAGE='bounded-visible-original-forum-scan-not-complete-historical-coverage';
function validateBackup(data){
 const v3=data?.version===3,v2=data?.version===2||v3;
 if(!keys(data,['version','observedAt','coverage','forums','counts',...(v2?['completeOriginalBytes']:[])])||![1,2,3].includes(data.version)||data.coverage!==COVERAGE||
  typeof data.observedAt!=='string'||!Number.isFinite(Date.parse(data.observedAt))||
  new Date(data.observedAt).toISOString()!==data.observedAt||
  !Array.isArray(data.forums)||data.forums.length!==2)fail();
 const b=budget(v2,v3),threads=new Set(),messages=new Set(),attachments=new Set();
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
     attachmentURL(a,row.thread.id,FORUMS[i]);if(attachments.has(a.id))fail();
     attachments.add(a.id);expected.set(a.id,{a,m});if(attachments.size>3000)fail();
    }
   }
   if(!starter||expected.size!==row.files.length)fail();
   for(const f of row.files){
    if(!keys(f,['attachmentId','messageId','size','sha256','bytes',...(v2?['declaredSize','originalSizeMatches']:[]),...(v3?['omittedReason']:[])]))fail();
    const e=expected.get(f.attachmentId);
    if(!e||e.m.id!==f.messageId||!Number.isSafeInteger(f.size)||f.size<0||f.size>MAX_FILE)fail();
    if(v3&&f.omittedReason!==null){
     if(!OMIT_REASONS.has(f.omittedReason)||f.size!==0||f.sha256!==null||f.bytes!==null||f.declaredSize!==e.a.size||f.originalSizeMatches!==false)fail();
     expected.delete(f.attachmentId);b.add('files',f);continue;
    }
    if(v2){if(f.declaredSize!==e.a.size||f.originalSizeMatches!==(f.size===f.declaredSize))fail();}
    else if(e.a.size!==f.size)fail();
    expected.delete(f.attachmentId);b.add('files',f);
    const bytes=decode(f.bytes,MAX_FILE);if(bytes.length!==f.size||hash(bytes)!==f.sha256)fail();
   }
   if(expected.size)fail();
  }
 }
 if(!keys(data.counts,Object.keys(b.counts))||Object.keys(b.counts).some(k=>data.counts[k]!==b.counts[k]))fail();
 if(v2&&data.completeOriginalBytes!==(b.counts.mismatched===0&&(!v3||b.counts.omitted===0)))fail();
 return b.counts;
}
async function captureBackup({token,transport=fetch,now=()=>Date.now(),retainPartial=false,byteBudget=MAX_BYTES,mismatchAudit=null}={}){
 if(!Number.isSafeInteger(byteBudget)||byteBudget<0||byteBudget>MAX_BYTES||(!retainPartial&&byteBudget!==MAX_BYTES))fail();
 const {get,file}=reader(token,transport),b=budget(true,retainPartial),signatures=new Map();
 // Fail early if either required forum is unavailable, rather than scan
 // one forum's private attachments before detecting an inaccessible second.
 // No partial two-forum archive is mislabelled as complete.
 const forumMetadata=new Map();
 for(const f of FORUMS){
  const forum=await get('/channels/'+f);
  if(!forumValid(forum,f))fail('FORUM',f===CENTER?'CENTER_FORUM':'INVITATION_FORUM');
  forumMetadata.set(f,forum);
 }
 const active=await get('/guilds/'+GUILD+'/threads/active');
 const data={version:retainPartial?3:2,observedAt:null,coverage:COVERAGE,forums:[],counts:b.counts,completeOriginalBytes:false};
 for(const f of FORUMS){
  const forum=forumMetadata.get(f);b.forum(forum);
  const list=await inventory(get,f,active);signatures.set(f,signature(list));
  const section={forum,threads:[]};data.forums.push(section);
  for(const thread of list.values()){
   b.add('threads',thread);
   let messages;try{messages=await threadMessages(get,thread.id);}catch(e){fail(safeCode(e,'MESSAGE_SCAN'),f===CENTER?'CENTER_MESSAGES':'INVITATION_MESSAGES');}
   const row={thread,messages,files:[]};
   section.threads.push(row);
   for(const m of messages){
    if(!messageValid(m,thread.id))fail('MESSAGE_SHAPE');b.add('messages',m);
    for(const a of m.attachments){
     attachmentURL(a,thread.id,f);
     let bytes=null,omittedReason=null;const observations=mismatchAudit?[]:null;
     // Preserve message metadata for every declared attachment; never pretend
     // a skipped/failed fetch was an original empty file.
     if(retainPartial&&a.size>byteBudget-b.counts.bytes)omittedReason='BYTE_LIMIT';
     else{
      try{bytes=await file(a,thread.id,f,false,observations);}catch(e){
       if(!retainPartial||!OMIT_REASONS.has(e.backupCode))throw e;
       omittedReason=e.backupCode;
      }
      if(retainPartial&&bytes&&bytes.length!==a.size){
       // Refresh the same source message and signed original attachment URL.
       // Do not turn a changed or inaccessible source into a verified original.
       try{
        const refreshed=await get('/channels/'+thread.id+'/messages/'+m.id);
        if(!messageValid(refreshed,thread.id)||refreshed.id!==m.id)fail('SOURCE_CHANGED');
        const matches=refreshed.attachments.filter(x=>x?.id===a.id);
        if(matches.length!==1||matches[0].size!==a.size||matches[0].filename!==a.filename||
          matches[0].content_type!==a.content_type||
          new URL(attachmentURL(matches[0],thread.id,f)).pathname!==new URL(attachmentURL(a,thread.id,f)).pathname)fail('SOURCE_CHANGED');
        const retry=await file(matches[0],thread.id,f,false,observations);
        if(retry.length===a.size)bytes=retry;
        else{
         // Same refreshed signed URL only; request an untransformed response
         // and cache revalidation. CDN support is not guaranteed. Never
         // accept a wrong-length response as verified or relax the byte cap.
         const original=await file(matches[0],thread.id,f,true,observations);
         if(original.length===a.size)bytes=original;
        }
       }catch(e){if(!OMIT_REASONS.has(e.backupCode))throw e;}
      }
      if(retainPartial&&bytes&&bytes.length>byteBudget-b.counts.bytes){bytes=null;omittedReason='BYTE_LIMIT';}
     }
     const record={attachmentId:a.id,messageId:m.id,size:bytes?.length??0,declaredSize:a.size,originalSizeMatches:bytes!==null&&bytes.length===a.size,sha256:bytes===null?null:hash(bytes),bytes:bytes===null?null:bytes.toString('base64'),...(retainPartial?{omittedReason}:{})};
     if(mismatchAudit&&!omittedReason&&record.originalSizeMatches===false)recordMismatchAudit(mismatchAudit,observations);
     b.add('files',record);row.files.push(record);
    }
   }
  }
 }
 // Abort on changed visible thread inventories/tags/counts during capture.
 // Discord does not provide a transactional snapshot of message edits.
 const end=await get('/guilds/'+GUILD+'/threads/active');
 for(const f of FORUMS)if(signature(await inventory(get,f,end))!==signatures.get(f))fail('SOURCE_CHANGED');
 const n=now();if(!Number.isSafeInteger(n)||n<=0)fail();data.observedAt=new Date(n).toISOString();
 data.completeOriginalBytes=b.counts.mismatched===0&&(!retainPartial||b.counts.omitted===0);
 validateBackup(data);return data;
}
function sealBackup(data,secret){
 validateBackup(data);
 const serialized=Buffer.from(JSON.stringify(data),'utf8');if(serialized.length>MAX_PLAINTEXT)fail('METADATA_LIMIT');
 // Compress the JSON representation BEFORE authenticated encryption. This
 // removes most base64 overhead without ever writing plaintext to disk.
 const compressed=zlib.gzipSync(serialized,{level:3});
 const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',derive(secret),iv);
 c.setAAD(Buffer.from(DOMAIN+'\0gzip-v2'));
 const encrypted=Buffer.concat([c.update(compressed),c.final()]);
 const result={version:2,encrypted:true,algorithm:'aes-256-gcm',compression:'gzip',iv:iv.toString('base64'),authTag:c.getAuthTag().toString('base64'),ciphertext:encrypted.toString('base64')};
 if(Buffer.byteLength(JSON.stringify(result))>MAX_ENVELOPE)fail();return result;
}
function openBackup(envelope,secret){
 try{
  const compressed=envelope?.version===2;
  if(!keys(envelope,['version','encrypted','algorithm','iv','authTag','ciphertext',...(compressed?['compression']:[])])||
    ![1,2].includes(envelope.version)||envelope.encrypted!==true||envelope.algorithm!=='aes-256-gcm'||(compressed&&envelope.compression!=='gzip'))fail();
  const iv=decode(envelope.iv,12),tag=decode(envelope.authTag,16);if(iv.length!==12||tag.length!==16)fail();
  const d=crypto.createDecipheriv('aes-256-gcm',derive(secret),iv);
  d.setAAD(Buffer.from(compressed?DOMAIN+'\0gzip-v2':DOMAIN));d.setAuthTag(tag);
  const stored=Buffer.concat([d.update(decode(envelope.ciphertext,MAX_ENVELOPE)),d.final()]);
  const plaintext=compressed?zlib.gunzipSync(stored,{maxOutputLength:MAX_PLAINTEXT}):stored;
  if(plaintext.length>MAX_PLAINTEXT)fail('METADATA_LIMIT');
  const data=JSON.parse(plaintext.toString('utf8'));
  validateBackup(data);return data;
 }catch{fail();}
}
function verifyFile(file,secret){
 const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>MAX_ENVELOPE)fail();
 return openBackup(JSON.parse(fs.readFileSync(file,'utf8')),secret);
}
function mismatchDiagnostics(data){
 const summary={smaller:0,larger:0,missingBytes:0,excessBytes:0};
 for(const section of data.forums)for(const row of section.threads)for(const f of row.files){
  if(f.omittedReason||f.originalSizeMatches!==false)continue;
  const delta=f.size-f.declaredSize;
  if(delta<0){summary.smaller++;summary.missingBytes-=delta;}
  else if(delta>0){summary.larger++;summary.excessBytes+=delta;}
 }
 return summary;
}
async function main(){
 const mode=process.argv[2],file=process.argv[3],secret=process.env.EVENT_LEADERSHIP_STATE_KEY;
 if(!file||!['capture','verify'].includes(mode))fail();derive(secret);
 if(mode==='capture'){
  const mismatchAudit=createMismatchAudit();
  const data=await captureBackup({token:process.env.DISCORD_BOT_TOKEN,retainPartial:true,mismatchAudit});
  const envelope=sealBackup(data,secret);
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  fs.writeFileSync(file,JSON.stringify(envelope),{flag:'wx',mode:0o600});
  if(mismatchAudit.unresolved)console.log('EVENT_ORIGINAL_BACKUP_CDN_DIAGNOSTICS '+Object.entries(mismatchAudit).map(([k,v])=>k+'='+v).join(' '));
 }
 const data=verifyFile(file,secret),c=data.counts,partial=data.completeOriginalBytes===false;
 const status=partial?(mode==='capture'?'SEALED_PARTIAL':'STORED_PARTIAL_VERIFIED'):(mode==='capture'?'SEALED_AND_VERIFIED':'STORED_READBACK_VERIFIED');
 console.log('EVENT_ORIGINAL_BACKUP_'+status+' threads='+c.threads+' messages='+c.messages+' attachments='+c.files+' bytes='+c.bytes+' mismatched='+(c.mismatched??0)+' omitted='+(c.omitted??0));
 if(c.mismatched){
  const m=mismatchDiagnostics(data);
  console.log('EVENT_ORIGINAL_BACKUP_MISMATCH_SUMMARY smaller='+m.smaller+' larger='+m.larger+' missingBytes='+m.missingBytes+' excessBytes='+m.excessBytes);
 }
 // The encrypted evidence is retained, but a partial readback is not a successful full backup.
 if(partial&&mode==='verify')process.exitCode=2;
}
if(require.main===module)main().catch(e=>{console.error('EVENT_ORIGINAL_BACKUP_UNVERIFIED reason='+safeCode(e)+' scope='+safeScope(e));process.exitCode=1;});
module.exports={CENTER,INVITATION,captureBackup,validateBackup,sealBackup,openBackup,verifyFile,attachmentURL,mismatchDiagnostics,createMismatchAudit,reader,signatureMime};
