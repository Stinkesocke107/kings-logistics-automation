'use strict';
// GET-only cleanup preflight. A matching aggregate alone is not evidence
// that a particular thread is represented. Never deletes or prunes data.
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual:same}=require('node:util');
const {validateState,projectedPanel,remoteState}=require('./convoy-statistics-monthly');
const {discover}=require('./convoy-statistics-existing-panel');
const {mergeHistory,validateInventory,monthPeriod,registrationRows,registrationSummary,summarizePeriod}=require('./event-durable-history');
const {membership,registrationMembership,monthSourceReview}=require('./convoy-monthly-membership');
const {decryptEventState}=require('./event-leadership-state');
const {inspect}=require('./convoy-completeness');
const {reportVerified,verifiedRetiredLegacy}=require('./convoy-legacy-retirement');
const {validateBackup,verifyFile,reader}=require('./event-original-backup');
const {threadMessages}=require('./event-original-source-pagination');
const G='1114967437788577792',F='1550619824005062697',DAY=86400000;
function fail(){throw Error('Convoy monthly cleanup source or publication unverified');}
function preview({state,target,ledger,report,legacy=null,now=Date.now()}){
 validateState(state);validateInventory(ledger);
 if(state.pending!==null||!target.ownerMatches||
    !same(target.panel,projectedPanel(state.baseline,state.applied,now))||
    report?.mode!=='READ_ONLY'||report.guildId!==G||report.forumId!==F||
    !Array.isArray(report.threads)||report.threads.some(x=>x?.error)||
    now-Date.parse(ledger.observedAt)>30*60000||Date.parse(ledger.observedAt)>now+60000||
    !Number.isFinite(Date.parse(report.generatedAt))||now-Date.parse(report.generatedAt)>30*60000||
    Date.parse(report.generatedAt)>now+60000)fail();
 const current=new Date(now).toISOString().slice(0,7);
 const closed=new Map(state.applied.filter(x=>x.closed).map(x=>[x.key,x]));
 const baseline=Object.assign({},...Object.values(state.baseline.months));
 const groups=new Map();
 function group(key){
  if(!groups.has(key))groups.set(key,{key,matched:false,eligible:0,waiting:0,legacy:0,blocked:0,reason:'no-closed-membership'});
  return groups.get(key);
 }
 // Check exact closed-month membership, not just numerical equality.
 const accepted=new Map();
 for(const [key,c] of closed){
  const g=group(key);
  if(!c.membershipDigest)continue;
  const m=membership(ledger,key,now);
  if(m.digest!==c.membershipDigest||['total','kings','external','other'].some(k=>m[k]!==c[k])||(c.categorySplit&&!same(m.categorySplit,c.categorySplit))){
   g.reason='membership-changed';continue;
  }
  if(!c.registrationDigest||!c.registration){g.reason='registration-proof-missing';continue;}
  if(!same(registrationSummary(ledger,key),c.registration)||registrationMembership(ledger,key,now)!==c.registrationDigest){
   g.reason='registration-changed';continue;
  }
  const review=monthSourceReview(ledger,key,now,report);
  const retired=legacy?verifiedRetiredLegacy(legacy,state,ledger,key,now):0;
  if(!review.ready&&!(retired>0&&review.calendarClosed&&review.stale===retired&&
    review.missingOriginal===0&&review.invalid===0&&review.unregistered===0)){
   g.reason='source-review-required';continue;
  }
  g.matched=true;
  g.reason=c.registration.unclassified?'category-review':'matched';
  if(!c.registration.unclassified)accepted.set(key,new Set(m.entries.filter(e=>e.source==='convoy-center').map(e=>e.threadId)));
 }
 const byThread=new Map(ledger.rows.filter(x=>x.source==='convoy-center').map(x=>[x.threadId,x]));
 const seen=new Set(),candidates=[];
 let unallocated=0,missing=0;
 for(const t of report.threads){
  const id=String(t?.threadId||'');if(!id||seen.has(id))fail();seen.add(id);
  if(t.ignored||t.testThread||/^\s*\[?test\]?(?:\s|[-_:])/i.test(String(t.name||'')))continue;
  const x=byThread.get(id),key=x?.eventDate?.slice(0,7);
  // Never silently treat undated/unregistered sources as a clean month.
  if(!key){unallocated++;continue;}
  if(key>=current)continue;
  const g=group(key);
  if(baseline[key]&&!closed.has(key))g.reason='historical-aggregate-only';
  const dep=Date.parse(t.validation?.parsed?.departureAtUtc||t.departureAtUtc||'');
  if(!accepted.get(key)?.has(id)||x.lastSeenAt!==ledger.observedAt||
    x.status!==t.status||String(x.eventId||'')!==String(t.eventId||'')||
    !Number.isFinite(dep)||dep!==Date.parse(x.departureAtUtc)||
    t.status!=='Completed'||t.locked!==false){g.blocked++;continue;}
  if(t.archived!==true||now<dep+72*3600000||now<Number(monthPeriod(key).end)){
   g.waiting++;continue;
  }
  g.eligible++;candidates.push({key,thread:t});
 }
 for(const x of ledger.rows){
  if(x.source==='convoy-center'&&x.eventDate&&x.eventDate.slice(0,7)<current&&!seen.has(x.threadId)){
   group(x.eventDate.slice(0,7)).blocked++;missing++;
  }
  if(x.source!=='legacy-calendar'||!x.eventDate||x.eventDate.slice(0,7)>=current)continue;
  const key=x.eventDate.slice(0,7),g=group(key);
  if(baseline[key]&&!closed.has(key))g.reason='historical-aggregate-only';
  g.legacy++;
 }
 return {months:[...groups.values()].sort((a,b)=>a.key.localeCompare(b.key)),
   candidates,unallocated,missing,deletionAuthorized:false,pruningAuthorized:false};
}

// A candidate in the source preview is not a retirement-ready original.
// Require the independently published monthly report and exact post-close
// claims already present in the protected, committed historical inventory.
// No report, unreadable report or superseded source means no candidates.
async function retirementReadiness({state,target,ledger,persistedLedger,report,legacy=null,monthlyReport,get,now=Date.now()}){
 const result=preview({state,target,ledger,report,legacy,now});
 validateInventory(persistedLedger);
 if(!Array.isArray(monthlyReport?.publishedMonths)||typeof get!=='function')fail();
 const ready=[],months=[];
 const facts=({lastSeenAt,...row})=>row;
 for(const month of result.months){
  const candidates=result.candidates.filter(x=>x.key===month.key);
  if(!candidates.length)continue;
  const closed=state.applied.find(x=>x.closed&&x.key===month.key);
  const end=+monthPeriod(month.key).end;
  const rows=registrationRows(ledger,month.key);
  const persisted=registrationRows(persistedLedger,month.key);
  const saved=new Map(persisted.map(x=>[x.source+':'+x.threadId,x]));
  function wait(reason){months.push({key:month.key,count:candidates.length,ready:false,reason});}
  // Preserve all month claims, including cancelled and unclassified rows,
  // and do not infer a durable source from a newly merged in-memory scan.
  if(!closed||persisted.length!==rows.length||
     Date.parse(persistedLedger.observedAt)<end||Date.parse(persistedLedger.observedAt)>now||
     rows.some(row=>{
      const prior=saved.get(row.source+':'+row.threadId);
      return !prior||Date.parse(prior.lastSeenAt)<end||!same(facts(row),facts(prior));
     })){
   wait('durable-source-claims-not-yet-verified');continue;
  }
  const published=monthlyReport.publishedMonths.filter(x=>x.key===month.key);
  const summary=summarizePeriod(ledger,monthPeriod(month.key),now);
  let official=false;
  try{official=published.length===1&&await reportVerified(published[0],closed,summary,get,now);}catch{/* unverified */}
  if(!official){wait('official-monthly-report-not-verified');continue;}
  ready.push(...candidates);
  months.push({key:month.key,count:candidates.length,ready:true,reason:'official-report-and-statistics-verified'});
 }
 return {...result,months,candidates:ready};
}
// Compare restored originals to a fresh GET-only scan of the same candidate.
// Signed attachment URLs can rotate; only remove their query/fragment, never
// compare an unrelated URL or ignore actual message/attachment metadata.
function stableMessages(messages){
 return messages.map(m=>({...m,attachments:m.attachments.map(a=>{
  const copy={...a};
  for(const key of ['url','proxy_url'])if(typeof copy[key]==='string'){
   const u=new URL(copy[key]);u.search='';u.hash='';copy[key]=u.href;
  }
  return copy;
 })}));
}
function threadFacts(t){
 return {id:t.id,parent_id:t.parent_id,name:t.name,owner_id:t.owner_id,
  tags:t.applied_tags,last:t.last_message_id??null,count:t.message_count??null,
  archive:t.thread_metadata?.archive_timestamp,archived:t.thread_metadata?.archived,locked:t.thread_metadata?.locked};
}
async function verifyCandidateBackup(result,backup,get,now=Date.now(),getFile=null){
 validateBackup(backup);
 const age=now-Date.parse(backup.observedAt);
 if(backup.completeOriginalBytes!==true||age< -60000||age>30*60000)fail();
 const rows=new Map(backup.forums.find(x=>x.forum.id===F).threads.map(x=>[x.thread.id,x]));
 const counts={matched:0,blocked:0};
 for(const {thread:t} of result.candidates){
  const row=rows.get(t.threadId);
  if(!row||row.thread.name!==t.name||row.thread.thread_metadata.archived!==true||
     row.thread.thread_metadata.locked!==false||!same(row.thread.applied_tags,t.appliedTagIds)||
     row.messages.length!==t.messageCountChecked||row.files.length!==t.attachmentCount){
   counts.blocked++;continue;
  }
  const live=await get('/channels/'+t.threadId);
  if(live?.guild_id!==G||!same(threadFacts(live),threadFacts(row.thread))){
   counts.blocked++;continue;
  }
  const messages=await threadMessages(get,t.threadId);
  if(messages.some(m=>m.channel_id!==t.threadId||!Array.isArray(m.attachments))||
     !same(stableMessages(messages),stableMessages(row.messages))){
   counts.blocked++;continue;
  }
  // A metadata match alone does not establish that the current CDN bytes
  // are the same original that was restored. Stream only the exact allowed
  // attachment through the existing bounded no-token CDN reader.
  const files=new Map(row.files.map(f=>[f.attachmentId,f]));
  let bytesMatch=true;
  for(const message of messages){
   for(const a of message.attachments){
    const f=files.get(a.id);
    if(!f||f.messageId!==message.id||typeof getFile!=='function'){bytesMatch=false;break;}
    try{
     const bytes=await getFile(a,t.threadId,F);
     if(!Buffer.isBuffer(bytes)||bytes.length!==f.size||createHash('sha256').update(bytes).digest('hex')!==f.sha256){bytesMatch=false;break;}
    }catch{bytesMatch=false;break;}
   }
   if(!bytesMatch)break;
  }
  if(!bytesMatch){counts.blocked++;continue;}
  // Re-read the original messages and metadata after downloading; an edit
  // can leave the thread's message count unchanged.
  const finalMessages=await threadMessages(get,t.threadId);
  if(finalMessages.some(m=>m.channel_id!==t.threadId||!Array.isArray(m.attachments))||
     !same(stableMessages(finalMessages),stableMessages(messages))){counts.blocked++;continue;}
  // Recheck metadata after the scan; Discord has no transactional snapshot.
  const after=await get('/channels/'+t.threadId);
  if(after?.guild_id!==G||!same(threadFacts(live),threadFacts(after))){
   counts.blocked++;continue;
  }
  counts.matched++;
 }
 return {...counts,deletionAuthorized:false,pruningAuthorized:false};
}
function read(p){return JSON.parse(fs.readFileSync(p,'utf8'));}
async function main(){
 const token=process.env.DISCORD_BOT_TOKEN;
 if(!token)fail();
 const state=remoteState(),now=Date.now();
 const remote=p=>execFileSync('git',['show','origin/main:'+p],{maxBuffer:24*1024*1024});
 const privateBytes=remote('data/event-leadership-report-state.json'),monthlyBytes=remote('data/monthly-report-state.json'),legacyBytes=remote('data/legacy-convoys.json');
 const get=async route=>{
  const response=await fetch('https://discord.com/api/v10'+route,{method:'GET',redirect:'error',
   headers:{Authorization:'Bot '+token},signal:AbortSignal.timeout(20000)});
  if(!response.ok)fail();return response.json();
 };
 const target=await discover(get);
 const privateState=decryptEventState(JSON.parse(privateBytes),process.env.EVENT_LEADERSHIP_STATE_KEY);
 const monthlyReport=JSON.parse(monthlyBytes),legacy=JSON.parse(legacyBytes);
 const report=read('output/convoy-check-results.json'),overview=read('output/convoy-overview.json');
 if(inspect(report,read('data/convoy-completeness-state.json'),now).status!=='ok')fail();
 const ledger=mergeHistory(privateState.durableEventHistory,report,overview,now);
 const result=preview({state,target,ledger,report,legacy,now});
 for(const row of result.months)console.log('CONVOY_MONTHLY_CLEANUP_PREVIEW '+row.key+' matched='+row.matched+' eligible='+row.eligible+' waiting='+row.waiting+' legacy='+row.legacy+' blocked='+row.blocked+' reason='+row.reason+' sourceCandidatesOnly=true');
 console.log('CONVOY_MONTHLY_CLEANUP_UNRESOLVED unallocated='+result.unallocated+' missing='+result.missing);
 const args={state,target,ledger,persistedLedger:privateState.durableEventHistory,report,legacy,monthlyReport,get,now};
 const readiness=await retirementReadiness(args);
 for(const row of readiness.months)console.log('CONVOY_CENTER_RETIREMENT_READINESS '+row.key+' count='+row.count+' ready='+row.ready+' reason='+row.reason);
 console.log('CONVOY_CENTER_RETIREMENT_REPORT_GATE candidates='+readiness.candidates.length+' sourceCandidates='+result.candidates.length+' deletionAuthorized=false');
 if(process.argv[2]){
  const backup=verifyFile(process.argv[2],process.env.EVENT_LEADERSHIP_STATE_KEY);
  const evidence=await verifyCandidateBackup(readiness,backup,get,Date.now(),reader(token,fetch).file);
  console.log('CONVOY_MONTHLY_ORIGINAL_BACKUP_ASSOCIATION matched='+evidence.matched+' blocked='+evidence.blocked+' deletionAuthorized=false');
  if(evidence.blocked)process.exitCode=2;
  if(evidence.matched&&evidence.matched===readiness.candidates.length&&!evidence.blocked){
   // Refresh the committed-state lease and independently re-read the report
   // after the potentially long CDN verification. Never print raw IDs or names.
   if(!same(remoteState(),state)||!remote('data/event-leadership-report-state.json').equals(privateBytes)||
      !remote('data/monthly-report-state.json').equals(monthlyBytes)||!remote('data/legacy-convoys.json').equals(legacyBytes))fail();
   const renewed=await retirementReadiness({...args,target:await discover(get),now:Date.now()});
   if(!same(renewed.candidates,readiness.candidates))fail();
   const digest=createHash('sha256').update(JSON.stringify(readiness.candidates.map(c=>[c.key,c.thread.threadId]).sort())).digest('hex');
   console.log('CONVOY_CENTER_RETIREMENT_ORIGINALS_VERIFIED count='+evidence.matched+' targetDigest='+digest+' deletionAuthorized=false');
  }
 }else console.log('CONVOY_MONTHLY_ORIGINAL_BACKUP_NOT_CHECKED candidates='+readiness.candidates.length);
 console.log('CONVOY_MONTHLY_CLEANUP_READ_ONLY deletionAuthorized=false pruningAuthorized=false');
}
if(require.main===module)main().catch(()=>{console.error('CONVOY_MONTHLY_CLEANUP_UNVERIFIED');process.exitCode=1;});
module.exports={preview,retirementReadiness,verifyCandidateBackup};

