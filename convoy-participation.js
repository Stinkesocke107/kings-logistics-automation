'use strict';

// CEO policy: a confirmed Kings slot means Kings participated.
// Count actual event occurrences; do not require a separate "Completed" tag.
const MONTH_NAMES = [
  'january','february','march','april','may','june',
  'july','august','september','october','november','december'
];
function eventDateInMonth(event, period) {
  const value = String(event?.eventDate || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const parsed = new Date(value + 'T00:00:00.000Z');
    if (!Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value)) return parsed;
  }
  // Recovery for a positively completed, confirmed old Center thread with
  // a human-written day/month label but missing structured eventDate.
  // Require that the Discord thread itself was created in that SAME month
  // and year: never infer the year of an unrelated future/scheduled event.
  if (event?.legacy === true || event?.status !== 'Completed' || !event?.threadId) return null;
  const matched = String(event.name || '').match(/^(\d{1,2})\.\s*([A-Za-z]+)\b/i);
  if (!matched) return null;
  const index = MONTH_NAMES.indexOf(matched[2].toLowerCase());
  if (index < 0) return null;
  const start = new Date(period.start);
  if (index !== start.getUTCMonth()) return null;
  let created;
  try {
    const id = BigInt(String(event.threadId));
    if (id <= 0n) return null;
    created = new Date(Number((id >> 22n) + 1420070400000n));
  } catch { return null; }
  if (created.getUTCFullYear() !== start.getUTCFullYear() ||
      created.getUTCMonth() !== start.getUTCMonth()) return null;
  const day = Number(matched[1]);
  const candidate = new Date(Date.UTC(start.getUTCFullYear(), index, day));
  if (candidate.getUTCDate() !== day || candidate.getUTCMonth() !== index) return null;
  return candidate;
}

function confirmedKingsConvoysForPeriod(overview, period) {
  if (!overview || !Array.isArray(overview.countedConvoys)) {
    throw new Error('Fresh Kings Convoy Overview with countedConvoys is required.');
  }
  if (Number(overview.overall?.convoyReadErrors || 0) > 0) {
    throw new Error('Convoy Overview has read errors; refuse to publish an incomplete monthly count.');
  }
  const start = new Date(period.start).getTime();
  const end = new Date(period.end).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || !(start < end)) {
    throw new Error('Invalid Kings monthly participation reporting period.');
  }
  const records = new Map();
  let undatedConfirmed = 0;
  for (const event of overview.countedConvoys) {
    if (!event || event.confirmedKingsSlot !== true) continue;
    const date = eventDateInMonth(event, period);
    if (!date) { undatedConfirmed++; continue; }
    if (date.getTime() < start || date.getTime() >= end) continue;
    const eventId = String(event.eventId || '').trim();
    const threadId = String(event.threadId || event.sourceThreadId || '').trim();
    if (!eventId && !threadId) throw new Error('Confirmed Kings convoy has no dedupe identity.');
    const key = eventId ? 'event:' + eventId : 'thread:' + threadId;
    const old = records.get(key);
    if (!old || (old.legacy === true && event.legacy === false)) records.set(key, event);
  }
  return {
    count: records.size,
    source: 'confirmed-kings-slot',
    recordIds: [...records.keys()].sort(),
    undatedConfirmed
  };
}

// CEO reporting policy: Every registered Kings convoy that took place counts as
// participated, even when the Kings slot is not marked confirmed. The Kings
// Convoy Center and frozen Kings Legacy Calendar are registration records.
// Cancelled, future, test, undated and unreadable events never become claims.
function attendedRegisteredConvoysForPeriod(overview, period, now = new Date()) {
  if (!overview || !Array.isArray(overview.registeredConvoys)) {
    throw new Error('Fresh Kings Convoy Overview with registeredConvoys is required.');
  }
  if (Number(overview.overall?.convoyReadErrors || 0) > 0) {
    throw new Error('Convoy Overview has read errors; refuse an incomplete monthly participation count.');
  }
  const start = new Date(period.start).getTime();
  const end = new Date(period.end).getTime();
  const current = new Date(now).getTime();
  if (![start, end, current].every(Number.isFinite) || start >= end) {
    throw new Error('Invalid Kings convoy reporting dates.');
  }

  const events = new Map();
  let undatedRegistered = 0;
  let cancelledExcluded = 0;
  let notYetHeld = 0;
  for (const event of overview.registeredConvoys) {
    if (!event || !['convoy-center', 'legacy-calendar'].includes(event.source)) continue;
    if (/cancelled|canceled/i.test(String(event.status || ''))) {
      cancelledExcluded++;
      continue;
    }
    // No public TruckersMP roster inference: only existing Kings calendar
    // entries. Convoy Center records need a linked event or Staff Completed.
    if (event.source === 'convoy-center' && !event.eventId &&
        event.status !== 'Completed') continue;
    const date = eventDateInMonth(event, period);
    if (!date) { undatedRegistered++; continue; }
    const t = date.getTime();
    if (t < start || t >= end) continue;
    // Wait until the event's calendar date is over if no confirmed actual
    // completion time exists. Avoid claiming attendance of future events.
    if (t + 86400000 > current) { notYetHeld++; continue; }

    const id = String(event.eventId || '').trim();
    const thread = String(event.threadId || event.sourceThreadId || '').trim();
    if (!id && !thread) throw new Error('Registered Kings convoy is missing a stable event identity.');
    const platform = String(event.platformId || 'truckersmp').trim().toLowerCase();
    const key = id ? 'event:' + platform + ':' + id : 'thread:' + thread;
    const previous = events.get(key);
    if (!previous || (previous.legacy && !event.legacy)) events.set(key, event);
  }
  const values = [...events.values()];
  return {
    count: events.size,
    confirmedSlotCount: values.filter(event => event.confirmedKingsSlot === true).length,
    source: 'registered-past-kings-convoys',
    recordIds: [...events.keys()].sort(),
    undatedRegistered,
    cancelledExcluded,
    notYetHeld
  };
}
// CEO policy: every genuine, non-cancelled Convoy Management entry is an
// intended Kings participation as soon as it exists, even before a TMP link
// or slot is supplied. This is a separate, live aggregate, NOT attendance,
// an approval, or a revision of previously published historical totals.
const {reconcileSourceInventory}=require('./event-capacity-pilot-reconcile');
const {departureFromRecord,verifiedUtcInstant}=require('./convoy-time-utils');
const PLAN_COUNTS=['currentMonth','nextMonth','laterMonths','undated','pendingEventLink','total'];
const YEAR_COUNTS=['currentYear','nextYear','laterYears'];
function trustedParticipationPlan(value){
  const hasYears=value&&YEAR_COUNTS.some(k=>Object.hasOwn(value,k));
  if(!value||Object.keys(value).sort().join(',')!==['month',...PLAN_COUNTS,...(hasYears?YEAR_COUNTS:[])].sort().join(',')||
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(value.month||'')||
    PLAN_COUNTS.some(k=>!Number.isSafeInteger(value[k])||value[k]<0||value[k]>100000)||
    value.total!==value.currentMonth+value.nextMonth+value.laterMonths+value.undated||
    value.pendingEventLink>value.total)return null;
  if(hasYears){
    const december=value.month.endsWith('-12');
    if(YEAR_COUNTS.some(k=>!Number.isSafeInteger(value[k])||value[k]<0||value[k]>100000)||
       value.currentYear+value.nextYear+value.laterYears!==value.total-value.undated||
       (december?(value.currentYear!==value.currentMonth||value.nextYear<value.nextMonth):
        value.currentYear<value.currentMonth+value.nextMonth))return null;
  }
  return value;
}
function managementParticipationPlan(report,overview){
  const at=verifiedUtcInstant(overview?.generatedAt);
  const proof=overview?.sourceVerification;
  if(at===null||proof?.complete!==true||report?.mode!=='READ_ONLY'||
    proof.generatedAt!==report.generatedAt||proof.finalizedAt!==report.finalization?.finalizedAt||
    !reconcileSourceInventory(report,overview).ok)return null;
  const month=new Date(at).toISOString().slice(0,7);
  const next=new Date(month+'-01T00:00:00Z');
  next.setUTCMonth(next.getUTCMonth()+1);
  const following=next.toISOString().slice(0,7);
  const center=report.threads.filter(r=>r&&!r.ignored&&!r.error&&!r.testThread&&
    !/^\s*\[?test\]?(?:\s|[-_:])/i.test(String(r.name||'')));
  const legacy=overview.registeredConvoys.filter(r=>r.source==='legacy-calendar');
  const rows=[...center.map(r=>({row:r,center:true})),...legacy.map(r=>({row:r,center:false}))];
  const out={month,currentMonth:0,nextMonth:0,laterMonths:0,undated:0,pendingEventLink:0,total:0,currentYear:0,nextYear:0,laterYears:0};
  const year=Number(month.slice(0,4));
  const threads=new Set(),events=new Set();
  for(const {row,center} of rows){
    const thread=String(row.threadId||row.sourceThreadId||'').trim();
    const event=String(row.eventId||'').trim();
    if(!thread||threads.has(thread)||(event&&events.has(event)))return null;
    threads.add(thread);if(event)events.add(event);
    if(/^cancelled$|^canceled$/i.test(String(row.status||'')))continue;
    const departure=departureFromRecord(row);
    const raw=String(center?row.validation?.parsed?.eventDate||'':row.eventDate||'');
    const date=departure!==null?new Date(departure).toISOString().slice(0,10):raw;
    const parsed=/^\d{4}-\d{2}-\d{2}$/.test(date)?Date.parse(date+'T00:00:00Z'):NaN;
    const key=Number.isFinite(parsed)&&new Date(parsed).toISOString().slice(0,10)===date?date.slice(0,7):null;
    if(key&&key<month)continue;
    if(!key)out.undated++;
    else if(key===month)out.currentMonth++;
    else if(key===following)out.nextMonth++;
    else out.laterMonths++;
    if(key){const y=Number(key.slice(0,4));out[y===year?'currentYear':y===year+1?'nextYear':'laterYears']++;}
    out.total++;
    if(center&&!event)out.pendingEventLink++;
  }
  return trustedParticipationPlan(out);
}
// Same aggregate rendered in the existing management overview and public
// live statistics field. Historic/closed month totals remain independent.
function participationPlanText(value){
  const p=trustedParticipationPlan(value);
  if(!p)throw Error('Convoy participation plan unverified');
  return 'Kings plan (non-cancelled): **'+p.total+'** · current '+p.currentMonth+
    ' · next '+p.nextMonth+' · later '+p.laterMonths+' · undated '+p.undated+
    ' · no Event link '+p.pendingEventLink+' (not attendance).'+
    (Object.hasOwn(p,'currentYear')?'\nYear plan (remaining UTC months): **'+p.month.slice(0,4)+' '+p.currentYear+'** · **'+(Number(p.month.slice(0,4))+1)+' '+p.nextYear+'** · later years '+p.laterYears+'.':'');
}
module.exports = {
  confirmedKingsConvoysForPeriod,
  attendedRegisteredConvoysForPeriod,
  eventDateInMonth,
  managementParticipationPlan,
  trustedParticipationPlan,
  participationPlanText
};

