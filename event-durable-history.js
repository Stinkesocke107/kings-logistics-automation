'use strict';
// Private source inventory. Retains observed historical records, NOT proof
// of attendance, approval, a complete archive, or permission to delete.
// All rows are persisted only inside the existing AES Event state.
const {attendedRegisteredConvoysForPeriod,eventDateInMonth}=require('./convoy-participation');
const {reconcileSourceInventory}=require('./event-capacity-pilot-reconcile');
const {utcInstant}=require('./event-history-leadership-bridge');
const MAX_ROWS=20000;
const GUILD='1114967437788577792',FORUM='1550619824005062697';
const DAY=86400000;
const TYPES=new Set(['Kings Convoy','Partner Convoy','External Convoy']);
const SOURCES=new Set(['convoy-center','legacy-calendar']);
const STATUSES=new Set(['Scheduled','Completed','Cancelled','Canceled','Needs Information',
  'Ready for Approval','Submitted','Rescheduled','Legacy Past','Unknown','Other']);
function fail(){throw Error('Protected Event history source unverified');}
function validDate(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
  const n=Date.parse(value+'T00:00:00Z');
  return Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===value?value:null;
}
function bounded(value,max=250){
  return typeof value==='string'&&value.length<=max?value:null;
}
function observedTime(value){
  const n=utcInstant(value);
  return n===null?null:new Date(n).toISOString();
}
function normalize(row,at){
  if(!row||!SOURCES.has(row.source))fail();
  const thread=String(row.threadId||row.sourceThreadId||'');
  const event=String(row.eventId||'');
  const platform=String(row.platformId||'truckersmp').trim().toLowerCase();
  if(!/^[a-z0-9_-]{1,32}$/.test(platform)||
    !/^[a-zA-Z0-9:_-]{1,160}$/.test(thread)||
    (event&&!/^[a-zA-Z0-9:_-]{1,100}$/.test(event)))fail();
  return {
    source:row.source,legacy:row.source==='legacy-calendar',
    threadId:thread,eventId:event||null,platformId:platform,
    name:bounded(row.name),eventDate:validDate(row.eventDate),
    departureAtUtc:observedTime(row.departureAtUtc),
    eventType:typeof row.eventType==='string'?[...TYPES].find(type=>type.toLowerCase()===row.eventType.trim().replace(/\s+/g,' ').toLowerCase())||null:null,
    status:STATUSES.has(row.status)?row.status:'Other',
    confirmedKingsSlot:row.confirmedKingsSlot===true,
    route:bounded(row.route),server:bounded(row.server),game:bounded(row.game),
    lastSeenAt:at
  };
}
function identity(row){return row.eventId?'event:'+row.platformId+':'+row.eventId:'thread:'+row.source+':'+row.threadId;}
function sourceKey(row){return row.source+':'+row.threadId;}
function validateInventory(ledger){
  if(!ledger||ledger.version!==1||!observedTime(ledger.observedAt)||
    !Array.isArray(ledger.rows)||ledger.rows.length>MAX_ROWS||
    ledger.completeHistory!==false||ledger.attendanceVerified!==false||
    ledger.deletionAuthorized!==false)fail();
  const keys=new Set(),threads=new Set();
  for(const row of ledger.rows){
    const checked=normalize(row,row.lastSeenAt);
    if(JSON.stringify(checked)!==JSON.stringify(row)||
      !observedTime(row.lastSeenAt)||Date.parse(row.lastSeenAt)>Date.parse(ledger.observedAt)||
      keys.has(identity(row))||threads.has(sourceKey(row)))fail();
    keys.add(identity(row));threads.add(sourceKey(row));
  }
  return ledger;
}
function mergeHistory(previous,report,overview,nowMs=Date.now()){
  if(!Number.isSafeInteger(nowMs)||nowMs<=0)fail();
  const at=new Date(nowMs).toISOString();
  const created=utcInstant(report?.generatedAt);
  const finalized=utcInstant(report?.finalization?.finalizedAt);
  const compiled=utcInstant(overview?.generatedAt);
  if(created===null||finalized===null||compiled===null||
     created>finalized||finalized>compiled||compiled-created>60*60000)fail();
  if(report?.mode!=='READ_ONLY'||report.guildId!==GUILD||report.forumId!==FORUM||
     overview?.guildId!==GUILD||overview?.forumId!==FORUM||
     !reconcileSourceInventory(report,overview).ok||
     !observedTime(overview.generatedAt)||
     Date.parse(overview.generatedAt)>nowMs+60000||
     nowMs-Date.parse(overview.generatedAt)>30*60000)fail();
  if(previous){
    validateInventory(previous);
    if(Date.parse(previous.observedAt)>nowMs)fail();
  }
  const old=previous?.rows||[];
  const byId=new Map(old.map(row=>[identity(row),row]));
  const byThread=new Map(old.map(row=>[sourceKey(row),row]));
  const seen=new Set(),seenThreads=new Set();
  for(const original of overview.registeredConvoys){
    const row=normalize(original,at),id=identity(row),thread=sourceKey(row);
    if(seen.has(id)||seenThreads.has(thread))fail();
    seen.add(id);seenThreads.add(thread);
    const existing=byId.get(id),threadMatch=byThread.get(thread);
    if(threadMatch&&existing&&threadMatch!==existing)fail();
    // Never silently change an existing known event identity or duplicate a
    // previously thread-only entry when the official event ID is added.
    if(threadMatch&&threadMatch.eventId&&identity(threadMatch)!==id)fail();
    if(threadMatch&&identity(threadMatch)!==id)byId.delete(identity(threadMatch));
    // The current Convoy Center supersedes a matching frozen Legacy entry.
    // A subsequently resurfacing Legacy copy may not overwrite Center data.
    if(existing?.source==='convoy-center'&&row.source==='legacy-calendar')continue;
    if(existing&&existing.source===row.source&&sourceKey(existing)!==thread)fail();
    byId.set(id,row);
  }
  const rows=[...byId.values()].sort((a,b)=>identity(a).localeCompare(identity(b)));
  return validateInventory({version:1,observedAt:at,completeHistory:false,
    attendanceVerified:false,deletionAuthorized:false,rows});
}
// Read-only candidate preview. The inventory intentionally does not store
// all original Discord messages/attachments, so it CANNOT authorize deletion.
function cleanupPreview(ledger,report,nowMs=Date.now()){
  validateInventory(ledger);
  if(report?.mode!=='READ_ONLY'||report.guildId!==GUILD||report.forumId!==FORUM||
     !Array.isArray(report.threads)||report.threads.some(x=>x?.error)||
     nowMs-Date.parse(ledger.observedAt)>30*60000||
     Date.parse(ledger.observedAt)>nowMs+60000)fail();
  const now=new Date(nowMs);
  const boundary=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1);
  const saved=new Map(ledger.rows.filter(x=>x.source==='convoy-center')
    .map(x=>[x.threadId,x]));
  let candidates=0,unresolved=0;
  for(const thread of report.threads){
    if(!thread||thread.ignored||thread.testThread||/^\s*\[?test\]?(?:\s|[-_:])/i.test(String(thread.name||'')))continue;
    const departure=utcInstant(thread.validation?.parsed?.departureAtUtc||thread.departureAtUtc);
    if(departure===null||departure>=boundary)continue;
    const copy=saved.get(String(thread.threadId||''));
    const matches=copy&&copy.lastSeenAt===ledger.observedAt&&
      copy.status===thread.status&&String(copy.eventId||'')===String(thread.eventId||'')&&
      utcInstant(copy.departureAtUtc)===departure;
    if(matches&&thread.archived===true&&!thread.locked&&
       ['Completed','Cancelled','Canceled'].includes(thread.status))candidates++;
    else unresolved++;
  }
  return {candidates,unresolved,deletionAuthorized:false,
    fullOriginalBackupVerified:false,sourceClaimsOnly:true};
}
function monthPeriod(key){
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(key)))fail();
  const start=new Date(key+'-01T00:00:00Z');
  const end=new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+1,1));
  return {start,end};
}
function retainedParticipationRows(ledger){
  validateInventory(ledger);
  return ledger.rows.filter(row=>{
    if(row.lastSeenAt===ledger.observedAt)return true;
    const day=validDate(row.eventDate);
    return day!==null&&Date.parse(day+'T00:00:00Z')+DAY<=Date.parse(row.lastSeenAt);
  });
}
function participationFromHistory(ledger,period,nowMs=Date.now()){
  const rows=retainedParticipationRows(ledger);
  return attendedRegisteredConvoysForPeriod({registeredConvoys:rows,
    overall:{convoyReadErrors:0}},period,new Date(nowMs));
}
function summarizePeriod(ledger,period,nowMs=Date.now()){
  validateInventory(ledger);
  const start=Number(period.start),end=Number(period.end);
  if(!Number.isFinite(start)||!Number.isFinite(end)||start>=end||end>nowMs)fail();
  // Retain a removed record only as a past source claim when it had already
  // passed its original calendar day at last observation. Never transform a
  // missing future booking into assumed participation.
  const currentOrPast=retainedParticipationRows(ledger);
  const result=attendedRegisteredConvoysForPeriod({
    registeredConvoys:currentOrPast,overall:{convoyReadErrors:0}
  },period,new Date(nowMs));
  const selected=new Set(result.recordIds);
  const types={kings:0,partner:0,external:0,unclassified:0};
  let retained=0,cancelled=0;
  for(const row of currentOrPast){
    if(row.eventDate&&Date.parse(row.eventDate+'T00:00:00Z')>=start&&
      Date.parse(row.eventDate+'T00:00:00Z')<end&&/^cancelled|^canceled/i.test(row.status))cancelled++;
    const key=row.eventId?'event:'+row.platformId+':'+row.eventId:'thread:'+row.threadId;
    if(!selected.has(key))continue;
    if(row.lastSeenAt!==ledger.observedAt)retained++;
    const kind=row.eventType==='Kings Convoy'?'kings':row.eventType==='Partner Convoy'?'partner':
      row.eventType==='External Convoy'?'external':'unclassified';
    types[kind]++;
  }
  return {start:new Date(start).toISOString(),end:new Date(end).toISOString(),
    observedAt:ledger.observedAt,source:'retained-registered-past-source-claims',
    participated:result.count,confirmedSlots:result.confirmedSlotCount,
    undatedRegistered:result.undatedRegistered,cancelled,retained,types,
    historyComplete:false,attendanceVerified:false};
}
// Group actual dated claims into unique UTC reporting months, including the
// existing conservative Completed-thread date recovery. Do not extrapolate
// missing months or treat the totals as verified historical coverage.
function participationRollups(ledger,nowMs=Date.now()){
  const groups=new Map();
  const currentMonth=new Date(nowMs).toISOString().slice(0,7);
  for(const row of retainedParticipationRows(ledger)){
    let key=validDate(row.eventDate)?.slice(0,7)||null;
    if(!key&&!row.legacy&&row.status==='Completed'){
      try{
        const id=BigInt(row.threadId);
        if(id<=0n)continue;
        const created=new Date(Number((id>>22n)+1420070400000n));
        const candidate=created.toISOString().slice(0,7);
        if(eventDateInMonth(row,monthPeriod(candidate)))key=candidate;
      }catch{continue;}
    }
    if(!key||key>currentMonth)continue;
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(row);
  }
  const years={},yearTypes={};const allTypes={kings:0,partner:0,external:0,unclassified:0};let all=0,allConfirmed=0;
  for(const [key,rows] of groups){
    const value=attendedRegisteredConvoysForPeriod({registeredConvoys:rows,
      overall:{convoyReadErrors:0}},monthPeriod(key),new Date(nowMs));
    const year=key.slice(0,4);
    const target=years[year]||={participated:0,confirmedSlots:0};
    const selected=new Set(value.recordIds);
    const types=yearTypes[year]||={kings:0,partner:0,external:0,unclassified:0};
    for(const row of rows){
      const id=row.eventId?'event:'+row.platformId+':'+row.eventId:'thread:'+row.threadId;
      if(!selected.delete(id))continue;
      const kind=row.eventType==='Kings Convoy'?'kings':row.eventType==='Partner Convoy'?'partner':row.eventType==='External Convoy'?'external':'unclassified';
      types[kind]++;allTypes[kind]++;
    }
    if(selected.size)fail();
    target.participated+=value.count;
    target.confirmedSlots+=value.confirmedSlotCount;
    all+=value.count;allConfirmed+=value.confirmedSlotCount;
  }
  return {years,yearTypes,allTypes,allObserved:all,allConfirmedSlots:allConfirmed,historyComplete:false,
    attendanceVerified:false};
}
// All dated retained registrations for one UTC month, including future and
// cancelled entries. Separate source status and slot facts from elapsed
// reporting-policy claims and independently verified attendance (unavailable).
function registrationRows(ledger,key){
  const period=monthPeriod(key);
  return retainedParticipationRows(ledger).filter(row=>{
    const date=eventDateInMonth(row,period);
    return date&&date>=period.start&&date<period.end;
  });
}
function registrationSummary(ledger,key){
  const out={total:0,kings:0,partner:0,external:0,unclassified:0,completed:0,cancelled:0,confirmedSlots:0};
  for(const row of registrationRows(ledger,key)){
    const type=row.eventType==='Kings Convoy'?'kings':row.eventType==='Partner Convoy'?'partner':
      row.eventType==='External Convoy'?'external':'unclassified';
    out.total++;out[type]++;
    if(/^cancelled|^canceled/i.test(row.status)){out.cancelled++;continue;}
    if(row.status==='Completed')out.completed++;
    if(row.confirmedKingsSlot===true)out.confirmedSlots++;
  }
  return out;
}
// Current-month participation projection for the public statistics integration.
// This is a count of the existing CEO reporting policy, not individual attendance.
// Do not guess missing event categories or authorize cleanup/publication.
function currentMonthParticipation(ledger,nowMs=Date.now()){
  validateInventory(ledger);
  if(!Number.isSafeInteger(nowMs)||nowMs<=0||
     nowMs-Date.parse(ledger.observedAt)>36*3600000||
     Date.parse(ledger.observedAt)>nowMs+60000)fail();
  const key=new Date(nowMs).toISOString().slice(0,7);
  const period=monthPeriod(key);
  const rows=retainedParticipationRows(ledger);
  const result=attendedRegisteredConvoysForPeriod({registeredConvoys:rows,overall:{convoyReadErrors:0}},period,new Date(nowMs));
  const selected=new Set(result.recordIds);
  const types={kings:0,partner:0,external:0,unclassified:0};
  for(const row of rows){
    const id=row.eventId?'event:'+row.platformId+':'+row.eventId:'thread:'+row.threadId;
    if(!selected.has(id))continue;
    const type=row.eventType==='Kings Convoy'?'kings':row.eventType==='Partner Convoy'?'partner':
      row.eventType==='External Convoy'?'external':'unclassified';
    types[type]++;
  }
  if(Object.values(types).reduce((a,b)=>a+b,0)!==result.count)fail();
  return {key,observedAt:ledger.observedAt,participated:result.count,
    kings:types.kings,partner:types.partner,externalOnly:types.external,external:types.partner+types.external,unclassified:types.unclassified,
    classificationComplete:types.unclassified===0,source:'registered-past-kings-convoys',
    closed:false,publicationAuthorized:false,deletionAuthorized:false};
}
function completedPeriods(ledger,nowMs=Date.now()){
  validateInventory(ledger);
  const now=new Date(nowMs);
  const monthEnd=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1));
  const monthKeys=Array.from({length:24},(_,i)=>new Date(Date.UTC(
    monthEnd.getUTCFullYear(),monthEnd.getUTCMonth()-24+i,1)).toISOString().slice(0,7));
  const day=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate());
  const end=new Date(day-((now.getUTCDay()+6)%7)*DAY);
  const start=new Date(Number(end)-7*DAY);
  return {week:{key:start.toISOString().slice(0,10),...summarizePeriod(ledger,{start,end},nowMs)},
    months:monthKeys.map(key=>({key,...summarizePeriod(ledger,monthPeriod(key),nowMs)}))};
}
// Dashboard derives closed periods from the encrypted inventory, never from
// falsely marked publication keys. Stale source cannot appear as a fresh zero.
function periodDashboard(state,nowMs=Date.now()){
  const ledger=state?.durableEventHistory;
  if(!ledger)return null;
  try{
    validateInventory(ledger);
    const age=nowMs-Date.parse(ledger.observedAt);
    if(age< -60000||age>36*3600000)return null;
    const periods=completedPeriods(ledger,nowMs);
    const month=periods.months.at(-1),week=periods.week;
    const rollups=participationRollups(ledger,nowMs);
    const year=new Date(nowMs).getUTCFullYear();
    const yearCount=rollups.years[String(year)]?.participated||0;
    const render=p=>p.key+' · Registered past **'+p.participated+
      '** · Confirmed slot **'+p.confirmedSlots+'** · Cancelled **'+p.cancelled+
      '**\n'+(p.retained?'Retained source claims **'+p.retained+'** · ':'')+
      'Source claims only; coverage unverified.';
    const cleanup=state.eventCleanupPreview;
    const validCleanup=cleanup?.observedAt===ledger.observedAt&&
      cleanup.deletionAuthorized===false&&cleanup.fullOriginalBackupVerified===false&&
      Number.isSafeInteger(cleanup.candidates)&&cleanup.candidates>=0;
    const monthTypes='\nKings **'+month.types.kings+'** · Partner **'+month.types.partner+
      '** · External **'+month.types.external+'** · Unclassified **'+month.types.unclassified+'**';
    const totals='\n'+year+' YTD **'+yearCount+'** · All observed **'+rollups.allObserved+'**';
    return {week:render(week),month:render(month)+monthTypes+totals+(validCleanup?
      '\nCleanup preview: **'+cleanup.candidates+'** archived candidates; deletion disabled.':'')};
  }catch{return null;}
}
module.exports={mergeHistory,validateInventory,completedPeriods,summarizePeriod,monthPeriod,periodDashboard,participationFromHistory,cleanupPreview,participationRollups,currentMonthParticipation,registrationSummary,registrationRows};
