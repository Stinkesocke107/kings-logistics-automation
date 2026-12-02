'use strict';
// Pure, advisory-only planning rules. No Discord writes or status changes.
// The binding Kings Event Capacity policy applies to ALL UTC days alike.
// These are ADVISORY source-claim thresholds, not booking permissions.
const LIMITS = Object.freeze({
  dailyTotal: 3, partnerMonthly: 30, externalMonthly: 30,
  kingsMonthly: null, separationMinutes: 120
});
const TYPES = new Set(['Kings Convoy', 'Partner Convoy', 'External Convoy']);
// A Kings-hosted event is publicly verifiable from the authoritative
// TruckersMP event's VTC host. Never infer Kings partner/friend status here:
// private Kings relations cannot be embedded in a public source repository.
function publiclyVerifiedKingsHost(original) {
  if (!original?.truckersmpSync?.ok || !original.truckersmpSync.authoritative) return null;
  const event = original.truckersmp;
  const eventId = String(original.eventId || '').trim();
  if (!eventId || !event || String(event.id || '') !== eventId) return null;
  const normalized = String(event.hostVtc || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return normalized === 'kings logistics' ? { type: 'Kings Convoy', eventId } : null;
}
function typeOf(value) {
  const valueText = String(value || '').trim().toLowerCase();
  return [...TYPES].find(type => type.toLowerCase() === valueText) || null;
}
function dateFrom(value) {
  const text=String(value||'');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(text))return null;
  const ms=Date.parse(text+'T00:00:00Z');
  return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===text?text:null;
}
// TruckersMP supplies UTC timestamps like "2027-03-20 16:00:00" without
// a timezone suffix. Only this known API format may omit an explicit zone.
function departureMsFrom(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  const tmpUtc = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/.exec(raw);
  const normalized = tmpUtc ? tmpUtc[1] + 'T' + tmpUtc[2] + 'Z' : raw;
  if (!/(?:Z|[+-]\d{2}:\d{2})$/i.test(normalized)) return NaN;
  const timestamp = Date.parse(normalized);
  if (!Number.isFinite(timestamp)) return NaN;
  if (tmpUtc && new Date(timestamp).toISOString().slice(0, 19) !== tmpUtc[1] + 'T' + tmpUtc[2]) return NaN;
  return timestamp;
}
function evaluate(input, {includeUnclassified=false}={}) {
  const records = [], seen = new Set(), unknownTypes = [], missingDepartures = [], resolvedEventTypes = [], duplicateSourceClaims = [], unidentifiedSourceClaims = [];
  let undatedSourceClaims = 0;
  for (const original of input || []) {
    if (!original || original.ignored || original.error || original.testThread || /^\s*\[?test\]?(?:\s|[-_:])/i.test(original.name || '')) continue;
    if (/^(Cancelled|Canceled)$/i.test(String(original.status || ''))) continue;
    let type = typeOf(original.validation?.parsed?.eventType || original.eventType);
    const verified = type ? null : publiclyVerifiedKingsHost(original);
    if (verified) type = verified.type;
    const rawStart = original.departureAtUtc || original.validation?.parsed?.departureAtUtc;
    const departureMs = departureMsFrom(rawStart);
    // A verified departure instant always determines the actual UTC planning
    // day/month, even if the display eventDate is in another timezone.
    // When no departure is verified, retain the tentative day only for
    // conservative Staff review. This never certifies a free slot.
    const date = Number.isFinite(departureMs)
      ? new Date(departureMs).toISOString().slice(0,10)
      : dateFrom(original.validation?.parsed?.eventDate || original.eventDate);
    if (!date) {
      // Missing or invalid original calendar dates must not vanish silently.
      // With no trustworthy UTC day, aggregate only the total for private
      // Staff triage; never invent a date, a slot or an Event approval.
      undatedSourceClaims++;
      continue;
    }
    const eventIdentity = String(original.eventId || '').trim();
    const sourceIdentity = String(original.threadId || original.legacyId || '').trim();
    // Two original records without any verifiable identity are NOT the same
    // event. Never collapse them under the shared "thread:" key or count
    // them as a verified single source claim. Human source review is required.
    if (!eventIdentity && !sourceIdentity) {
      unidentifiedSourceClaims.push({date});
      continue;
    }
    const key = eventIdentity ? 'event:' + eventIdentity : 'thread:' + sourceIdentity;
    if (seen.has(key)) {
      // Repeated event IDs or Forum references must not count twice, but
      // silently dropping them could hide a source conflict from Event Staff.
      // Store only UTC day/category in the advisory, never private thread IDs.
      duplicateSourceClaims.push({date,kind:eventIdentity?'event':'thread'});
      continue;
    }
    seen.add(key);
    if (verified) resolvedEventTypes.push({ threadId: original.threadId || null, eventId: verified.eventId, type: verified.type, source: 'truckersmp-authoritative-kings-host' });
    if (!type) {
      const eventId = String(original.eventId || '').trim();
      unknownTypes.push({
        threadId: original.threadId || null, eventId: eventId || null, date,
        name: original.name || null,
        publicHost: original.truckersmpSync?.ok ? (original.truckersmp?.hostVtc || null) : null,
        publicEventUrl: eventId && [...eventId].every(char => char >= '0' && char <= '9') ? 'https://truckersmp.com/events/' + eventId : null,
        actionRequired: 'Kings Event Staff must confirm Kings / Partner / External classification'
      });
      if(!includeUnclassified)continue;
    }
    if (!Number.isFinite(departureMs)) missingDepartures.push({ threadId: original.threadId || null, eventId: original.eventId || null, date, type });
    records.push({ id: key, threadId: original.threadId || null, name: original.name || null, type, date, departureMs: Number.isFinite(departureMs) ? departureMs : null });
  }
  const months = {}, days = {}, warnings = [];
  const duplicateDays = {}, unidentifiedDays = {};
  for (const r of records) {
    const month = r.date.slice(0,7);
    (months[month] ||= { external: 0, partner: 0, kings: 0 });
    (days[r.date] ||= { external: 0, partner: 0, kings: 0 });
    const field = r.type === 'External Convoy' ? 'external' : r.type === 'Partner Convoy' ? 'partner' : r.type === 'Kings Convoy' ? 'kings' : 'unclassified';
    months[month][field]=(months[month][field]||0)+1; days[r.date][field]=(days[r.date][field]||0)+1;
  }
  for (const duplicate of duplicateSourceClaims) {
    duplicateDays[duplicate.date]=(duplicateDays[duplicate.date]||0)+1;
  }
  for (const [period,count] of Object.entries(duplicateDays)) {
    warnings.push({
      code:'duplicate-source-claim',period,count,
      actionRequired:'Event Staff must reconcile original records'
    });
  }
  for (const source of unidentifiedSourceClaims)
    unidentifiedDays[source.date]=(unidentifiedDays[source.date]||0)+1;
  for (const [period,count] of Object.entries(unidentifiedDays)) {
    warnings.push({
      code:'unidentified-source-claim',period,count,
      actionRequired:'Event Staff must identify original Event/Forum records'
    });
  }
  for (const [month, counts] of Object.entries(months)) {
    for (const category of ['external','partner']) {
      const monthlyLimit = category==='external'?LIMITS.externalMonthly:LIMITS.partnerMonthly;
      for (const threshold of [20,25,30]) {
        if (counts[category] >= threshold) {
          warnings.push({
            code: category+'-month-threshold', period: month,
            threshold, count: counts[category]
          });
        }
      }
      if (counts[category] > monthlyLimit) {
        warnings.push({
          code: category+'-month-over-limit', period: month,
          count: counts[category], limit: monthlyLimit
        });
      }
    }
  }
  for (const [day, counts] of Object.entries(days)) {
    const combined = counts.external + counts.partner + counts.kings+(counts.unclassified||0);
    counts.total=combined;
    // Warn at 3/3, before the next request would cross the combined limit.
    // These are observed source claims, never approved/bookable capacity.
    if (combined >= LIMITS.dailyTotal) {
      warnings.push({
        code:'total-day-threshold', period:day,
        count:combined, limit:LIMITS.dailyTotal
      });
    }
    if (combined > LIMITS.dailyTotal) {
      warnings.push({
        code:'total-day-over-limit', period:day,
        count:combined, limit:LIMITS.dailyTotal
      });
    }
  }
  // Attribute a cross-midnight spacing warning to the later departure's UTC
  // day, matching the 12-month Calendar and #12 human-review aggregate.
  // This changes the review notice key only, never an Event or Staff decision.
  const timed = records.filter(r => r.departureMs !== null).sort((a,b)=>a.departureMs-b.departureMs);
  for (let i=0;i<timed.length;i++) for (let j=i+1;j<timed.length && timed[j].departureMs-timed[i].departureMs<LIMITS.separationMinutes*60000;j++) {
    warnings.push({ code: 'departure-under-two-hours', period: timed[j].date, first: timed[i].id, second: timed[j].id, minutesApart: Math.round((timed[j].departureMs-timed[i].departureMs)/60000) });
  }
  // Classified and/or undated Center claims are incomplete historical
  // evidence. NEVER calculate or publish certified remaining/bookable slots.
  return { version:2, mode:'advisory-only', limits:LIMITS, months, days,
    warnings, unknownTypes, missingDepartures, resolvedEventTypes,
    duplicateSourceClaims:Object.entries(duplicateDays).map(([period,count])=>({period,count})),
    sourceUniquenessVerified:duplicateSourceClaims.length===0 && unidentifiedSourceClaims.length===0,
    unidentifiedSourceClaims:Object.entries(unidentifiedDays).map(([period,count])=>({period,count})),
    undatedSourceClaims,
    counted:records.length, freeSlotsCertified:false,
    historicalApprovalsVerified:false, sourceClaimsOnly:true,...(includeUnclassified?{includesUnclassified:true}: {}) };
}
// Advisory pre-review for a new READY-for-approval item. It must already be
// present in the finalized original source, not inserted as a fake booking.
function reviewCandidate(input, candidate) {
  const unavailable=Object.freeze({
    status:'SOURCE_UNVERIFIED',sourceClaimsOnly:true,freeSlotsCertified:false,
    approvalGranted:false,reasonCodes:['SOURCE_UNVERIFIED']
  });
  if(!Array.isArray(input)||!candidate||!input.includes(candidate)||
     candidate.status!=='Ready for Approval'||candidate.ignored||candidate.error||
     candidate.testThread)return unavailable;
  const type=typeOf(candidate.validation?.parsed?.eventType||candidate.eventType);
  const departure=departureMsFrom(candidate.departureAtUtc||candidate.validation?.parsed?.departureAtUtc);
  if(!type||!Number.isFinite(departure))return unavailable;
  const day=new Date(departure).toISOString().slice(0,10),month=day.slice(0,7);
  const planning=evaluate(input);
  const counts=planning.days[day],monthly=planning.months[month];
  if(!counts||!monthly||!Number.isSafeInteger(counts.total)||!planning.sourceClaimsOnly||
     planning.freeSlotsCertified!==false)return unavailable;
  const field=type==='Kings Convoy'?'kings':type==='Partner Convoy'?'partner':'external';
  const monthlyLimit=field==='kings'?null:field==='partner'?LIMITS.partnerMonthly:LIMITS.externalMonthly;
  const eventId=String(candidate.eventId||'').trim();
  const sourceId=String(candidate.threadId||candidate.legacyId||'').trim();
  const key=eventId?'event:'+eventId:sourceId?'thread:'+sourceId:null;
  if(!key||!Number.isSafeInteger(monthly[field]))return unavailable;
  const spacingWarning=planning.warnings.some(w=>
    w.code==='departure-under-two-hours'&&(w.first===key||w.second===key));
  // A missing classification on another date can still affect this month's
  // Partner/External count. Keep arithmetic separate from source completeness.
  const commonUncertain=!planning.sourceUniquenessVerified||planning.undatedSourceClaims>0;
  const unresolved=[...planning.unknownTypes,...planning.missingDepartures];
  const dailyArithmeticComplete=!commonUncertain&&!unresolved.some(w=>w.date===day);
  const monthlyArithmeticComplete=monthlyLimit===null?null:
    !commonUncertain&&!unresolved.some(w=>String(w.date||'').slice(0,7)===month);
  const uncertain=!dailyArithmeticComplete||monthlyArithmeticComplete===false;
  const reasonCodes=[
    ...(counts.total>LIMITS.dailyTotal?['DAILY_OVER_LIMIT']:
      counts.total===LIMITS.dailyTotal?['DAILY_LIMIT_REACHED']:[]),
    ...(monthlyLimit!==null&&monthly[field]>monthlyLimit?['MONTHLY_OVER_LIMIT']:
      monthlyLimit!==null&&monthly[field]===monthlyLimit?['MONTHLY_LIMIT_REACHED']:[]),
    ...(spacingWarning?['DEPARTURE_UNDER_120_MINUTES']:[]),
    ...(uncertain?['SOURCE_REVIEW_REQUIRED']:[])
  ];
  return Object.freeze({
    status:reasonCodes.length?'STAFF_REVIEW_REQUIRED':'PLANNING_ADVISORY',
    utcDay:day,utcMonth:month,eventType:type,
    dailySourceClaims:counts.total,dailyLimit:LIMITS.dailyTotal,
    dailyClaimHeadroom:Math.max(0,LIMITS.dailyTotal-counts.total),
    monthlySourceClaims:monthly[field],monthlyLimit,
    monthlyClaimHeadroom:monthlyLimit===null?null:Math.max(0,monthlyLimit-monthly[field]),
    dailyArithmeticComplete,monthlyArithmeticComplete,
    reasonCodes,sourceClaimsOnly:true,freeSlotsCertified:false,
    approvalGranted:false
  });
}
module.exports = { evaluate, typeOf, LIMITS, reviewCandidate };
