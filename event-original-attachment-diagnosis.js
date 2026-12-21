'use strict';
// Only the two authenticated mismatches; no full source scan, no source writes,
// no private filenames, messages, file bytes, URLs or hashes returned/logged.
const crypto=require('node:crypto');
const {CENTER,INVITATION,attachmentURL,reader,signatureMime}=require('./event-original-backup');
const {GUILD}=require('./event-invitation-tracker-source');
const {validateDiagnosis}=require('./event-leadership-state');
const ID=/^[1-9][0-9]{16,21}(?![\s\S])/;
const RUN=/^[1-9][0-9]{5,19}(?![\s\S])/;
const MAX=32*1024*1024;
const snow=x=>typeof x==='string'&&ID.test(x);
const size=x=>Number.isSafeInteger(x)&&x>=0&&x<=MAX;
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
function fail(){throw Error('EVENT_ATTACHMENT_DIAGNOSIS_UNVERIFIED');}
function matchedMetadata(original,fresh,thread,forum){
 try{
  return fresh?.id===original.id&&fresh.size===original.size&&fresh.filename===original.filename&&
   fresh.content_type===original.content_type&&new URL(attachmentURL(fresh,thread,forum)).pathname===
    new URL(attachmentURL(original,thread,forum)).pathname;
 }catch{return false;}
}
const mime=x=>typeof x==='string'?x.split(';')[0].trim().toLowerCase():'';
function compatibleMime(bytes,a){
 const found=signatureMime(bytes),declared=mime(a.content_type);
 return !found||!declared||found===declared;
}
async function probeCandidate({get,file},candidate){
 const {forum,threadId,messageId,original,f}=candidate;
 try{
  // Exactly one archived thread and message identity, confirmed against live parent.
  const parent=await get('/channels/'+forum);
  if(parent?.id!==forum||parent.guild_id!==GUILD||Number(parent.type)!==15)return 'source-changed';
  const thread=await get('/channels/'+threadId);
  if(thread?.id!==threadId||thread.parent_id!==forum||(thread.guild_id!=null&&thread.guild_id!==GUILD)||
    typeof thread.thread_metadata?.archived!=='boolean')return 'source-changed';
  const message=await get('/channels/'+threadId+'/messages/'+messageId);
  if(message?.id!==messageId||message.channel_id!==threadId||!Array.isArray(message.attachments))return 'source-changed';
  const matches=message.attachments.filter(x=>x?.id===original.id);
  if(matches.length!==1||!matchedMetadata(original,matches[0],threadId,forum)||
    message.attachments[candidate.attachmentIndex-1]?.id!==original.id)return 'source-changed';
  // Two independent GETs to the refreshed exact attachment, including revalidation.
  const a=matches[0],one=await file(a,threadId,forum,false),two=await file(a,threadId,forum,true);
  if(!Buffer.isBuffer(one)||!Buffer.isBuffer(two)||!size(one.length)||!size(two.length))return 'source-unavailable';
  if(!one.equals(two))return 'changed-response';
  if(one.length===a.size&&compatibleMime(one,a))return 'size-match-recheck';
  return hash(one)===f.sha256?'stable-mismatch':'changed-response';
 }catch{return 'source-unavailable';}
}
async function diagnose(data,{backupRunId,token,transport=fetch,now=()=>Date.now(),source=null}={}){
 // The caller supplies data only through the authenticated/ACL-gated Discord
 // readback. An unexpected archive count is a hard stop, not a bulk query.
 if(data?.version!==3||data.completeOriginalBytes!==false||data.counts?.mismatched!==2||data.counts?.omitted!==0||
   typeof backupRunId!=='string'||!RUN.test(backupRunId))fail();
 const candidates=[];
 for(const section of data.forums)for(const row of section.threads)for(const f of row.files){
  if(f.omittedReason||f.originalSizeMatches!==false)continue;
  const forum=section.forum.id,threadId=row.thread.id,messageId=f.messageId;
  const message=row.messages.find(m=>m.id===messageId),index=message?.attachments?.findIndex(a=>a.id===f.attachmentId);
  if(![CENTER,INVITATION].includes(forum)||!snow(threadId)||!snow(messageId)||!Number.isInteger(index)||index<0||index>=100)fail();
  const original=message.attachments[index];attachmentURL(original,threadId,forum);
  if(f.declaredSize!==original.size||!size(f.size)||f.size===f.declaredSize||!/^([a-f0-9]{64})$/.test(f.sha256||''))fail();
  candidates.push({forum,threadId,messageId,attachmentIndex:index+1,original,f});
 }
 if(candidates.length!==2)fail();
 const io=source||reader(token,transport),rows=[];
 for(const c of candidates)rows.push({threadId:c.threadId,messageId:c.messageId,attachmentIndex:c.attachmentIndex,
  declaredBytes:c.f.declaredSize,archivedBytes:c.f.size,status:await probeCandidate(io,c)});
 return validateDiagnosis({version:1,backupRunId,observedAt:new Date(now()).toISOString(),rows});
}
function summary(d){
 const counts={identified:d.rows.length,stableMismatch:0,changedResponse:0,sizeMatchRecheck:0,sourceChanged:0,sourceUnavailable:0};
 for(const row of validateDiagnosis(d).rows)counts[{'stable-mismatch':'stableMismatch','changed-response':'changedResponse','size-match-recheck':'sizeMatchRecheck','source-changed':'sourceChanged','source-unavailable':'sourceUnavailable'}[row.status]]++;
 return counts;
}
module.exports={diagnose,summary};
