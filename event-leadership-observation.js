'use strict';
// Private, aggregate-only Kings Event Center -> Calendar/History observation.
// This is NOT an Invitation Tracker, a booking engine or an approval source.
const {summarizeOperations,utcInstant}=require('./event-history-leadership-bridge');
const {trustedReviewAgenda}=require('./event-history-review-agenda');
const MAX_AGE_MS=36*60*60*1000;
const MAX_CLOCK_SKEW_MS=5*60*1000;
const COUNT_FIELDS=Object.freeze([
  'tracked','scheduled','readyForApproval','needsInformation','completed',
  'futureUnclassified','futureDaysRequiringReview',
  'futureDaysOverDailyLimit','futureDaysWithShortDepartureGap',
  'futurePartnerMonthsOver30','futureExternalMonthsOver30',
  'historyCenterClaims','historyLegacyClaims',
  'historyMonthsWithClaims','historyMonthsWithoutClaims',
  'historyMonthsCenterOnly','historyMonthsLegacyOnly','historyMonthsBothSources',
  'historyPastCenterOutcomeUnresolved','historyLegacyEvidencePending',
  'historyFutureLegacyHoldReview',
  'historyUndatedClaims','historyReadErrors'
]);
function eligible(item){
  return item&&!item.ignored&&!item.testThread&&!item.error&&
    !/^\s*\[?test\]?(?:\s|[-_:])/i.test(String(item.name||''));
}
function buildEventObservation(report,overview,nowMs=Date.now()){
  if(!Number.isSafeInteger(nowMs)||nowMs<=0)
    throw Error('Kings Event source unavailable');
  const review=summarizeOperations({report,overview,nowMs});
  const real=report.threads.filter(eligible);
  const count=status=>real.filter(e=>e.status===status).length;
  const observation=Object.freeze({
    version:1,observedAt:new Date(nowMs).toISOString(),
    sourceCompiledAt:overview.generatedAt,
    sourceReconciled:true,readOnly:true,
    historyVerified:false,staffApprovalsVerified:false,
    freeSlotsCertified:false,bookingsCreated:0,
    tracked:real.length,
    scheduled:count('Scheduled'),
    readyForApproval:count('Ready for Approval'),
    needsInformation:count('Needs Information'),
    completed:count('Completed'),
    futureUnclassified:review.unclassifiedFutureCenterClaims,
    futureDaysRequiringReview:review.futureDaysRequiringStaffReview,
    futureDaysOverDailyLimit:review.futureDaysOverClaimedDailyLimit,
    futureDaysWithShortDepartureGap:review.futureDaysWithShortDepartureGap,
    futurePartnerMonthsOver30:review.partnerMonthsOverClaimedLimit,
    futureExternalMonthsOver30:review.externalMonthsOverClaimedLimit,
    historyCenterClaims:review.datedCenterClaims,
    historyLegacyClaims:review.datedFrozenLegacyClaims,
    historyMonthsWithClaims:review.historyMonthsWithSourceClaims,
    historyMonthsWithoutClaims:review.historyMonthsWithoutSourceClaims,
    historyMonthsCenterOnly:review.historyMonthsCenterOnly,
    historyMonthsLegacyOnly:review.historyMonthsLegacyOnly,
    historyMonthsBothSources:review.historyMonthsBothSources,
    historyPastCenterOutcomeUnresolved:review.pastCenterOutcomeUnresolved,
    historyLegacyEvidencePending:review.legacyClaimsNeedingOriginalEvidence,
    historyFutureLegacyHoldReview:review.futureDatedLegacyHoldReview,
    historyUndatedClaims:review.undatedHistoricalSourceClaims,
    historyReadErrors:review.historySourceReadErrors,
    reviewAgenda:review.reviewAgenda
  });
  if(!trustedEventObservation(observation,nowMs))
    throw Error('Kings Event source integrity unavailable');
  return observation;
}
function trustedEventObservation(value,nowMs=Date.now()){
  if(!Number.isSafeInteger(nowMs)||nowMs<=0||
    !value||typeof value!=='object'||Array.isArray(value)||
    value.version!==1||value.sourceReconciled!==true||
    value.readOnly!==true||value.historyVerified!==false||
    value.staffApprovalsVerified!==false||value.freeSlotsCertified!==false||
    value.bookingsCreated!==0)return null;
  const observed=Date.parse(value.observedAt);
  const compiled=Date.parse(value.sourceCompiledAt);
  if(!Number.isFinite(observed)||!Number.isFinite(compiled)||
    !/Z$/.test(String(value.observedAt))||
    !/Z$/.test(String(value.sourceCompiledAt))||
    observed>nowMs+MAX_CLOCK_SKEW_MS||
    nowMs-observed>MAX_AGE_MS||
    compiled>observed+MAX_CLOCK_SKEW_MS||
    observed-compiled>30*60*1000)return null;
  // Older encrypted observations may not have a monthly agenda. Do not
  // invent an empty agenda; the dashboard marks it Unavailable until refresh.
  // Any supplied agenda is validated against the exact allowlisted schema
  // so private Event details cannot enter the encrypted aggregate.
  if(value.reviewAgenda!==undefined&&
    !trustedReviewAgenda(value.reviewAgenda))return null;
  if(COUNT_FIELDS.some(field=>!Number.isSafeInteger(value[field])||
    value[field]<0||value[field]>100000))return null;
  if(value.historyMonthsWithClaims+value.historyMonthsWithoutClaims!==24||
    value.historyMonthsCenterOnly+value.historyMonthsLegacyOnly+
      value.historyMonthsBothSources!==value.historyMonthsWithClaims||
    value.historyPastCenterOutcomeUnresolved>value.historyCenterClaims||
    value.historyLegacyEvidencePending<value.historyLegacyClaims||
    value.historyFutureLegacyHoldReview>value.historyLegacyEvidencePending||
    value.futurePartnerMonthsOver30>12||value.futureExternalMonthsOver30>12||
    value.futureDaysOverDailyLimit>value.futureDaysRequiringReview||
    value.futureDaysWithShortDepartureGap>value.futureDaysRequiringReview||
    value.readyForApproval>value.tracked||value.scheduled>value.tracked||
    value.needsInformation>value.tracked||value.completed>value.tracked||
    value.readyForApproval+value.scheduled+
      value.needsInformation+value.completed>value.tracked||
    value.historyReadErrors!==0)return null;
  return value;
}
// Separate encrypted-only operator pointers, not part of the aggregate observation.
// Never put original names, VTCs, messages or URLs into GitHub logs.
const {evaluate}=require('./convoy-planning-limits');
const REVIEW_LINK_LIMIT=12;
const THREAD_ID=/^\d{17,22}$/;
const CENTER_GUILD='1114967437788577792';
const CENTER_FORUM='1550619824005062697';
function buildEventRepairQueue(report,observation,nowMs=Date.now()){
  if(!trustedEventObservation(observation,nowMs)||
     report?.guildId!==CENTER_GUILD||report?.forumId!==CENTER_FORUM||
     !Array.isArray(report.threads))throw Error('Event repair source unverified');
  const groups={types:[],dates:[]};
  const seen=new Set();
  for(const row of report.threads){
    if(!eligible(row))continue;
    const id=String(row.threadId||'');
    const result=evaluate([row]);
    // Match the History source's UTC definition even for cancelled originals
    // or rows with a tentative display date but no verified departure.
    const kind=utcInstant(row.validation?.parsed?.departureAtUtc||row.departureAtUtc)===null
      ?'dates':result.unknownTypes.length?'types':null;
    if(!kind)continue;
    if(!THREAD_ID.test(id)||seen.has(id))throw Error('Event repair source identity unverified');
    seen.add(id);
    groups[kind].push(id);
  }
  return {
    version:1,observedAt:observation.observedAt,
    types:{total:groups.types.length,ids:groups.types.slice(0,REVIEW_LINK_LIMIT)},
    dates:{total:groups.dates.length,ids:groups.dates.slice(0,REVIEW_LINK_LIMIT)}
  };
}
function trustedEventRepairQueue(value,observation,nowMs=Date.now()){
  if(!trustedEventObservation(observation,nowMs)||!value||
     Object.keys(value).sort().join(',')!=='dates,observedAt,types,version'||
     value.version!==1||value.observedAt!==observation.observedAt)return null;
  const seen=new Set();
  for(const key of ['types','dates']){
    const g=value[key];
    if(!g||Object.keys(g).sort().join(',')!=='ids,total'||
      !Number.isSafeInteger(g.total)||g.total<0||g.total>observation.tracked||
      !Array.isArray(g.ids)||g.ids.length!==Math.min(g.total,REVIEW_LINK_LIMIT))return null;
    for(const id of g.ids){
      if(typeof id!=='string'||!THREAD_ID.test(id)||seen.has(id))return null;
      seen.add(id);
    }
  }
  if(value.types.total+value.dates.total>observation.tracked)return null;
  return value;
}
function renderEventRepairQueue(state,nowMs=Date.now()){
  const queue=trustedEventRepairQueue(state?.eventRepairQueue,state?.eventSourceObservation,nowMs);
  if(!queue)return 'Original Convoy Center repair list unavailable — check the next source refresh.';
  if(!queue.types.total&&!queue.dates.total)return 'Convoy Center: no observed missing types or unverified UTC departures. Legacy/history checks remain separate.';
  const lines=['Open originals in Convoy Center; confirm against organiser or Staff evidence.'];
  for(const [key,label] of [['types','Missing type'],['dates','Missing/invalid UTC departure']]){
    const g=queue[key];
    if(!g.total)continue;
    lines.push(label+' **'+g.total+'**: '+g.ids.map(id=>'<#'+id+'>').join(' ')+
      (g.total>g.ids.length?' (+'+(g.total-g.ids.length)+' more in Convoy Center)':''));
  }
  lines.push('Legacy/history checks remain separate.');
  const result=lines.join('\n');
  // The maximum combined pointer count is bounded; if it would not fit a
  // Discord field, fail explicitly instead of dropping an unknown number.
  if(result.length>1024)return 'Repair list exceeds one field — '+queue.types.total+
    ' missing type, '+queue.dates.total+' missing/invalid UTC departure. Review original Convoy Center records.';
  return result;
}
module.exports={buildEventObservation,trustedEventObservation,
  buildEventRepairQueue,trustedEventRepairQueue,renderEventRepairQueue,
  MAX_AGE_MS,COUNT_FIELDS};
