'use strict';
// Observable Discord Staff-role transitions, not employment/appointment dates.
// Existing encrypted Staff Updates state owns the day buckets. The public
// summary contains only aggregate period projections, never personal identities.
const DAY=86400000, GAP=45*60000, VERSION=1;
const KEYS=['joined','left','promotions','positionChanges','reviewRequired'];
const int=n=>Number.isSafeInteger(n)&&n>=0;
const date=s=>typeof s==='string'&&Number.isFinite(Date.parse(s))&&new Date(Date.parse(s)).toISOString()===s;
const day=s=>s.slice(0,10);
const zero=()=>Object.fromEntries(KEYS.map(k=>[k,0]));
function validateStatistics(state){
  if(!state||state.version!==VERSION||!date(state.startedAt)||!date(state.lastAt)||state.startedAt>state.lastAt||
    !Array.isArray(state.days)||!state.days.length||state.days.length>400)throw Error('Discord Staff statistics journal invalid.');
  let previous=null;
  for(const r of state.days){
    if(!date(r.firstAt)||!date(r.lastAt)||r.firstAt>r.lastAt||r.day!==day(r.firstAt)||r.day!==day(r.lastAt)||
      !int(r.startStaff)||!int(r.endStaff)||!int(r.observations)||!r.observations||!int(r.gaps)||
      !r.counts||KEYS.some(k=>!int(r.counts[k]))||
      r.endStaff!==r.startStaff+r.counts.joined-r.counts.left||
      (previous&&(r.day<=previous.day||r.startStaff!==previous.endStaff)))
      throw Error('Discord Staff statistics day invalid.');
    previous=r;
  }
  if(state.days[0].firstAt<state.startedAt||previous.lastAt!==state.lastAt)throw Error('Discord Staff statistics checkpoint invalid.');
  return state;
}
function recordStaffStatistics(previous,{at,priorAt=null,previousStaff,currentStaff,counts}){
  if(!date(at)||(priorAt!==null&&(!date(priorAt)||priorAt>at))||
    !int(previousStaff)||!int(currentStaff)||!counts||KEYS.some(k=>!int(counts[k]))||
    currentStaff!==previousStaff+counts.joined-counts.left)throw Error('Discord Staff statistics observation invalid.');
  if(previous){
    validateStatistics(previous);
    if(at<=previous.lastAt||priorAt!==previous.lastAt||previous.days.at(-1).endStaff!==previousStaff)
      throw Error('Discord Staff statistics checkpoint mismatch; refusing to double count.');
  }
  const rows=previous?previous.days.map(r=>({...r,counts:{...r.counts}})):[];
  let r=rows.at(-1);
  if(!r||r.day!==day(at)){
    r={day:day(at),firstAt:at,lastAt:at,startStaff:previousStaff,endStaff:previousStaff,observations:0,gaps:0,counts:zero()};
    rows.push(r);
  }
  if(priorAt&&Date.parse(at)-Date.parse(priorAt)>GAP)r.gaps++;
  r.lastAt=at;r.endStaff=currentStaff;r.observations++;
  for(const key of KEYS)r.counts[key]+=counts[key];
  return validateStatistics({version:VERSION,startedAt:previous?.startedAt||at,lastAt:at,days:rows.slice(-400)});
}
function periodBounds(nowMs){
  if(!Number.isSafeInteger(nowMs)||nowMs<=0)throw Error('Staff statistics period time invalid.');
  const d=new Date(nowMs);
  const today=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate());
  const week=today-((new Date(today).getUTCDay()+6)%7)*DAY;
  const month=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),1),prevMonth=Date.UTC(d.getUTCFullYear(),d.getUTCMonth()-1,1);
  return {today:[today,today+DAY],week:[week-7*DAY,week],month:[prevMonth,month]};
}
function periodProjection(state,start,end,nowMs){
  const first=new Date(start).toISOString().slice(0,10),last=new Date(end-DAY).toISOString().slice(0,10);
  const rows=state.days.filter(r=>r.day>=first&&r.day<=last);
  const base={start:new Date(start).toISOString(),endExclusive:new Date(end).toISOString(),observedDays:rows.length};
  if(!rows.length)return {...base,status:'unavailable',counts:null,startStaff:null,endStaff:null,firstObservedAt:null,lastObservedAt:null};
  const counts=zero();
  for(const row of rows)for(const k of KEYS)counts[k]+=row.counts[k];
  const elapsedEnd=Math.min(end,nowMs);
  const approxDays=Math.max(1,Math.ceil((elapsedEnd-start)/DAY));
  // Even well-covered polling is not a continuous audit log. Never call it
  // a complete history or infer an unobserved zero outside observed days.
  const partial=Date.parse(state.startedAt)>start||Date.parse(rows[0].firstAt)>start+GAP||
    Date.parse(rows.at(-1).lastAt)<elapsedEnd-GAP||rows.length<approxDays||
    rows.some(row=>row.gaps>0);
  return {...base,status:partial?'partial-observations':'observed-window',counts,
    startStaff:rows[0].startStaff,endStaff:rows.at(-1).endStaff,
    firstObservedAt:rows[0].firstAt,lastObservedAt:rows.at(-1).lastAt};
}
function projectStaffStatistics(state,nowMs=Date.now()){
  validateStatistics(state);
  if(!Number.isSafeInteger(nowMs)||nowMs<Date.parse(state.lastAt))throw Error('Staff statistics projection time invalid.');
  const bounds=periodBounds(nowMs);
  return {version:VERSION,source:'discord-staff-role-observations',startedAt:state.startedAt,lastObservedAt:state.lastAt,
    currentStaff:state.days.at(-1).endStaff,
    periods:Object.fromEntries(Object.entries(bounds).map(([k,[start,end]])=>[k,periodProjection(state,start,end,nowMs)]))};
}
function trustedStaffStatistics(summary,nowMs=Date.now()){
  const p=summary?.discordStatistics,updated=Date.parse(summary?.updatedAt||'');
  if(summary?.version!==1||summary.mode!=='live'||summary.authority!=='discord'||summary.positionSchema!=='discord-staff-positions-v2'||
    !int(summary.currentStaff)||!Number.isFinite(updated)||updated>nowMs||nowMs-updated>GAP||p?.version!==VERSION||
    p.source!=='discord-staff-role-observations'||!date(p.startedAt)||!date(p.lastObservedAt)||p.startedAt>p.lastObservedAt||
    Date.parse(p.lastObservedAt)>updated||updated-Date.parse(p.lastObservedAt)>GAP||nowMs-Date.parse(p.lastObservedAt)>GAP||
    p.currentStaff!==summary.currentStaff)return null;
  const bounds=periodBounds(nowMs);
  for(const [key,[start,end]] of Object.entries(bounds)){
    const r=p.periods?.[key];
    if(!r||r.start!==new Date(start).toISOString()||r.endExclusive!==new Date(end).toISOString()||
      !int(r.observedDays)||r.observedDays>(end-start)/DAY||!['unavailable','partial-observations','observed-window'].includes(r.status))return null;
    if(r.status==='unavailable'){
      if(r.observedDays!==0||r.counts!==null||r.startStaff!==null||r.endStaff!==null)return null;
    }else if(!r.observedDays||!int(r.startStaff)||!int(r.endStaff)||!r.counts||KEYS.some(k=>!int(r.counts[k]))||
      r.endStaff!==r.startStaff+r.counts.joined-r.counts.left||!date(r.firstObservedAt)||!date(r.lastObservedAt)||
      Date.parse(r.firstObservedAt)<start||Date.parse(r.lastObservedAt)>=end||r.firstObservedAt>r.lastObservedAt||
      r.lastObservedAt>p.lastObservedAt)return null;
  }
  return p;
}
// Active consumers must not silently accept the historical VTC classification.
function activeDiscordStaffSummary(summary,nowMs=Date.now()){
  const observed=Date.parse(summary?.updatedAt||'');
  if(summary?.version!==1||summary.mode!=='live'||summary.authority!=='discord'||summary.positionSchema!=='discord-staff-positions-v2'||
    summary.truckersmpCrossCheckMode!=='not-applicable-discord-only'||
    ['truckersmpCurrentStaff','crossConfirmedStaff','sourceMismatches','crossCheckSources'].some(k=>summary[k]!==null)||
    !int(summary.currentStaff)||!int(summary.staffWithConcretePosition)||!int(summary.staffWithKnownDepartment)||
    summary.staffWithConcretePosition>summary.currentStaff||summary.staffWithKnownDepartment>summary.currentStaff||
    !Number.isFinite(observed)||observed>nowMs||nowMs-observed>GAP)return null;
  return {count:summary.currentStaff,observedAt:summary.updatedAt,statistics:trustedStaffStatistics(summary,nowMs)};
}
function staffSummaryIntegrity(summary,nowMs=Date.now()){
  const active=activeDiscordStaffSummary(summary,nowMs);
  const checks=[
    {check:'discord-staff-source',ok:!!active,currentStaff:active?.count??null},
    {check:'discord-staff-period-source',ok:!!active?.statistics}
  ];
  const issues=[];
  if(!active)issues.push({id:'integrity-discord-staff-source',severity:'warning',system:'Staff Management',
    message:'Current Discord Staff-role summary is missing, stale or not verified Discord-only.'});
  else if(!active.statistics)issues.push({id:'integrity-discord-staff-period-source',severity:'warning',system:'Staff Management',
    message:'Discord Staff period projections are unavailable or invalid; current role count remains separately verified.'});
  return {checks,issues};
}
function verifiedDiscordStaffCount(overview,summary,nowMs=Date.now()){
  const checked=Date.parse(overview?.updatedAt||'');
  const candidates=[];
  if(overview?.version===1&&overview.organization?.source==='live-discord-observed-staff-organization'&&
    int(overview.totalStaff)&&overview.totalStaff===overview.organization.hierarchyStaff&&Number.isFinite(checked)&&checked<=nowMs&&nowMs-checked<=GAP)
    candidates.push({count:overview.totalStaff,observedAt:overview.updatedAt});
  const observed=Date.parse(summary?.updatedAt||'');
  if(summary?.version===1&&summary.mode==='live'&&summary.authority==='discord'&&summary.positionSchema==='discord-staff-positions-v2'&&
    int(summary.currentStaff)&&Number.isFinite(observed)&&observed<=nowMs&&nowMs-observed<=GAP)
    candidates.push({count:summary.currentStaff,observedAt:summary.updatedAt});
  return candidates.sort((a,b)=>Date.parse(b.observedAt)-Date.parse(a.observedAt))[0]||null;
}
// The canonical Staff dashboard independently observes the guild and binds the
// statistics generation it actually rendered. Counts alone cannot prove that
// two independently timed publications used the same observation.
// Copy only the already verified aggregate fields. A receipt must not
// serialize arbitrary source metadata or identity details into the public state.
function receiptStatistics(p){
  const copy=r=>({start:r.start,endExclusive:r.endExclusive,observedDays:r.observedDays,status:r.status,
    counts:r.counts?Object.fromEntries(KEYS.map(k=>[k,r.counts[k]])):null,startStaff:r.startStaff,endStaff:r.endStaff,
    firstObservedAt:r.status==='unavailable'?null:r.firstObservedAt,lastObservedAt:r.status==='unavailable'?null:r.lastObservedAt});
  return {version:p.version,source:p.source,startedAt:p.startedAt,lastObservedAt:p.lastObservedAt,currentStaff:p.currentStaff,
    periods:Object.fromEntries(['today','week','month'].map(k=>[k,copy(p.periods[k])]))};
}
function staffStatisticsObservation(summary,organization,nowMs=Date.now()){
  const active=activeDiscordStaffSummary(summary,nowMs);
  if(!active?.statistics)return {status:'unavailable',summaryUpdatedAt:null,observedAt:null};
  const matched=organization?.source==='live-discord-observed-staff-organization'&&
    organization.hierarchyStaff===summary.currentStaff&&
    organization.staffWithConcretePosition===summary.staffWithConcretePosition&&
    organization.staffWithKnownDepartment===summary.staffWithKnownDepartment;
  return {status:matched?'matched':'mismatch',summaryUpdatedAt:active.observedAt,observedAt:active.statistics.lastObservedAt,
    ...(matched?{statistics:receiptStatistics(active.statistics)}:{})};
}
function coordinatedStaffProjection(overview,summary,nowMs=Date.now()){
  const active=activeDiscordStaffSummary(summary,nowMs);
  const canonical=verifiedDiscordStaffCount(overview,null,nowMs);
  const currentObservation=staffStatisticsObservation(summary,overview?.organization,nowMs);
  const published=overview?.staffStatisticsObservation;
  let statistics=null;
  if(canonical&&currentObservation.status==='matched'&&published?.status==='matched'&&
    Number.isFinite(Date.parse(published.summaryUpdatedAt))&&Date.parse(published.summaryUpdatedAt)<=Date.parse(canonical.observedAt)&&
    Date.parse(published.summaryUpdatedAt)<=Date.parse(currentObservation.summaryUpdatedAt)){
    // A later poll can commit while the canonical message is being read back.
    // Use the actually published, still fresh generation, never silently
    // substitute the later statistics. The latest headcount/coverage must
    // still independently agree. Older receipts require an exact source match.
    if(published.statistics){
      const recorded=trustedStaffStatistics({...summary,updatedAt:published.summaryUpdatedAt,discordStatistics:published.statistics},nowMs);
      if(recorded&&recorded.lastObservedAt===published.observedAt)
        statistics=receiptStatistics(recorded);
    }else if(published.summaryUpdatedAt===currentObservation.summaryUpdatedAt&&published.observedAt===currentObservation.observedAt){
      statistics=currentObservation.statistics;
    }
  }
  const matched=!!statistics;
  return {matched,current:matched?canonical:verifiedDiscordStaffCount(overview,active?summary:null,nowMs),
    statistics,observation:matched?{status:'matched',summaryUpdatedAt:published.summaryUpdatedAt,observedAt:published.observedAt}:null};
}
function renderStaffPeriod(period){
  if(!period||period.status==='unavailable')return 'Unavailable — no verified Discord observation history for this UTC period.';
  const c=period.counts;
  return (period.status==='partial-observations'?'Partial polling coverage':'Observed polling window')+
    ' · '+period.observedDays+' UTC day(s)\nObserved start **'+period.startStaff+'** → end **'+period.endStaff+
    '** · Joined **'+c.joined+'** · Left **'+c.left+'** · Promotions **'+c.promotions+'** · Position changes **'+c.positionChanges+
    '** · Review indicators **'+c.reviewRequired+'**. Role observations only; not HR appointment proof.';
}
module.exports={staffStatisticsObservation,coordinatedStaffProjection,activeDiscordStaffSummary,staffSummaryIntegrity,recordStaffStatistics,validateStatistics,projectStaffStatistics,trustedStaffStatistics,verifiedDiscordStaffCount,renderStaffPeriod,periodBounds};
