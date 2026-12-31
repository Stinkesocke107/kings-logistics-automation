'use strict';
// Aggregate-only durable GitHub state. No names, thread IDs, URLs or source
// messages. A persisted pending revision is published, independently read
// back, then acknowledged. No Discord deletion is authorized here.
const fs=require('node:fs');
const {isDeepStrictEqual:same}=require('node:util');
const {execFileSync}=require('node:child_process');
const {decryptEventState}=require('./event-leadership-state');
const {mergeHistory,currentMonthParticipation,summarizePeriod,monthPeriod,registrationSummary}=require('./event-durable-history');
const {inspect}=require('./convoy-completeness');
const {membership,registrationMembership,monthSourceReview}=require('./convoy-monthly-membership');
const {discover,parsePanel,renderEmbeds,publishProjection,publishLiveProjection,confirmedMonthPreview,tuple,sum,safeStatisticsStage,safeEmbedShapeDiagnostic}=require('./convoy-statistics-existing-panel');
const PATH='data/convoy-statistics-monthly-state.json',START='2026-12';
const API='https://discord.com/api/v10';
const REFRESH_MS=18*3600000;
const MONTH=/^\d{4}-(0[1-9]|1[0-2])$/;
const count=n=>Number.isSafeInteger(n)&&n>=0&&n<=100000;
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys.slice().sort().join(',');
function fail(stage=''){throw Error('Convoy Statistics durable monthly state unverified'+(stage?' '+stage:''));}
function iso(v){
 if(typeof v!=='string'||!Number.isFinite(Date.parse(v))||new Date(v).toISOString()!==v)fail();
 return Date.parse(v);
}
function nextMonth(k){const d=new Date(k+'-01T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+1);return d.toISOString().slice(0,7);}
function row(key,counts,observedAt,closed,registration){
 return {key,total:counts.participated,kings:counts.kings,external:counts.external,other:counts.unclassified,categorySplit:{partner:counts.partner,external:counts.externalOnly},observedAt,closed,registration};
}
function validateRegistration(x){
 const r=x.registration;
 if(!exact(r,['total','kings','partner','external','unclassified','completed','cancelled','confirmedSlots'])||
    !Object.values(r).every(count)||r.total!==r.kings+r.partner+r.external+r.unclassified||
    r.total<r.cancelled+x.total||r.completed>r.total-r.cancelled||r.confirmedSlots>r.total-r.cancelled||
    r.kings<x.kings||r.unclassified<x.other||r.partner+r.external<x.external||
    (x.categorySplit&&(r.partner<x.categorySplit.partner||r.external<x.categorySplit.external)))fail();
}
function validateRows(rows){
 if(!Array.isArray(rows)||rows.length>84)fail();
 let expected=START;
 for(const x of rows){
  if(!exact(x,['key','total','kings','external','other','observedAt','closed',...(Object.hasOwn(x,'categorySplit')?['categorySplit']:[]),...(Object.hasOwn(x,'membershipDigest')?['membershipDigest']:[]),...(Object.hasOwn(x,'registration')?['registration']:[]),...(Object.hasOwn(x,'registrationDigest')?['registrationDigest']:[])])||
    (Object.hasOwn(x,'categorySplit')&&(!exact(x.categorySplit,['partner','external'])||![x.categorySplit.partner,x.categorySplit.external].every(count)||x.categorySplit.partner+x.categorySplit.external!==x.external))||
    (Object.hasOwn(x,'membershipDigest')&&(!x.closed||!/^[a-f0-9]{64}$/.test(x.membershipDigest)))||
    (Object.hasOwn(x,'registrationDigest')&&(!x.closed||!x.registration||!x.membershipDigest||!/^[a-f0-9]{64}$/.test(x.registrationDigest)))||
    !MONTH.test(x.key)||x.key!==expected||typeof x.closed!=='boolean'||
    ![x.total,x.kings,x.external,x.other].every(count)||x.total!==x.kings+x.external+x.other||
    iso(x.observedAt)<Number(monthPeriod(x.key).start)||
    (x.closed?iso(x.observedAt)<Number(monthPeriod(x.key).end):iso(x.observedAt)>=Number(monthPeriod(x.key).end))||
    (!x.closed&&x!==rows.at(-1)))fail();
  if(Object.hasOwn(x,'registration'))validateRegistration(x);
  expected=nextMonth(expected);
 }
 return rows;
}
function flattened(base){return Object.assign({},...Object.values(base.months));}
function validateBase(base){
 if(!exact(base,['total','years','months','platforms']))fail();
 const rows=flattened(base);
 if(Object.keys(rows).some(k=>!MONTH.test(k)||k>=START)||Object.keys(base.years).some(k=>!/^\d{4}$/.test(k)||k>START.slice(0,4)))fail();
 const roundtrip=parsePanel({embeds:renderEmbeds(base,{total:base.total,years:base.years,months:rows,changes:[]},{},Date.parse(START+'-01T00:00:00Z'))});
 if(!same(roundtrip,base))fail();
 return base;
}
function validateState(s){
 if(!exact(s,['version','baseline','applied','pending'])||s.version!==1)fail();
 validateBase(s.baseline);validateRows(s.applied);
 if(s.pending!==null){
  validateRows(s.pending);
  const closed=s.applied.filter(x=>x.closed);
  if(!same(s.pending.slice(0,closed.length),closed)||s.pending.length<s.applied.length)fail();
 }
 return s;
}
function checkOwnerBaseline(base,document,now){
 const preview=confirmedMonthPreview(base,document,now);
 if(preview.changes.some(x=>x.delta!==0||x.platformReconciliationRequired))fail();
}
function projection(base,rows){
 validateRows(rows);
 const years=Object.fromEntries(Object.entries(base.years).map(([k,v])=>[k,{...v}]));
 const months=flattened(base),changes=[];
 for(const x of rows){
  if(months[x.key])fail();
  const v=tuple(x.total,x.kings,x.external,x.other),y=x.key.slice(0,4);
  months[x.key]=v;years[y]=sum([years[y]||tuple(0,0,0),v]);
  changes.push({key:x.key,previous:0,delta:x.total,confirmed:x.total,platformReconciliationRequired:x.total>0});
 }
 const open=rows.at(-1);
 const split=open?.categorySplit;
 const categoryNote=split?' '+open.key+' classified non-Kings: Partner '+split.partner+' · External '+split.external+'. Earlier combined totals are not split.':'';
 const categorySplits=Object.fromEntries(rows.filter(x=>x.categorySplit).map(x=>[x.key,x.categorySplit]));
 const registrations=Object.fromEntries(rows.filter(x=>x.registration).map(x=>[x.key,x.registration]));
 return {total:sum(Object.values(years)),years,months,changes,categorySplits,registrations,registrationMonths:rows.length,baselineTotal:base.total.total,sourceStart:START,
  liveNote:(open&&!open.closed?'Current UTC month is updated from elapsed registered convoys.':'Monthly registered-convoy totals retained in GitHub.')+categoryNote};
}
function projectedPanel(base,rows,now){
 return parsePanel({embeds:renderEmbeds(base,projection(base,rows),{},now)});
}
function verifyExisting(state,target,document,now){
 try{validateState(state);}catch{fail('STATE_SCHEMA');}
 if(!target.ownerMatches)fail('PANEL_OWNER');
 try{checkOwnerBaseline(state.baseline,document,now);}catch{fail('OWNER_BASELINE');}
 const matches=rows=>same(target.panel,projectedPanel(state.baseline,rows,now));
 if(!matches(state.applied)&&!(state.pending&&matches(state.pending)))fail('PANEL_STATE_DRIFT');
 return {pending:state.pending!==null,appliedMonths:state.applied.length};
}
function prepareState(previous,target,document,ledger,now,originalReport=null){
 if(!target.ownerMatches)fail();
 const s=previous?validateState(previous):validateState({version:1,baseline:target.panel,applied:[],pending:null});
 checkOwnerBaseline(s.baseline,document,now);
 const matches=rows=>same(target.panel,projectedPanel(s.baseline,rows,now));
 if(s.pending!==null){
  if(!matches(s.applied)&&!matches(s.pending))fail();
  return s; // recover exact persisted revision before deriving another
 }
 if(!matches(s.applied))fail();
 const current=currentMonthParticipation(ledger,now);
 const currentKey=current.key;
 if(currentKey<START)fail();
 const closed=s.applied.filter(x=>x.closed);
 const previousOpen=s.applied.find(x=>!x.closed);
 let key=closed.length?nextMonth(closed.at(-1).key):START;
 const rows=[...closed];
 while(key<currentKey){
  // Never synthesize a closed month which has not been observed while open.
  // A missed reporting month needs explicit source reconciliation.
  if(!previousOpen||previousOpen.key!==key)fail();
  const sourceReview=monthSourceReview(ledger,key,now,originalReport);
  if(!sourceReview.ready)fail('MONTH_CLOSE_SOURCE_REVIEW');
  const p=summarizePeriod(ledger,monthPeriod(key),now);
  const c=row(key,{participated:p.participated,kings:p.types.kings,external:p.types.partner+p.types.external,partner:p.types.partner,externalOnly:p.types.external,unclassified:p.types.unclassified},ledger.observedAt,true,registrationSummary(ledger,key));
  if(c.total<previousOpen.total||
     (previousOpen.registration&&c.registration.total<previousOpen.registration.total))fail(); // unexplained historical loss, including cancelled registrations
  if(c.registration.total!==sourceReview.center+sourceReview.legacy)fail('MONTH_CLOSE_SOURCE_REVIEW');
  const m=membership(ledger,key,now);
  if(['total','kings','external','other'].some(k=>m[k]!==c[k]))fail();
  c.membershipDigest=m.digest;
  c.registrationDigest=registrationMembership(ledger,key,now);
  rows.push(c);key=nextMonth(key);
 }
 if(key!==currentKey)fail();
 const open=row(currentKey,current,ledger.observedAt,false,registrationSummary(ledger,currentKey));
 if(previousOpen?.key===currentKey&&iso(open.observedAt)<iso(previousOpen.observedAt))fail();
 rows.push(open);
 validateRows(rows);
 // Renew the actual observation at least daily even if totals did not move.
 // Otherwise the Central Overview 36h gate falsely becomes stale after quiet days.
 const values=a=>a.map(({observedAt,...x})=>x);
 if(same(values(rows),values(s.applied))&&previousOpen&&iso(open.observedAt)-iso(previousOpen.observedAt)<REFRESH_MS)return s;
 return validateState({...s,pending:rows});
}
function acknowledge(s,actual,now){
 validateState(s);
 if(!s.pending||!same(actual,projectedPanel(s.baseline,s.pending,now)))fail();
 return validateState({...s,applied:s.pending,pending:null});
}
function read(path){return JSON.parse(fs.readFileSync(path,'utf8'));}
function save(s){validateState(s);fs.writeFileSync(PATH,JSON.stringify(s,null,2)+'\n');}
function remoteState(){
 // Workflow must persist pending Git state before any Discord edit. Fetch and
 // compare exact committed bytes; a local-only file cannot authorize publish.
 execFileSync('git',['fetch','origin','main'],{stdio:'ignore'});
 const local=fs.readFileSync(PATH);
 const remote=execFileSync('git',['show','origin/main:'+PATH],{maxBuffer:1024*1024});
 if(!local.equals(remote))fail();
 return validateState(JSON.parse(remote));
}
async function main(){
 const token=process.env.DISCORD_BOT_TOKEN;
 if(!token)fail();
 const call=async(method,route,body)=>{
  const response=await fetch(API+route,{method,redirect:'error',
   headers:{Authorization:'Bot '+token,...(body?{'Content-Type':'application/json'}:{})},
   body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(20000)});
  if(!response.ok)fail();return response.json();
 };
 const get=route=>call('GET',route),patch=(route,body)=>call('PATCH',route,body);
 const now=Date.now(),document=read('data/convoy-statistics-confirmed-months.json');
 const target=await discover(get);
 if(process.argv[2]==='verify-existing'){
  // Deployment needs verifiable persisted panel identity, not a second
  // protected-report refresh. Actual fresh source and completeness are
  // mandatory in prepare before any monthly revision or Discord write.
  const proof=verifyExisting(read(PATH),target,document,now);
  console.log('CONVOY_STATISTICS_DURABLE_PANEL_PREFLIGHT_VERIFIED appliedMonths='+proof.appliedMonths+' pending='+proof.pending+' freshSourceRequiredForPrepare=true');
  console.log('CONVOY_STATISTICS_EMBED_SCHEMA_ONLY '+safeEmbedShapeDiagnostic(target.message.embeds));
  return;
 }
 if(process.argv[2]==='publish-live'){
  // Same already-verified Convoy run. Read-only durable baseline; the only
  // write is the existing statistics message's bounded live snapshot and
  // owner-confirmed annual summary, not the durable monthly state.
  const state=remoteState();
  verifyExisting(state,target,document,now);
  const liveNow=Date.now();
  const live=require('./event-live-planning').readLive(process.env.DRIVER_STATE_KEY,liveNow);
  const result=await publishLiveProjection({get,patch,target,live,document,runId:process.env.KINGS_CONVOY_LIVE_RUN_ID,now:liveNow,clock:Date.now});
  for(const r of document.years||[])console.log('CONVOY_STATISTICS_OWNER_ANNUAL_READBACK_VERIFIED year='+r.year+' confirmed='+r.total+' recorded='+target.panel.years[r.year].total);
  console.log('CONVOY_STATISTICS_SHARED_LIVE_READBACK_VERIFIED historicalStateUnchanged=true unchanged='+result.unchanged);
  return;
 }
 const report=read('data/monthly-report-state.json');
 if(process.argv[2]==='prepare'){
  const state=decryptEventState(read('data/event-leadership-report-state.json'),process.env.EVENT_LEADERSHIP_STATE_KEY);
  const original=read('output/convoy-check-results.json'),overview=read('output/convoy-overview.json');
  if(inspect(original,read('data/convoy-completeness-state.json'),now).status!=='ok')fail('FRESH_ORIGINAL_SOURCE');
  const ledger=mergeHistory(state.durableEventHistory,original,overview,now);
  // Existing open-month observation is a readiness check, never an early closure.
  const prior=fs.existsSync(PATH)?read(PATH):null;
  const keys=new Set([new Date(now).toISOString().slice(0,7),...(prior?.applied||[]).filter(x=>!x.closed).map(x=>x.key)]);
  for(const key of keys){
   const review=monthSourceReview(ledger,key,now,original);
   console.log('CONVOY_MONTH_SOURCE_REVIEW '+Object.entries(review).map(([k,v])=>k+'='+v).join(' ')+' deletionAuthorized=false');
  }
  const result=prepareState(prior,target,document,ledger,now,original);
  save(result);
  const open=(result.pending||result.applied).at(-1);
  console.log('CONVOY_MONTHLY_PREPARED '+open.key+' total='+open.total+' kings='+open.kings+' external='+open.external+' other='+open.other+' registered='+String(open.registration?.total??'unavailable')+' completed='+String(open.registration?.completed??'unavailable')+' cancelled='+String(open.registration?.cancelled??'unavailable')+' confirmedSlots='+String(open.registration?.confirmedSlots??'unavailable')+' pending='+Boolean(result.pending)+' cleanupAuthorized=false');
 }else if(process.argv[2]==='publish'){
  const state=remoteState();
  checkOwnerBaseline(state.baseline,document,now);
  const rows=state.pending||state.applied;
  if(!same(target.panel,projectedPanel(state.baseline,state.applied,now))&&!same(target.panel,projectedPanel(state.baseline,rows,now)))fail();
  const result=await publishProjection({get,patch,target,preview:projection(state.baseline,rows),baseline:state.baseline,report,document,now});
  const after=await discover(get);
  if(!after.ownerMatches||!same(after.panel,projectedPanel(state.baseline,rows,now)))fail();
  if(state.pending)save(acknowledge(state,after.panel,now));
  for(const r of document.years||[])console.log('CONVOY_STATISTICS_OWNER_ANNUAL_READBACK_VERIFIED year='+r.year+' confirmed='+r.total+' recorded='+after.panel.years[r.year].total);
  console.log('CONVOY_MONTHLY_STORED_READBACK_VERIFIED total='+result.total.total+' kings='+result.total.kings+' external='+result.total.external+' other='+(result.total.other||0)+' cleanupAuthorized=false');
 }else fail();
}
if(require.main===module)main().catch(error=>{
 const m=String(error?.message||'').match(/^Convoy Statistics durable monthly state unverified ([A-Z_]+)$/);
 const allowed=new Set(['STATE_SCHEMA','PANEL_OWNER','OWNER_BASELINE','PANEL_STATE_DRIFT','FRESH_ORIGINAL_SOURCE','MONTH_CLOSE_SOURCE_REVIEW']);
 console.error('CONVOY_MONTHLY_STATE_OR_PUBLICATION_UNVERIFIED '+(m&&allowed.has(m[1])?m[1]:safeStatisticsStage(error)));
 process.exitCode=1;
});
module.exports={validateState,projection,projectedPanel,prepareState,acknowledge,remoteState,verifyExisting};
