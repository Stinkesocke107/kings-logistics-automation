'use strict';
// Kings Event History #14 / Event Calendar #16 integration.
// Pure, in-memory, read-only: never approves, reserves, publishes or edits.
const {monthsFrom}=require('./event-capacity-pilot-source');
const {buildReviewAgenda}=require('./event-history-review-agenda');
const HISTORY_MONTHS=24;
function utcInstant(value){
  if(typeof value!=='string')return null;
  const source=value.trim();
  // Date.parse can normalize impossible civil dates (e.g. 30 February),
  // silently moving an original Event into another historical UTC month.
  // Accept only explicit ISO timestamps with an actual UTC offset.
  const match=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:\d{2})$/i.exec(source);
  if(!match)return null;
  const [,year,month,day,hour,minute,sec='00',fraction='',zone]=match;
  const [m,d,h,min,s]=[month,day,hour,minute,sec].map(Number);
  if(m<1||m>12||d<1||d>31||h>23||min>59||s>59)return null;
  let offsetMinutes=0;
  if(zone.toUpperCase()!=='Z'){
    const oh=Number(zone.slice(1,3)),om=Number(zone.slice(4,6));
    if(oh>14||om>59||(oh===14&&om!==0))return null;
    offsetMinutes=(zone[0]==='-'?-1:1)*(oh*60+om);
  }
  const millis=Date.parse(source);
  if(!Number.isFinite(millis)||millis<=0)return null;
  // Compare the original local civil time after reversing the offset.
  // This proves month/day/leap-day correctness, not merely parseability.
  const local=new Date(millis+offsetMinutes*60000).toISOString();
  const civil=year+'-'+month+'-'+day+'T'+hour+':'+minute+':'+sec;
  if(!local.startsWith(civil))return null;
  return millis;
}
function historyMonthKey(time){
  return new Date(time).toISOString().slice(0,7);
}
function relevantCenter(x){
  return x&&!x.ignored&&!x.testThread&&!x.error&&
    !/^\s*\[?test\]?(?:\s|[-_:])/i.test(String(x.name||''));
}
function summarizeOperations({report,overview,nowMs=Date.now()}={}){
  const calendar=monthsFrom({report,overview},nowMs);
  if(report?.mode!=='READ_ONLY'||calendar?.ready!==false||
    calendar.freeSlotsCertified!==false||calendar.months?.length!==12)
    throw Error('Unverified Kings Event source');
  const currentCenter=report.threads.filter(relevantCenter);
  const frozenLegacy=overview.registeredConvoys.filter(x=>x?.source==='legacy-calendar');
  const now=new Date(nowMs);
  const months=Array.from({length:HISTORY_MONTHS},(_,index)=>({
    utcMonth:new Date(Date.UTC(now.getUTCFullYear(),
      now.getUTCMonth()-(HISTORY_MONTHS-1-index),1)).toISOString().slice(0,7),
    centerClaims:0,legacyClaims:0,
    completedClaims:0,cancelledClaims:0,rescheduledClaims:0,
    centerOutcomeUnresolved:0
  }));
  const lookup=new Map(months.map(m=>[m.utcMonth,m]));
  let undatedCenter=0,undatedLegacy=0,otherPeriods=0;
  let pastCenterOutcomeUnresolved=0;
  const observed=new Set();
  function ingest(item,source){
    const date=utcInstant(source==='center'?
      (item.validation?.parsed?.departureAtUtc||item.departureAtUtc):
      item.departureAtUtc);
    if(date===null){
      if(source==='center')undatedCenter++;else undatedLegacy++;
      return;
    }
    // A future convoy in the current UTC month belongs to the forward
    // Calendar review, never the historical completed-month observation.
    if(date>nowMs){otherPeriods++;return;}
    const row=lookup.get(historyMonthKey(date));
    if(!row){otherPeriods++;return;}
    const id=String(item.threadId||item.legacyId||item.eventId||'');
    const key=source+':'+id;
    if(!id||observed.has(key))throw Error('Duplicate or unidentified Kings Event history source');
    observed.add(key);
    if(source==='center')row.centerClaims++;else row.legacyClaims++;
    // A past departure with Scheduled/Ready/Needs Info/Rescheduled or an
    // unknown status is NOT independently proven to have completed.
    // This is only a staff evidence-review flag, not a status mutation.
    if(source==='center'&&!['Completed','Cancelled','Canceled'].includes(item.status)){
      pastCenterOutcomeUnresolved++;
      row.centerOutcomeUnresolved++;
    }
    if(item.status==='Completed')row.completedClaims++;
    if(item.status==='Cancelled'||item.status==='Canceled')row.cancelledClaims++;
    if(item.status==='Rescheduled')row.rescheduledClaims++;
  }
  for(const x of currentCenter)ingest(x,'center');
  for(const x of frozenLegacy)ingest(x,'legacy');
  // Source coverage is deliberately only an inventory of observed claims.
  // A month without claims is a review gap, not proof that no convoy occurred.
  // A month with claims is NOT proof that all convoys were imported.
  // Source provenance by calendar month is not historic approval evidence.
  // Keep Center and frozen Legacy disjoint; an empty month is a source gap,
  // not proof that no convoy existed.
  const historyMonthsCenterOnly=months.filter(m=>
    m.centerClaims>0&&m.legacyClaims===0).length;
  const historyMonthsLegacyOnly=months.filter(m=>
    m.legacyClaims>0&&m.centerClaims===0).length;
  const historyMonthsBothSources=months.filter(m=>
    m.centerClaims>0&&m.legacyClaims>0).length;
  const historyMonthsWithSourceClaims=months.filter(m=>
    m.centerClaims+m.legacyClaims>0).length;
  const historyMonthsWithoutSourceClaims=HISTORY_MONTHS-
    historyMonthsWithSourceClaims;
  if(historyMonthsCenterOnly+historyMonthsLegacyOnly+
    historyMonthsBothSources!==historyMonthsWithSourceClaims)
    throw Error('Unverified Kings Event history provenance');
  const undatedHistoricalSourceClaims=undatedCenter+undatedLegacy;
  // Frozen Legacy may preserve future Calendar claims. Without original
  // Staff signoff or holds, they require review, NEVER certified free slots.
  const futureDatedLegacyHoldReview=calendar.months.reduce((sum,m)=>
    sum+m.legacyDatedKeptSeparate,0);
  const historySourceReadErrors=report.threads.filter(x=>x&&!x.ignored&&
    !x.testThread&&x.error).length;
  const future=calendar.months;
  const reviewAgenda=buildReviewAgenda({
    history:months,future,undatedCenter,undatedLegacy,nowMs
  });
  return {
    mode:'READ_ONLY_SOURCE_HISTORY_REVIEW',
    utcHistoryWindowMonths:HISTORY_MONTHS,history:months,
    datedCenterClaims:months.reduce((n,m)=>n+m.centerClaims,0),
    datedFrozenLegacyClaims:months.reduce((n,m)=>n+m.legacyClaims,0),
    undatedCenterClaims:undatedCenter,
    undatedLegacyClaims:undatedLegacy,
    undatedHistoricalSourceClaims,
    historyMonthsWithSourceClaims,
    historyMonthsWithoutSourceClaims,
    historyMonthsCenterOnly,historyMonthsLegacyOnly,historyMonthsBothSources,
    reviewAgenda,
    pastCenterOutcomeUnresolved,
    legacyClaimsNeedingOriginalEvidence:calendar.legacyClaims,
    futureDatedLegacyHoldReview,
    historySourceReadErrors,
    outsideHistoryWindowClaims:otherPeriods,
    futureWindowMonths:12,
    unclassifiedFutureCenterClaims:future.reduce((n,m)=>n+m.unclassified,0),
    unclassifiedFuturePlanningClaims:future.reduce((n,m)=>n+m.combinedPlanning.unclassified,0),
    futureDaysRequiringStaffReview:future.reduce((n,m)=>n+m.combinedPlanning.daysRequiringReview,0),
    futureDaysOverClaimedDailyLimit:future.reduce((n,m)=>n+m.combinedPlanning.daysOverDailyLimit,0),
    futureDaysWithShortDepartureGap:future.reduce((n,m)=>n+m.combinedPlanning.daysWithDepartureSpacingWarning,0),
    partnerMonthsOverClaimedLimit:future.filter(m=>m.combinedPlanning.partnerMonthlyOverLimit).length,
    externalMonthsOverClaimedLimit:future.filter(m=>m.combinedPlanning.externalMonthlyOverLimit).length,
    separateFrozenLegacyClaims:calendar.legacyClaims,
    original24MonthArchiveVerified:false,
    individualHistoricalDecisionsVerified:false,
    eventInvitationSourceLinked:false,
    freeSlotsCertified:false,eventChangesMade:0,bookingsCreated:0
  };
}
function compactLeadershipSection(report,overview,nowMs=Date.now()){
  let result;
  try{result=summarizeOperations({report,overview,nowMs});}
  catch{return '🗓️ **Calendar / Event History:** Source unverified. No available slots certified.';}
  return [
    '🗓️ **12-month Calendar review:** Unclassified: **'+
      result.unclassifiedFuturePlanningClaims+'** · UTC days needing review: **'+
      result.futureDaysRequiringStaffReview+'** · >3/day: **'+
      result.futureDaysOverClaimedDailyLimit+'** · 2h spacing review **'+
      result.futureDaysWithShortDepartureGap+'** · Partner months >30 **'+
      result.partnerMonthsOverClaimedLimit+'** · External months >30 **'+
      result.externalMonthsOverClaimedLimit+'**. Advisory source only.',
    '📚 **24-month Event History:** Source claims: Center **'+
      result.datedCenterClaims+'**, Legacy **'+
      result.datedFrozenLegacyClaims+'** · months with claims **'+
      result.historyMonthsWithSourceClaims+'/24** · months without source claims **'+
      result.historyMonthsWithoutSourceClaims+'** · undated **'+
      result.undatedHistoricalSourceClaims+'** · read errors **'+
      result.historySourceReadErrors+'**. Source inventory only; full historical coverage **not verified**. No available slots certified.',
    '🧾 **History evidence review:** past Center outcome unclear **'+
      result.pastCenterOutcomeUnresolved+'** · frozen Legacy claims requiring original evidence **'+
      result.legacyClaimsNeedingOriginalEvidence+'** · future dated Legacy holds to review **'+
      result.futureDatedLegacyHoldReview+'**. No historical Staff approvals verified.'
  ].join('\n');
}
function appendPrivateLeadershipReview(content,report,overview,nowMs=Date.now()){
  if(typeof content!=='string')throw Error('Invalid Event Leadership content');
  const full=content+'\n\n'+compactLeadershipSection(report,overview,nowMs);
  if(full.length<=1900)return full;
  const short='\n\n🗓️ Calendar / Event History: source review only; no available slots certified.';
  return content.length+short.length<=1900?content+short:content;
}
module.exports={summarizeOperations,compactLeadershipSection,
  appendPrivateLeadershipReview,utcInstant,historyMonthKey};

