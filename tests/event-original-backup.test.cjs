'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {CENTER,INVITATION,captureBackup,validateBackup,sealBackup,openBackup,attachmentURL,mismatchDiagnostics,createMismatchAudit}=require('../event-original-backup');
const {GUILD}=require('../event-invitation-tracker-source');
const T='1550619824005062101',A='1550619824005062102',SECRET='x'.repeat(32),image=Buffer.from([1,3,5,7,9]);
function fixture(mode='ok'){
 const thread={id:T,parent_id:CENTER,guild_id:GUILD,thread_metadata:{archived:true,locked:false,archive_timestamp:'2026-11-20T00:00:00Z'},message_count:1,applied_tags:[]};
 const attachment={id:A,size:image.length,filename:'private.png',url:'https://'+(mode==='badHost'?'evil.test':'cdn.discordapp.com')+'/attachments/'+T+'/'+A+'/private.png?ex=example'};
 const message={id:mode==='missingStarter'?String(BigInt(T)+99n):T,channel_id:T,content:'PRIVATE ORIGINAL MESSAGE',attachments:[attachment]};
 const calls=[];let scans=0;
 const transport=async(url,opts)=>{
  calls.push({url,opts});const u=new URL(url),p=u.pathname;
  if(u.hostname==='cdn.discordapp.com')return new Response(mode==='badBytes'?Buffer.from([0]):image);
  assert.equal(u.hostname,'discord.com');assert.match(opts.headers.Authorization,/^Bot /);
  if(p.endsWith('/threads/active'))return Response.json({threads:[]});
  for(const f of [CENTER,INVITATION]){
   if(p.endsWith('/channels/'+f))return Response.json({id:f,guild_id:GUILD,type:15,available_tags:[]});
   if(p.endsWith('/channels/'+f+'/threads/archived/public')){
    if(f===INVITATION)return Response.json({threads:[],has_more:false});
    scans++;return Response.json({threads:[mode==='changed'&&scans>1?{...thread,message_count:2}:thread],has_more:false});
   }
  }
  if(p.endsWith('/channels/'+T+'/messages'))return Response.json([message]);
  throw Error('unexpected GET');
 };
 return {transport,calls};
}
test('original backup captures actual attachment bytes, authenticates and restores encrypted messages',async()=>{
 const {transport,calls}=fixture();
 const data=await captureBackup({token:'synthetic-test-bot-token-not-real',transport,now:()=>Date.parse('2026-12-02T00:00:00Z')});
 assert.deepEqual(validateBackup(data),{threads:1,messages:1,files:1,bytes:5,mismatched:0});
 const sealed=sealBackup(data,SECRET);
 assert.doesNotMatch(JSON.stringify(sealed),/PRIVATE ORIGINAL MESSAGE|private\.png|1550619824005062101/);
 const restored=openBackup(sealed,SECRET);assert.deepEqual(restored,data);
 assert.deepEqual(Buffer.from(restored.forums[0].threads[0].files[0].bytes,'base64'),image);
 assert.ok(calls.every(c=>c.opts.method==='GET'&&c.opts.redirect==='error'));
 assert.equal(calls.find(c=>c.url.startsWith('https://cdn.discordapp.com')).opts.headers.Authorization,undefined);
 assert.throws(()=>openBackup(sealed,'z'.repeat(32)),/unverified/);
 assert.throws(()=>openBackup({...sealed,authTag:Buffer.alloc(16).toString('base64')},SECRET),/unverified/);
 const bad=JSON.parse(JSON.stringify(data));bad.forums[0].threads[0].files[0].bytes=Buffer.alloc(5).toString('base64');
 assert.throws(()=>sealBackup(bad,SECRET),/unverified/);
});
test('refuse missing starter, changed source, unauthorized attachment host',async()=>{
 for(const mode of ['badHost','changed','missingStarter']){
  const {transport,calls}=fixture(mode);
  await assert.rejects(captureBackup({token:'synthetic-test-bot-token-not-real',transport}),/unverified|incomplete/);
  assert.ok(calls.every(c=>!c.url.startsWith('https://evil.test')));
 }
 assert.throws(()=>attachmentURL({id:A,size:5,url:'https://cdn.discordapp.com/attachments/'+A+'/'+A+'/x'},T),/unverified/);
 assert.equal(attachmentURL({id:A,size:5,url:'https://cdn.discordapp.com/attachments/'+CENTER+'/'+A+'/x'},T,CENTER),'https://cdn.discordapp.com/attachments/'+CENTER+'/'+A+'/x');
});

test('safe source failure codes and bounded transient retry do not reveal original data',async()=>{
 const {transport}=fixture();let calls=0;
 const flaky=async(url,opts)=>{if(++calls===1)return new Response('private error body',{status:429,headers:{'retry-after':'0'}});return transport(url,opts);};
 const value=await captureBackup({token:'synthetic-test-bot-token-not-real',transport:flaky});assert.equal(value.counts.files,1);
 await assert.rejects(captureBackup({token:'synthetic-test-bot-token-not-real',transport:async()=>new Response('private error body',{status:403})}),e=>e.backupCode==='HTTP_403'&&!e.message.includes('private'));
 const bad=fixture('badHost');await assert.rejects(captureBackup({token:'synthetic-test-bot-token-not-real',transport:bad.transport}),e=>e.backupCode==='ATTACHMENT_URL');
});

test('attachment transport Content-Length may differ but actual decoded bytes must match original size',async()=>{
 const {transport}=fixture();
 const wrapped=async(url,opts)=>url.startsWith('https://cdn.discordapp.com')?new Response(image,{headers:{'content-length':'100'}}):transport(url,opts);
 const data=await captureBackup({token:'synthetic-test-bot-token-not-real',transport:wrapped});assert.equal(data.counts.bytes,5);
 const oversize=async(url,opts)=>url.startsWith('https://cdn.discordapp.com')?new Response(image,{headers:{'content-length':'999999999'}}):transport(url,opts);
 await assert.rejects(captureBackup({token:'synthetic-test-bot-token-not-real',transport:oversize}),e=>e.backupCode==='ATTACHMENT_BODY_LIMIT');
 await assert.rejects(captureBackup({token:'synthetic-test-bot-token-not-real',transport:async()=>new Response('{}',{headers:{'content-length':'999999999'}})}),e=>e.backupCode==='API_BODY_LIMIT');
});

test('mismatched source bytes are retained only as explicitly partial evidence',async()=>{
 const {transport}=fixture('badBytes');const data=await captureBackup({token:'synthetic-test-bot-token-not-real',transport});
 assert.equal(data.completeOriginalBytes,false);assert.equal(data.counts.mismatched,1);
 const f=data.forums[0].threads[0].files[0];assert.equal(f.declaredSize,5);assert.equal(f.size,1);assert.equal(f.originalSizeMatches,false);
 assert.deepEqual(openBackup(sealBackup(data,SECRET),SECRET),data);
 assert.throws(()=>sealBackup({...data,completeOriginalBytes:true},SECRET),/unverified/);
 f.originalSizeMatches=true;assert.throws(()=>sealBackup(data,SECRET),/unverified/);
});
test('legacy v1 full archives remain readable',async()=>{
 const data=await captureBackup({token:'synthetic-test-bot-token-not-real',transport:fixture().transport});
 data.version=1;delete data.completeOriginalBytes;delete data.counts.mismatched;
 for(const row of data.forums[0].threads)for(const f of row.files){delete f.declaredSize;delete f.originalSizeMatches;}
 assert.deepEqual(openBackup(sealBackup(data,SECRET),SECRET),data);
});

test('budgeted production capture preserves all original metadata and explicitly omits out-of-budget bytes',async()=>{
 const {transport,calls}=fixture();const data=await captureBackup({token:'synthetic-test-bot-token-not-real',transport,retainPartial:true,byteBudget:4});
 assert.equal(data.version,3);assert.equal(data.completeOriginalBytes,false);assert.equal(data.counts.omitted,1);assert.equal(data.counts.bytes,0);
 const row=data.forums[0].threads[0];assert.equal(row.messages[0].content,'PRIVATE ORIGINAL MESSAGE');assert.equal(row.files[0].omittedReason,'BYTE_LIMIT');assert.equal(row.files[0].bytes,null);
 assert.equal(calls.some(c=>c.url.startsWith('https://cdn.discordapp.com')),false);
 assert.deepEqual(openBackup(sealBackup(data,SECRET),SECRET),data);
 assert.throws(()=>sealBackup({...data,completeOriginalBytes:true},SECRET),/unverified/);
 row.files[0].omittedReason=null;assert.throws(()=>sealBackup(data,SECRET),/unverified/);
});
test('partial backup keeps unavailable attachments distinct from real zero-byte files',async()=>{
 const {transport}=fixture();const wrapped=async(url,opts)=>url.startsWith('https://cdn.discordapp.com')?new Response('private failure',{status:404}):transport(url,opts);
 const data=await captureBackup({token:'synthetic-test-bot-token-not-real',transport:wrapped,retainPartial:true});
 assert.equal(data.counts.omitted,1);assert.equal(data.forums[0].threads[0].files[0].omittedReason,'HTTP_404');
 assert.deepEqual(openBackup(sealBackup(data,SECRET),SECRET),data);
 const full=await captureBackup({token:'synthetic-test-bot-token-not-real',transport,retainPartial:true});assert.equal(full.completeOriginalBytes,true);assert.equal(full.counts.omitted,0);
});

test('compressed encrypted envelope remains authenticated and old uncompressed envelopes are readable',async()=>{
 const crypto=require('node:crypto');const data=await captureBackup({token:'synthetic-test-bot-token-not-real',transport:fixture().transport});
 const sealed=sealBackup(data,SECRET);assert.equal(sealed.version,2);assert.equal(sealed.compression,'gzip');assert.deepEqual(openBackup(sealed,SECRET),data);
 assert.throws(()=>openBackup({...sealed,compression:'none'},SECRET),/unverified/);
 const domain='kings-event-original-evidence-backup-v1',key=crypto.createHash('sha256').update(domain+'\0'+SECRET).digest(),iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
 cipher.setAAD(Buffer.from(domain));const encrypted=Buffer.concat([cipher.update(JSON.stringify(data),'utf8'),cipher.final()]);
 const old={version:1,encrypted:true,algorithm:'aes-256-gcm',iv:iv.toString('base64'),authTag:cipher.getAuthTag().toString('base64'),ciphertext:encrypted.toString('base64')};
 assert.deepEqual(openBackup(old,SECRET),data);
});
test('mismatched attachment bytes require refreshed original message identity before retry',async()=>{
 const {transport}=fixture();let calls=0;let refresh=0;
 const retry=async(url,opts)=>{
  const u=new URL(url);if(u.hostname==='cdn.discordapp.com')return new Response(++calls===1?Buffer.from([0]):image);
  if(u.pathname.endsWith('/channels/'+T+'/messages/'+T)){refresh++;const original=await transport(url.replace('/messages/'+T,'/messages'),opts);return Response.json((await original.json())[0]);}
  return transport(url,opts);
 };
 const data=await captureBackup({token:'synthetic-test-bot-token-not-real',transport:retry,retainPartial:true});assert.equal(calls,2);assert.equal(refresh,1);assert.equal(data.completeOriginalBytes,true);
});

test('persistent mismatch gets one cache-revalidation attempt on the same refreshed original CDN URL',async()=>{
 const {transport}=fixture();const requests=[];let refresh=0;
 const wrapped=async(url,opts)=>{
  const u=new URL(url);
  if(u.hostname==='cdn.discordapp.com'){
   requests.push({url,headers:opts.headers});
   return new Response(requests.length===3?image:Buffer.from([0]));
  }
  if(u.pathname.endsWith('/channels/'+T+'/messages/'+T)){
   refresh++;
   const original=await transport(url.replace('/messages/'+T,'/messages'),opts);
   const m=(await original.json())[0];m.attachments[0].url=m.attachments[0].url.replace('example','refreshed');
   return Response.json(m);
  }
  return transport(url,opts);
 };
 const data=await captureBackup({token:'synthetic-test-bot-token-not-real',transport:wrapped,retainPartial:true});
 assert.equal(refresh,1);assert.equal(requests.length,3);assert.equal(requests[1].url,requests[2].url);
 assert.equal(requests[2].headers.Accept,'application/octet-stream');
 assert.equal(requests[2].headers['Cache-Control'],'no-cache');
 assert.ok(requests.every(x=>x.headers.Authorization===undefined));
 assert.equal(data.completeOriginalBytes,true);
});
test('unresolved size mismatch remains partial after all bounded retries and diagnostics contain only counts',async()=>{
 const {transport}=fixture();let calls=0;
 const wrapped=async(url,opts)=>{
  const u=new URL(url);
  if(u.hostname==='cdn.discordapp.com'){calls++;return new Response(Buffer.from([0]));}
  if(u.pathname.endsWith('/channels/'+T+'/messages/'+T)){
   const original=await transport(url.replace('/messages/'+T,'/messages'),opts);
   return Response.json((await original.json())[0]);
  }
  return transport(url,opts);
 };
 const data=await captureBackup({token:'synthetic-test-bot-token-not-real',transport:wrapped,retainPartial:true});
 assert.equal(calls,3);assert.equal(data.completeOriginalBytes,false);assert.equal(data.counts.mismatched,1);
 assert.deepEqual(mismatchDiagnostics(data),{smaller:1,larger:0,missingBytes:4,excessBytes:0});
 assert.deepEqual(mismatchDiagnostics(openBackup(sealBackup(data,SECRET),SECRET)),mismatchDiagnostics(data));
});
test('changed attachment declaration aborts before any cache-revalidation request',async()=>{
 const {transport}=fixture();let calls=0;
 const wrapped=async(url,opts)=>{
  const u=new URL(url);
  if(u.hostname==='cdn.discordapp.com'){calls++;return new Response(Buffer.from([0]));}
  if(u.pathname.endsWith('/channels/'+T+'/messages/'+T)){
   const original=await transport(url.replace('/messages/'+T,'/messages'),opts);
   const m=(await original.json())[0];m.attachments[0].size++;return Response.json(m);
  }
  return transport(url,opts);
 };
 await assert.rejects(captureBackup({token:'synthetic-test-bot-token-not-real',transport:wrapped,retainPartial:true}),e=>e.backupCode==='SOURCE_CHANGED');
 assert.equal(calls,1);
});

test('diagnostic audit distinguishes identical wrong-size original CDN responses without exposing source values',async()=>{
 const {transport}=fixture(),audit=createMismatchAudit(),returned=Buffer.from('ffd8ff01020304','hex');let calls=0;
 const wrapped=async(url,opts)=>{
  const u=new URL(url);
  if(u.hostname==='cdn.discordapp.com'){
   calls++;assert.equal(opts.headers['Accept-Encoding'],'identity');
   return new Response(returned,{headers:{'content-type':'image/jpeg','content-length':String(returned.length)}});
  }
  if(u.pathname.endsWith('/channels/'+T+'/messages')||u.pathname.endsWith('/channels/'+T+'/messages/'+T)){
   const original=await transport(url.replace('/messages/'+T,'/messages'),opts),m=(await original.json())[0];
   m.attachments[0].content_type='image/png';return Response.json(u.pathname.endsWith('/messages')?[m]:m);
  }
  return transport(url,opts);
 };
 const data=await captureBackup({token:'synthetic-test-bot-token-not-real',transport:wrapped,retainPartial:true,mismatchAudit:audit});
 assert.equal(calls,3);assert.equal(data.completeOriginalBytes,false);assert.equal(data.counts.mismatched,1);
 assert.deepEqual(audit,{...createMismatchAudit(),unresolved:1,threeResponsesIdentical:1,allResponseLengthsMatch:1,declaredImage:1,imageSignature:1,headerTypeDisagrees:1,signatureTypeDisagrees:1});
 assert.doesNotMatch(JSON.stringify(audit),/image\/|private|155061|ffd8ff|https:/);
 assert.deepEqual(openBackup(sealBackup(data,SECRET),SECRET),data);assert.equal(data.mismatchAudit,undefined);
});

test('audit distinguishes changed downloaded bytes, length or encoding discrepancies without certifying the original',async()=>{
 const {transport}=fixture(),audit=createMismatchAudit();let calls=0;
 const wrapped=async(url,opts)=>{
  const u=new URL(url);
  if(u.hostname==='cdn.discordapp.com'){
   calls++;return new Response(Buffer.from([calls,0]),{headers:calls===1?{'content-length':'3','content-encoding':'gzip'}:{}});
  }
  if(u.pathname.endsWith('/channels/'+T+'/messages/'+T)){
   const original=await transport(url.replace('/messages/'+T,'/messages'),opts);return Response.json((await original.json())[0]);
  }
  return transport(url,opts);
 };
 const data=await captureBackup({token:'synthetic-test-bot-token-not-real',transport:wrapped,retainPartial:true,mismatchAudit:audit});
 assert.equal(data.completeOriginalBytes,false);assert.deepEqual(audit,{...createMismatchAudit(),unresolved:1,changedResponseBytes:1,missingResponseLength:1,transportLengthDiffers:1,nonIdentityEncoding:1});
});

test('audit does not call an incomplete retry a stable mismatch or record a fully recovered attachment as unresolved',async()=>{
 for(const succeeds of [true,false]){
  const {transport}=fixture(),audit=createMismatchAudit();let calls=0;
  const wrapped=async(url,opts)=>{
   const u=new URL(url);
   if(u.hostname==='cdn.discordapp.com')return new Response(++calls===1?Buffer.from([0]):image);
   if(u.pathname.endsWith('/channels/'+T+'/messages/'+T)){
    if(!succeeds)return new Response('private failure',{status:404});
    const original=await transport(url.replace('/messages/'+T,'/messages'),opts);return Response.json((await original.json())[0]);
   }
   return transport(url,opts);
  };
  const data=await captureBackup({token:'synthetic-test-bot-token-not-real',transport:wrapped,retainPartial:true,mismatchAudit:audit});
  assert.equal(data.completeOriginalBytes,succeeds);
  assert.deepEqual(audit,succeeds?createMismatchAudit():{...createMismatchAudit(),unresolved:1,insufficientResponses:1,missingResponseLength:1});
 }
});

test('source refresh must refer to the same attachment path and declaration, not just a matching size and id',async()=>{
 for(const mutation of [a=>{a.filename='changed.png';},a=>{a.content_type='image/jpeg';},a=>{a.url=a.url.replace('private.png','changed.png');}]){
  const {transport}=fixture();let calls=0;
  const wrapped=async(url,opts)=>{
   const u=new URL(url);
   if(u.hostname==='cdn.discordapp.com'){calls++;return new Response(Buffer.from([0]));}
   if(u.pathname.endsWith('/channels/'+T+'/messages/'+T)){
    const original=await transport(url.replace('/messages/'+T,'/messages'),opts),m=(await original.json())[0];mutation(m.attachments[0]);return Response.json(m);
   }
   return transport(url,opts);
  };
  await assert.rejects(captureBackup({token:'synthetic-test-bot-token-not-real',transport:wrapped,retainPartial:true,mismatchAudit:createMismatchAudit()}),e=>e.backupCode==='SOURCE_CHANGED');assert.equal(calls,1);
 }
});


test('cleanup associates authenticated restored candidate evidence with fresh GET-only original messages',async()=>{
 const {verifyCandidateBackup}=require('../convoy-monthly-cleanup');
 const now=Date.parse('2026-12-02T00:00:00Z');
 const {transport}=fixture();
 const restored=openBackup(sealBackup(await captureBackup({token:'synthetic-test-bot-token-not-real',transport,now:()=>now}),SECRET),SECRET);
 const row=restored.forums[0].threads[0];
 const result={candidates:[{key:'2026-11',thread:{threadId:T,name:row.thread.name,appliedTagIds:[],messageCountChecked:1,attachmentCount:1}}]};
 const calls=[];
 const get=async route=>{calls.push(route);
  if(route==='/channels/'+T)return structuredClone(row.thread);
  assert.match(route,/\/messages\?/);
  const messages=structuredClone(row.messages);
  messages[0].attachments[0].url+='&refreshed=1';
  return messages;
 };
 const getFile=async (a,thread,forum)=>{
  assert.equal(a.id,A);assert.equal(thread,T);assert.equal(forum,CENTER);
  return Buffer.from(image);
 };
 assert.deepEqual(await verifyCandidateBackup(result,restored,get,now,getFile),{matched:1,blocked:0,deletionAuthorized:false,pruningAuthorized:false});
 assert.equal(calls.length,4);
 assert.deepEqual(await verifyCandidateBackup(result,restored,get,now,async()=>Buffer.alloc(image.length)),{matched:0,blocked:1,deletionAuthorized:false,pruningAuthorized:false});
 assert.deepEqual(await verifyCandidateBackup(result,restored,get,now),{matched:0,blocked:1,deletionAuthorized:false,pruningAuthorized:false});
 assert.deepEqual(await verifyCandidateBackup(result,restored,get,now,async()=>{throw Error('CDN unavailable')}),{matched:0,blocked:1,deletionAuthorized:false,pruningAuthorized:false});
 let reads=0;
 const changedAfter=async route=>route.includes('/messages?')&&++reads===2?[{...row.messages[0],content:'Changed while fetching files'}]:get(route);
 assert.deepEqual(await verifyCandidateBackup(result,restored,changedAfter,now,getFile),{matched:0,blocked:1,deletionAuthorized:false,pruningAuthorized:false});
 const changed=async route=>route.includes('/messages?')?[{...row.messages[0],content:'Changed'}]:row.thread;
 assert.deepEqual(await verifyCandidateBackup(result,restored,changed,now),{matched:0,blocked:1,deletionAuthorized:false,pruningAuthorized:false});
 const missing={candidates:[{thread:{...result.candidates[0].thread,threadId:A}}]};
 assert.deepEqual(await verifyCandidateBackup(missing,restored,()=>assert.fail('unexpected GET'),now),{matched:0,blocked:1,deletionAuthorized:false,pruningAuthorized:false});
 await assert.rejects(verifyCandidateBackup(result,restored,get,now+31*60000),/unverified/);
 const partial=openBackup(sealBackup(await captureBackup({token:'synthetic-test-bot-token-not-real',transport:fixture('badBytes').transport,now:()=>now}),SECRET),SECRET);
 await assert.rejects(verifyCandidateBackup(result,partial,get,now),/unverified/);
});


test('required invitation forum denial is identified before any thread history or attachment is read',async()=>{
 const calls=[];
 const transport=async(url,opts)=>{
  const path=new URL(url).pathname;calls.push(path);assert.equal(opts.method,'GET');
  if(path.endsWith('/channels/'+CENTER))return Response.json({id:CENTER,guild_id:GUILD,type:15});
  if(path.endsWith('/channels/'+INVITATION))return new Response('PRIVATE_SCOPE',{status:403});
  throw Error('source histories must not be read before both forum metadata checks');
 };
 await assert.rejects(captureBackup({token:'synthetic-test-bot-token-not-real',transport,retainPartial:true}),
  e=>e.backupCode==='HTTP_403'&&e.backupScope==='INVITATION_FORUM'&&!e.message.includes('PRIVATE_SCOPE'));
 assert.equal(calls.length,2);
});

