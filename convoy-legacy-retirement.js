'use strict';
// Retire frozen Legacy Calendar originals only after the closed-month
// statistics and the official published Monthly Report agree. No Discord
// DELETE, no new copy of originals, no removal of retained historical claims.
const fs=require('node:fs');
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {isDeepStrictEqual:same}=require('node:util');
const {validateState,projectedPanel,remoteState}=require('./convoy-statistics-monthly');
const {discover}=require('./convoy-statistics-existing-panel');
const {mergeHistory,validateInventory,monthPeriod,registrationRows,registrationSummary,summarizePeriod}=require('./event-durable-history');
const {membership,registrationMembership,monthSourceReview}=require('./convoy-monthly-membership');
const {decryptEventState}=require('./event-leadership-state');
const {inspect}=require('./convoy-completeness');
const {checkMonthlyReceipt}=require('./monthly-discord-proof');
const LEGACY='data/legacy-convoys.json',MONTHLY='data/monthly-report-state.json',PRIVATE='data/event-leadership-report-state.json';
const ID=/^\d{17,22}$/;
const month=x=>typeof x==='string'&&/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(x)&&
 Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x?x.slice(0,7):null;
const ref=x=>String(x.sourceThreadId||x.legacyId||'');
const terminal=x=>['Legacy Past','Cancelled','Canceled'].includes(x.status);
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
function fail(){throw Error('Legacy Convoy retention proof unverified');}
function facts(row){const {lastSeenAt,...rest}=row;return rest;}
function legacySubsetDigest(rows,key){
 // Commitment to the exact normalized legacy subset; excludes observation
 // times but includes all source facts. No underlying content is persisted.
 const entries=rows.filter(x=>x.source==='legacy-calendar').map(facts).sort((a,b)=>a.threadId.localeCompare(b.threadId));
 return createHash('sha256').update(JSON.stringify({version:1,key,entries})).digest('hex');
}
function legacyDocument(doc,state){
 if(doc?.version!==1||doc.mode!=='one-time-frozen-legacy-import'||doc.readOnly!==true||
    !Array.isArray(doc.convoys)||doc.convoys.some(x=>!x||!ref(x))||
    new Set(doc.convoys.map(ref)).size!==doc.convoys.length)fail();
 const receipts=doc.retiredMonths??[];
 if(!Array.isArray(receipts)||new Set(receipts.map(x=>x.key)).size!==receipts.length)fail();
 for(const x of receipts){
  const closed=state.applied.find(c=>c.key===x.key&&c.closed);
  if(!closed||!Number.isSafeInteger(x.count)||x.count<=0||x.count>closed.registration?.total||!closed.registration||
    (Object.hasOwn(x,'legacyDigest')?!digest(x.legacyDigest):x.count!==closed.registration.total)||
    x.membershipDigest!==closed.membershipDigest||x.registrationDigest!==closed.registrationDigest||
    !digest(x.registrationDigest)||!digest(x.membershipDigest)||
    !Number.isFinite(Date.parse(x.retiredAt))||Date.parse(x.retiredAt)<+monthPeriod(x.key).end||
    doc.convoys.some(r=>month(r.eventDate)===x.key))fail();
 }
 return receipts;
}
// The existing report publisher commits an authenticated receipt only after
// independent readback. Verify the same exact Discord message again.
async function reportVerified(entry,closed,summary,get,now=Date.now()){
 if(!entry||entry.key!==closed.key||entry.convoysParticipated!==closed.total||
    entry.convoysWithConfirmedSlot!==summary.confirmedSlots||
    !ID.test(String(entry.discordMessageId||''))||!ID.test(String(entry.discordChannelId||''))||
    !ID.test(String(entry.publicationReceipt?.webhookId||''))||
    !(Date.parse(entry.publishedAt)>=+monthPeriod(closed.key).end)||Date.parse(entry.publishedAt)>now)return false;
 const message=await get('/channels/'+entry.discordChannelId+'/messages/'+entry.discordMessageId);
 if(checkMonthlyReceipt(message,entry,entry.publicationReceipt.webhookId)!==null)return false;
 const label=new Intl.DateTimeFormat('en-US',{month:'long',year:'numeric',timeZone:'UTC'}).format(monthPeriod(closed.key).start);
 const content=String(message.content||'');
 if(!content.includes('Kings Logistics — '+label+' Monthly Report')||content.includes('PREVIEW'))return false;
 const claims=content.match(/^Convoys Participated: \*\*(\d+)\*\*$/gm)||[];
 const slots=content.match(/^With Confirmed Kings Slot: \*\*(\d+)\*\*$/gm)||[];
 return claims.length===1&&slots.length===1&&claims[0]==='Convoys Participated: **'+closed.total+'**'&&
  slots[0]==='With Confirmed Kings Slot: **'+summary.confirmedSlots+'**';
}
async function plan({legacy,state,target,ledger,persistedLedger,report,overview,monthlyReport,get,now=Date.now()}){
 validateState(state);validateInventory(ledger);validateInventory(persistedLedger);
 if(state.pending!==null||!target.ownerMatches||!same(target.panel,projectedPanel(state.baseline,state.applied,now))||
    now-Date.parse(ledger.observedAt)>30*60000||Date.parse(ledger.observedAt)>now+60000||
    !Array.isArray(monthlyReport?.publishedMonths)||!Array.isArray(overview?.registeredConvoys)||
    typeof get!=='function')fail();
 const receipts=legacyDocument(legacy,state),current=new Date(now).toISOString().slice(0,7);
 const retired=new Set(receipts.map(x=>x.key)),removed=new Set(),results=[],add=[];
 for(const closed of state.applied.filter(x=>x.closed&&x.key<current&&!retired.has(x.key))){
  const key=closed.key,candidates=legacy.convoys.filter(x=>month(x.eventDate)===key);
  if(!candidates.length)continue;
  const wait=reason=>results.push({key,count:candidates.length,ready:false,reason});
  const end=+monthPeriod(key).end;
  if(now<end||!closed.registration||!digest(closed.membershipDigest)||!digest(closed.registrationDigest)){wait('closed-proof-required');continue;}
  const review=monthSourceReview(ledger,key,now,report);
  // Mixed months may retire ONLY the exact frozen Legacy subset. Center
  // originals remain untouched, and the complete monthly source must agree.
  if(!review.ready||review.legacy!==candidates.length||
     closed.registration.total!==review.center+review.legacy){wait('source-membership-review');continue;}
  const m=membership(ledger,key,now),summary=summarizePeriod(ledger,monthPeriod(key),now);
  if(m.digest!==closed.membershipDigest||m.total!==closed.total||
     !same(registrationSummary(ledger,key),closed.registration)||
     registrationMembership(ledger,key,now)!==closed.registrationDigest){wait('closed-membership-changed');continue;}
  const rows=registrationRows(ledger,key);
  const source=new Map(overview.registeredConvoys.filter(x=>x.source==='legacy-calendar').map(x=>[x.threadId,x]));
  const originals=new Map(candidates.map(x=>[ref(x),x]));
  const legacyRows=rows.filter(row=>row.source==='legacy-calendar');
  const savedBySource=new Map(registrationRows(persistedLedger,key).map(x=>[x.source+':'+x.threadId,x]));
  if(rows.length!==closed.registration.total||legacyRows.length!==candidates.length||
     savedBySource.size!==rows.length||rows.some(row=>{
      const prior=savedBySource.get(row.source+':'+row.threadId);
      return !prior||!same(facts(row),facts(prior))||Date.parse(prior.lastSeenAt)<end;
     })||legacyRows.some(row=>{
    const original=originals.get(row.threadId),currentSource=source.get(row.threadId);
    return !original||!currentSource||
      !terminal(row)||month(row.eventDate)!==key||
      (row.departureAtUtc&&row.departureAtUtc.slice(0,7)!==key)||
      String(row.eventId||'')!==String(original.eventId||'')||
      [original.eventUnix,original.departureUnix].some(v=>Number.isSafeInteger(Number(v))&&Number(v)>0&&Number(v)*1000>=now)||
      String(row.eventId||'')!==String(currentSource.eventId||'')||
      currentSource.status!==row.status||currentSource.eventDate!==row.eventDate;
  })){wait('durable-source-claims-not-yet-verified');continue;}
  // Refuse ambiguous/corrupt, unallocated or matching duplicate raw rows.
  if(candidates.some(x=>removed.has(ref(x))))fail();
  const matches=monthlyReport.publishedMonths.filter(x=>x.key===key);
  if(matches.length!==1||!await reportVerified(matches[0],closed,summary,get,now)){wait('official-monthly-report-not-verified');continue;}
  for(const x of candidates)removed.add(ref(x));
  add.push({key,count:candidates.length,membershipDigest:closed.membershipDigest,registrationDigest:closed.registrationDigest,legacyDigest:legacySubsetDigest(legacyRows,key),retiredAt:new Date(now).toISOString()});
  results.push({key,count:candidates.length,ready:true,reason:'official-report-and-statistics-verified'});
 }
 const document=removed.size?{...legacy,convoys:legacy.convoys.filter(x=>!removed.has(ref(x))),
  retiredMonths:[...receipts,...add].sort((a,b)=>a.key.localeCompare(b.key))}:legacy;
 legacyDocument(document,state);
 return {document,results,removed:removed.size};
}
// Only an exact committed Legacy subset receipt can explain retained
// originals that are no longer in the frozen input. Do not waive missing or
// stale Center threads, changed closed facts or unexplained source loss.
function verifiedRetiredLegacy(legacy,state,ledger,key,now){
 const receipts=legacyDocument(legacy,state);
 const receipt=receipts.find(x=>x.key===key);
 if(!receipt)return 0;
 const closed=state.applied.find(x=>x.closed&&x.key===key);
 const rows=registrationRows(ledger,key);
 const subset=rows.filter(x=>x.source==='legacy-calendar');
 if(subset.length!==receipt.count||rows.length!==closed.registration.total||
    registrationMembership(ledger,key,now)!==receipt.registrationDigest||
    membership(ledger,key,now).digest!==receipt.membershipDigest||
    subset.some(x=>x.lastSeenAt===ledger.observedAt||Date.parse(x.lastSeenAt)<+monthPeriod(key).end)||
    (receipt.legacyDigest?legacySubsetDigest(subset,key)!==receipt.legacyDigest:subset.length!==rows.length))return 0;
 return subset.length;
}
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const remote=p=>execFileSync('git',['show','origin/main:'+p],{maxBuffer:24*1024*1024});
async function main(){
 const token=process.env.DISCORD_BOT_TOKEN;
 if(!token)fail();
 const state=remoteState(),local=fs.readFileSync(LEGACY),prior=remote(LEGACY);
 if(!local.equals(prior))fail();
 const privateBytes=remote(PRIVATE),reportBytes=remote(MONTHLY);
 const privateState=decryptEventState(JSON.parse(privateBytes),process.env.EVENT_LEADERSHIP_STATE_KEY);
 const legacy=JSON.parse(local),monthlyReport=JSON.parse(reportBytes);
 const now=Date.now(),report=read('output/convoy-check-results.json'),overview=read('output/convoy-overview.json');
 if(inspect(report,read('data/convoy-completeness-state.json'),now).status!=='ok')fail();
 const get=async route=>{
  const response=await fetch('https://discord.com/api/v10'+route,{method:'GET',redirect:'error',
   headers:{Authorization:'Bot '+token},signal:AbortSignal.timeout(20000)});
  if(!response.ok)fail();return response.json();
 };
 const target=await discover(get);
 const ledger=mergeHistory(privateState.durableEventHistory,report,overview,now);
 const result=await plan({legacy,state,target,ledger,persistedLedger:privateState.durableEventHistory,report,overview,monthlyReport,get,now});
 for(const row of result.results)console.log('CONVOY_LEGACY_RETIREMENT '+row.key+' count='+row.count+' ready='+row.ready+' reason='+row.reason);
 if(result.removed){
  // Renew the main lease for all durable sources before preparing one
  // atomic modification to the frozen Legacy import, never Discord.
  const reread=remoteState();
  if(!same(reread,state)||!remote(LEGACY).equals(local)||!remote(MONTHLY).equals(reportBytes)||!remote(PRIVATE).equals(privateBytes))fail();
  fs.writeFileSync(LEGACY+'.tmp',JSON.stringify(result.document,null,2)+'\n');
  fs.renameSync(LEGACY+'.tmp',LEGACY);
 }
 console.log('CONVOY_LEGACY_RETIREMENT_PREPARED removed='+result.removed+' discordDeletion=false historicAggregatesRetained=true');
}
if(require.main===module)main().catch(()=>{console.error('CONVOY_LEGACY_RETIREMENT_UNVERIFIED');process.exitCode=1;});
module.exports={plan,reportVerified,verifiedRetiredLegacy};
