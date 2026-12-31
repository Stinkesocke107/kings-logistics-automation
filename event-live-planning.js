'use strict';
// Private, aggregate-only live projection, owned by the existing Convoy
// Checker. This independent encrypted file never edits Staff decisions,
// historical reports, invitation records, message pointers or review codes.
const fs=require('node:fs');
const {createHash,randomBytes,createCipheriv,createDecipheriv}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {generation,publicReceipt,CALENDAR_FILE,RECEIPT_FILE,MAX_AGE_MINUTES}=require('./convoy-generation');
const {verifiedUtcInstant}=require('./convoy-time-utils');
const {planningGeneration,pending}=require('./convoy-planning-alerts');
const {buildEventObservation}=require('./event-leadership-observation');
const {mergeHistory,registrationSummary,currentMonthParticipation}=require('./event-durable-history');
const {managementParticipationPlan,trustedParticipationPlan}=require('./convoy-participation');
const {readInvitationTracker,trustedInvitationObservation}=require('./event-invitation-tracker-source');
const {nextInvitationHistory}=require('./event-invitation-history');
const FILE='data/event-live-planning.json';
const COUNTS=['tracked','scheduled','readyForApproval','needsInformation','completed',
  'futureUnclassified','futureDaysRequiringReview','futureDaysOverDailyLimit',
  'futureDaysWithShortDepartureGap','futurePartnerMonthsOver30','futureExternalMonthsOver30',
  'currentNotices'];
const META=['version','runId','sourceAt','finalizedAt','overviewAt','overviewReadbackAt','calendarVerifiedAt'];
const STAT_COUNTS=['total','kings','partner','external','unclassified','completed','cancelled','confirmedSlots','elapsed','undated'];
function trustedStatistics(value){
  if(!value||Object.keys(value).sort().join(',')!==['month',...STAT_COUNTS].sort().join(',')||
    typeof value.month!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(value.month)||
    STAT_COUNTS.some(k=>!Number.isSafeInteger(value[k])||value[k]<0||value[k]>100000)||
    value.total!==value.kings+value.partner+value.external+value.unclassified||
    ['elapsed','completed','confirmedSlots'].some(k=>value[k]+value.cancelled>value.total))return null;
  return value;
}
function currentStatistics(report,overview,asOf){
  // This is a source snapshot, NOT the retained/closed monthly ledger.
  // Never publish source IDs, event details or an inferred attendance count.
  const inventory=mergeHistory(null,report,overview,asOf);
  // Align the live month with the Calendar's verified UTC departure.
  // Date-only source claims remain date-only; no month inferred for undated
  // titles. Historic policy and durable source records remain unchanged.
  const dated=inventory.rows.map(row=>({...row,eventDate:row.departureAtUtc?
    row.departureAtUtc.slice(0,10):row.eventDate})).filter(row=>row.eventDate!==null);
  const ledger={...inventory,rows:dated};
  const current=currentMonthParticipation(ledger,asOf);
  const statistics={month:current.key,...registrationSummary(ledger,current.key),elapsed:current.participated,
    undated:inventory.rows.length-dated.length};
  if(!trustedStatistics(statistics))throw Error('Live statistics source unverified');
  return statistics;
}
// The current scan is independent from the retained invitation ledger. Raw
// replies/thread identities exist only in process memory for reconciliation.
const INVITE_SCAN_MS=45000;
function trustedLiveInvitation(value,now=Date.now(),notBefore=0){
  if(!value||Object.keys(value).sort().join(',')!=='followUp,observation')return null;
  const i=trustedInvitationObservation(value.observation,now);
  const t=verifiedUtcInstant(i?.observedAt);
  if(!i||t===null||t<notBefore||t>now+60000||t<now-MAX_AGE_MINUTES*60000)return null;
  const f=value.followUp;
  if(!i.tagSchemaVerified)return f===null?value:null;
  if(!f||Object.keys(f).sort().join(',')!=='notRecorded,pending'||
     !Number.isSafeInteger(f.pending)||f.pending<0||f.pending>i.recordedPending||
     !Number.isSafeInteger(f.notRecorded)||f.notRecorded<0||f.notRecorded>i.replyNotRecorded||
     ((i.ongoingThreads+i.doneThreads===0)&&(f.pending+f.notRecorded!==0)))return null;
  return value;
}
function invitationProjection(observation,snapshot,now=Date.now()){
  // Reuse the existing provenance/duplicate/conflicting-response validator,
  // but do not append to or publish the historical inventory here.
  const verified=nextInvitationHistory(null,null,snapshot,observation);
  const followUp=observation.tagSchemaVerified?{pending:0,notRecorded:0}:null;
  if(followUp){
    for(const row of verified.rows){
      if(!['Invites Ongoing','Invites Done'].includes(row.lifecycle))continue;
      const vtcs=new Map();
      for(const entry of row.replies){
        if(!vtcs.has(entry.vtcId))vtcs.set(entry.vtcId,new Set());
        if(entry.response!=='not-recorded')vtcs.get(entry.vtcId).add(entry.response);
      }
      for(const labels of vtcs.values()){
        if(labels.size!==1)followUp.notRecorded++;
        else if(labels.has('pending'))followUp.pending++;
      }
    }
  }
  const value={observation,followUp};
  if(!trustedLiveInvitation(value,now))throw Error('Live invitation source unverified');
  return value;
}
async function captureLiveInvitation({report,token,tagIds,read=readInvitationTracker,transport=fetch,clock=Date.now}){
  // Bound the added GET-only pass so a failing/rate-limited Invitation Forum
  // cannot stop the independent Convoy/Calendar/Statistics publication.
  const timeout=AbortSignal.timeout(INVITE_SCAN_MS);
  try{
    if(report?.mode!=='READ_ONLY')return null;
    let snapshot=null;
    const observation=await read({token,tagIds,centerReport:report,nowMs:clock(),
      transport:(url,options)=>{
        if(options.method!=='GET'||timeout.aborted)throw Error('Invitation scan stopped');
        return transport(url,{...options,signal:AbortSignal.any([options.signal,timeout])});
      },onPrivateInventory:value=>{snapshot=value;}});
    if(timeout.aborted)return null;
    return invitationProjection(observation,snapshot,clock());
  }catch{return null;}
}
function trusted(value,now=Date.now()){
  if(!value||![1,2,3,4].includes(value.version)||
    Object.keys(value).sort().join(',')!==[...META,...COUNTS,...(value.version>=2?['statistics']:[]),...(value.version>=3?['invitation']:[]),...(value.version>=4?['participationPlan']:[])].sort().join(',')||typeof value.runId!=='string'||!/^\d{1,20}$/.test(value.runId)||
    COUNTS.some(k=>!Number.isSafeInteger(value[k])||value[k]<0||value[k]>100000))return null;
  const times=['sourceAt','finalizedAt','overviewAt','calendarVerifiedAt','overviewReadbackAt']
    .map(k=>verifiedUtcInstant(value[k]));
  if(times.some((t,i)=>t===null||t>now+60000||t<now-MAX_AGE_MINUTES*60000||(i>0&&t<times[i-1])))return null;
  if(value.scheduled+value.readyForApproval+value.needsInformation+value.completed>value.tracked||
    value.futureDaysOverDailyLimit>value.futureDaysRequiringReview||
    value.futureDaysWithShortDepartureGap>value.futureDaysRequiringReview||
    value.futurePartnerMonthsOver30>12||value.futureExternalMonthsOver30>12)return null;
  if(value.version>=2&&(!trustedStatistics(value.statistics)||
    value.statistics.month!==value.overviewReadbackAt.slice(0,7)))return null;
  if(value.version>=3&&value.invitation!==null&&!trustedLiveInvitation(value.invitation,now,times[4]))return null;
  if(value.version>=4&&(!trustedParticipationPlan(value.participationPlan)||
    value.participationPlan.month!==value.overviewAt.slice(0,7)||
    value.participationPlan.month!==value.statistics.month))return null;
  return value;
}
function build({report,overview,calendar,receipt,planning,ledger,runId,invitation=null,now=Date.now()}){
  const gen=generation(overview,now);
  if(!gen||report.generatedAt!==gen.sourceAt||report.finalization?.finalizedAt!==gen.finalizedAt||
    !receipt||!isDeepStrictEqual(receipt,publicReceipt(overview,calendar,Date.parse(receipt.overviewReadbackAt)))||
    ledger?.version!==1||!Array.isArray(ledger.sent)||
    ledger.sent.some(k=>typeof k!=='string'||!/^[a-f0-9]{24}$/.test(k)))throw Error('Live planning proof unverified');
  const notices=planningGeneration(planning,overview,calendar,now);
  if(pending(notices,ledger).length)throw Error('Live planning warning persistence incomplete');
  const observed=buildEventObservation(report,overview,now);
  const participationPlan=managementParticipationPlan(report,overview);
  if(!participationPlan||!isDeepStrictEqual(overview.managementParticipationPlan,participationPlan))
    throw Error('Shared management participation plan unverified');
  const value={version:4,runId,...gen,calendarVerifiedAt:receipt.calendarVerifiedAt,
    overviewReadbackAt:receipt.overviewReadbackAt,currentNotices:pending(notices,{sent:[]}).length,
    statistics:currentStatistics(report,overview,Date.parse(receipt.overviewReadbackAt)),invitation,participationPlan};
  for(const key of COUNTS)if(key!=='currentNotices')value[key]=observed[key];
  if(!trusted(value,now))throw Error('Live planning source unverified');
  return value;
}
function key(secret){
  if(typeof secret!=='string'||Buffer.byteLength(secret)<32)throw Error('Live planning key unavailable');
  return createHash('sha256').update('kings-event-live-planning-v1\0').update(secret).digest();
}
function encode(value,secret,now=Date.now()){
  if(!trusted(value,now))throw Error('Live planning source unverified');
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(secret),iv);
  const ciphertext=Buffer.concat([cipher.update(JSON.stringify(value)),cipher.final()]);
  return {version:1,encrypted:true,algorithm:'aes-256-gcm',iv:iv.toString('base64'),
    authTag:cipher.getAuthTag().toString('base64'),ciphertext:ciphertext.toString('base64')};
}
function decode(container,secret,now=Date.now()){
  if(container?.version!==1||container.encrypted!==true||container.algorithm!=='aes-256-gcm')return null;
  try{
    const decipher=createDecipheriv('aes-256-gcm',key(secret),Buffer.from(container.iv,'base64'));
    decipher.setAuthTag(Buffer.from(container.authTag,'base64'));
    return trusted(JSON.parse(Buffer.concat([decipher.update(Buffer.from(container.ciphertext,'base64')),decipher.final()]).toString()),now);
  }catch{return null;}
}
function readLive(secret,now=Date.now(),read=fs.readFileSync){
  try{return decode(JSON.parse(read(require('node:path').join(__dirname,FILE),'utf8')),secret,now);}
  catch{return null;}
}
async function main(){
  const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
  const report=read('output/convoy-check-results.json'),receipt=read(RECEIPT_FILE);
  const scanned=await captureLiveInvitation({report,token:process.env.DISCORD_BOT_TOKEN,tagIds:process.env.DISCORD_INVITATION_TAG_IDS||null});
  const invitation=trustedLiveInvitation(scanned,Date.now(),Date.parse(receipt.overviewReadbackAt));
  const value=build({report,invitation,overview:read('output/convoy-overview.json'),
    calendar:read(CALENDAR_FILE),receipt,planning:read('output/convoy-planning-limits.json'),
    ledger:fs.existsSync('data/convoy-planning-alert-state.json')?read('data/convoy-planning-alert-state.json'):{version:1,sent:[]},
    runId:process.env.GITHUB_RUN_ID});
  fs.writeFileSync(FILE+'.tmp',JSON.stringify(encode(value,process.env.DRIVER_STATE_KEY))+'\n');
  fs.renameSync(FILE+'.tmp',FILE);
  if(!isDeepStrictEqual(readLive(process.env.DRIVER_STATE_KEY),value))throw Error('Encrypted projection readback mismatch');
  console.log('CONVOY_MANAGEMENT_PARTICIPATION_PLAN_VERIFIED '+JSON.stringify(value.participationPlan));
  console.log(invitation?(invitation.observation.tagSchemaVerified?'EVENT_LIVE_INVITATION_SOURCE_VERIFIED':'EVENT_LIVE_INVITATION_TAGS_UNVERIFIED'):'EVENT_LIVE_INVITATION_SOURCE_UNAVAILABLE');
}
if(require.main===module)main().catch(()=>{console.error('EVENT_LIVE_PLANNING_SOURCE_UNVERIFIED');process.exitCode=1;});
module.exports={FILE,trusted,trustedStatistics,currentStatistics,trustedLiveInvitation,invitationProjection,captureLiveInvitation,build,encode,decode,readLive};
