const { installDiscordBranding, brandMessageContent } = require('./kings-branding');
installDiscordBranding();
const fs = require('fs');
const {MAX_AGE_MINUTES,CALENDAR_FILE,RECEIPT_FILE,matchesCalendarProof,publicReceipt}=require('./convoy-generation');
const { discordTimestamp, verifiedUtcInstant } = require('./convoy-time-utils');
const {trustedParticipationPlan,participationPlanText}=require('./convoy-participation');

const TOKEN = process.env.DISCORD_BOT_TOKEN;
const GUILD_ID = process.env.DISCORD_GUILD_ID || '1114967437788577792';
const CHANNEL_ID = process.env.DISCORD_CONVOY_OVERVIEW_CHANNEL_ID || '1550619865805754378';
const OVERVIEW_PATH = 'output/convoy-overview.json';
const MESSAGE_MARKER = '👑 **Kings Logistics | Convoy Overview**';
const MESSAGE_TEXT = 'Kings Logistics | Convoy Overview';

if (!TOKEN) {
  console.error('Missing DISCORD_BOT_TOKEN.');
  process.exit(1);
}

if (!fs.existsSync(OVERVIEW_PATH)) {
  console.error(`Missing ${OVERVIEW_PATH}. Run convoy-overview.js first.`);
  process.exit(1);
}

const API = 'https://discord.com/api/v10';

async function discord(path, options = {}) {
  const method = options.method || 'GET';
  const headers = {
    Authorization: `Bot ${TOKEN}`,
    'User-Agent': 'Kings Logistics Convoy Overview Discord/2.1'
  };

  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetch(`${API}${path}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Discord API ${response.status} on ${method}`);
  }

  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function monthLabel(monthKey) {
  const [year, month] = monthKey.split('-').map(Number);
  return new Intl.DateTimeFormat('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC'
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

function nextMonthKey(monthKey) {
  const [year, month] = monthKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month, 1));
  return date.toISOString().slice(0, 7);
}

function verifiedDepartureMs(convoy) {
  const ms=verifiedUtcInstant(convoy?.departureAtUtc);
  return ms!==null&&ms>0?ms:null;
}
function fixedUtcLabel(instantMs) {
  if(!Number.isFinite(instantMs)||instantMs<=0)return null;
  const date=new Date(instantMs);
  if(!Number.isFinite(date.getTime()))return null;
  return date.toISOString().slice(0,16).replace('T',' ')+' UTC+0';
}
function verifiedMeetingMs(convoy) {
  const unix = Number(convoy?.eventUnix || 0);
  return convoy?.eventTimeValid === true && Number.isSafeInteger(unix) &&
    fixedUtcLabel(unix*1000) ? unix*1000 : null;
}
function dateOnlyMs(convoy) {
  const date = String(convoy?.eventDate || '');
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? verifiedUtcInstant(date+'T00:00:00Z') : null;
}
function verifiedConvoyMs(convoy) {
  return verifiedDepartureMs(convoy) ?? verifiedMeetingMs(convoy);
}
function convoyMonthKey(convoy) {
  const ms = verifiedConvoyMs(convoy) ?? dateOnlyMs(convoy);
  return ms === null ? null : new Date(ms).toISOString().slice(0,7);
}
function convoyDateLabel(convoy) {
  const verified = verifiedConvoyMs(convoy);
  const ms = verified ?? dateOnlyMs(convoy);
  return ms === null ? 'Date unavailable' : new Date(ms).toISOString().slice(0,10) +
    (verified === null ? ' (source date; UTC+0 time unverified)' : ' UTC+0');
}
function isPlannedUpcoming(convoy, today, nowMs=Date.now()) {
  if (['Completed','Cancelled','Canceled','Legacy Past'].includes(convoy.status)) return false;
  const ms = verifiedConvoyMs(convoy);
  if (ms !== null) return ms > nowMs;
  const date = dateOnlyMs(convoy);
  return date !== null && new Date(date).toISOString().slice(0,10) >= today;
}
function plannedSort(a,b) {
  const sortMs = c => verifiedConvoyMs(c) ?? ((dateOnlyMs(c) ?? 8640000000000000)+86399999);
  return sortMs(a)-sortMs(b) || String(a.name||'').localeCompare(String(b.name||''));
}
function reviewPending(c) {
  if(!c.eventId&&!c.legacy)return true;
  const fields = c.fieldReview?.fields;
  return !fields || Object.values(fields).some(v => ['missing','review','unavailable'].includes(v)) ||
    !verifiedMeetingMs(c) || !verifiedDepartureMs(c) || !c.confirmedKingsSlot;
}
function registeredView(overview) {
  if (!Array.isArray(overview.registeredConvoys)||
      (Object.hasOwn(overview,'managementConvoys')&&!Array.isArray(overview.managementConvoys))) throw Error('Registered source unavailable');
  const generated = verifiedUtcInstant(overview.generatedAt);
  if (generated === null) throw Error('Overview timestamp invalid');
  const today = new Date(generated).toISOString().slice(0,10);
  const current = today.slice(0,7), following = nextMonthKey(current);
  const groups = new Map(), rows = Array.isArray(overview.managementConvoys)?overview.managementConvoys:overview.registeredConvoys;
  for (const [i,c] of rows.entries()) {
    for (const key of [c.eventId && 'event:'+c.eventId,c.threadId && 'thread:'+c.threadId].filter(Boolean)) {
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(i);
    }
  }
  const disputed = new Set([...groups.values()].filter(v=>v.length>1).flat());
  const accepted = rows.filter((c,i)=>!disputed.has(i) && (c.eventId || c.threadId));
  const monthStats = key => {
    const m=makeEmptyMonth();
    for(const c of accepted.filter(c=>convoyMonthKey(c)===key)){
      m.countedConvoys++;
      const status = ({Scheduled:'scheduled',Completed:'completed',Cancelled:'cancelled',Canceled:'cancelled','Needs Information':'needsInformation','Ready for Approval':'readyForApproval',Submitted:'submitted'})[c.status] || 'other';
      m[status]++;
    }
    return m;
  };
  const upcoming=accepted.filter(c=>[current,following].includes(convoyMonthKey(c)) && isPlannedUpcoming(c,today,generated)).sort(plannedSort);
  // A date-only or pending record must not become the next scheduled event.
  const next=upcoming.find(c=>c.status==='Scheduled' && (c.eventId||c.legacy) && verifiedConvoyMs(c)!==null) || null;
  return {current,following,month:monthStats(current),followingStats:monthStats(following),upcoming,next,
    undated:accepted.filter(c=>convoyMonthKey(c)===null).length,
    withheld:rows.length-accepted.length,
    missing:upcoming.filter(reviewPending).length};
}

function truncate(value, max = 58) {
  const text = String(value || 'Unnamed Convoy').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function makeEmptyMonth() {
  return {
    countedConvoys: 0,
    scheduled: 0,
    completed: 0,
    cancelled: 0,
    needsInformation: 0,
    readyForApproval: 0,
    submitted: 0,
    other: 0,
    convoys: []
  };
}

function statusIcon(status) {
  const icons = {
    Scheduled: '🟢',
    Completed: '✅',
    Cancelled: '❌',
    'Needs Information': '⚠️',
    'Ready for Approval': '⏳',
    Submitted: '📥'
  };
  return icons[status] || '▫️';
}

function convoyTimeLabel(convoy) {
  const unix=Number(convoy?.eventUnix||0);
  if(convoy?.eventTimeValid===true&&Number.isSafeInteger(unix)&&unix>0){
    const fixed=fixedUtcLabel(unix*1000);
    if(fixed)return fixed;
  }
  return '⚠️ Time unavailable (UTC+0 not verified)';
}
function convoyDepartureLabel(convoy) {
  const ms=verifiedDepartureMs(convoy);
  return ms===null?null:fixedUtcLabel(ms);
}

function compactUpcoming(c) {
  const date = convoyDateLabel(c).replace(' (source date; UTC+0 time unverified)','?');
  const status = c.status === 'Scheduled' && (c.eventId||c.legacy) && verifiedConvoyMs(c)!==null ? 'Scheduled' : 'Pending';
  return `${statusIcon(status==='Scheduled'?'Scheduled':'Needs Information')} ${date} — **${truncate(c.publicEventName || c.name,36)}** · ${status}${reviewPending(c)?' ⚠️':''}`;
}

function buildMessage(overview) {
  if (!overview || !overview.generatedAt) throw new Error('Convoy Overview has no generatedAt source timestamp.');
  const generatedAt = new Date(overview.generatedAt);
  if (!Number.isFinite(generatedAt.getTime())) throw new Error('Convoy Overview source timestamp is invalid.');
  const generatedUnix = Math.floor((verifiedUtcInstant(overview.sourceVerification?.generatedAt) ?? generatedAt.getTime()) / 1000);
  const currentMonth = generatedAt.toISOString().slice(0, 7);
  const followingMonth = nextMonthKey(currentMonth);
  const view = registeredView(overview);
  const month = view.month;
  const plan=overview.sourceVerification?.complete===true&&
    trustedParticipationPlan(overview.managementParticipationPlan);
  const planLine=plan&&plan.month===currentMonth?participationPlanText(plan):
    'Kings participation plan unavailable — current original entries not verified.';

  const today = generatedAt.toISOString().slice(0, 10);
  const planning = overview.displayPlanning || overview.planning || {};
  const combinedSource=planning.includesUnclassified===true;
  const limits=planning.limits||{};
  const capacitySourceChecked=overview.sourceVerification?.complete===true && combinedSource && planning.version===2 &&
    planning.sourceClaimsOnly===true && planning.freeSlotsCertified===false &&
    limits.dailyTotal===3 && limits.partnerMonthly===30 &&
    limits.externalMonthly===30 && limits.kingsMonthly===null &&
    limits.separationMinutes===120;
  const monthWarnings = capacitySourceChecked
    ? (planning.warnings || []).filter(w => String(w.period || '').slice(0, 7) === currentMonth)
    : [];
  // One affected UTC day counts once, whether 3/3 or an actual over-limit
  // advisory exists. Both warning codes may be present for the same day.
  const dailyWarnings = [...new Set(monthWarnings
    .filter(w => w.code === 'total-day-threshold' || w.code === 'total-day-over-limit')
    .map(w => w.period))];
  const todayClaims=planning.days?.[today]||{};
  // Remaining numbers are source arithmetic, NEVER certified approval capacity.
  // With unresolved current-month originals, withhold even provisional headroom.
  const headroomSourceChecked=capacitySourceChecked &&
    planning.sourceUniquenessVerified===true &&
    planning.undatedSourceClaims===0 && (overview.overall?.convoyReadErrors??0)===0 &&
    (combinedSource||!(overview.countedConvoys||[]).some(c=>c.legacy)) &&
    Array.isArray(planning.unknownTypes)&&Array.isArray(planning.missingDepartures)&&
    !planning.unknownTypes.some(x=>String(x.date||'').slice(0,7)===currentMonth)&&
    !planning.missingDepartures.some(x=>[-86400000,0,86400000].some(offset=>{
      const ms=Date.parse(x.date);return Number.isFinite(ms)&&new Date(ms+offset).toISOString().slice(0,7)===currentMonth;
    }));
  const todayTotal=Number.isSafeInteger(todayClaims.total)?todayClaims.total:
    (todayClaims.external||0)+(todayClaims.partner||0)+(todayClaims.kings||0)+(todayClaims.unclassified||0);
  const departureWarnings = monthWarnings.filter(w => w.code === 'departure-under-two-hours');
  const unresolvedTypes = (planning.unknownTypes || []).filter(x => String(x.date || '').slice(0, 7) === currentMonth);
  const unknownDeparture = (planning.missingDepartures || []).filter(x => String(x.date || '').slice(0, 7) === currentMonth);
  // Report the actual future manual-work backlog, not only current-month
  // Unknown Types. Never expose original Forum, Event or organizer identities.
  const reviewWindowEnd = new Date(Date.UTC(generatedAt.getUTCFullYear(),
    generatedAt.getUTCMonth()+12,1)).toISOString().slice(0,10);
  const futureUnclassified = Array.isArray(planning.unknownTypes)
    ? planning.unknownTypes.filter(x => String(x.date||'') >= today &&
        String(x.date||'') < reviewWindowEnd).length : null;
  const historicUnclassified = Array.isArray(planning.unknownTypes)
    ? planning.unknownTypes.filter(x => String(x.date||'') < today).length : null;
  const undatedClaims=Number.isSafeInteger(planning.undatedSourceClaims) &&
    planning.undatedSourceClaims>=0 ? planning.undatedSourceClaims : null;


  const {upcoming,next} = view;
  console.log(`CONVOY_OVERVIEW_REGISTERED_VIEW: current=${month.countedConvoys}; nextMonth=${view.followingStats.countedConvoys}; upcoming=${upcoming.length}; missing=${view.missing}; undated=${view.undated}; identityWithheld=${view.withheld}`);

  const lines = [
    MESSAGE_MARKER,
    `Kings Convoy Center snapshot <t:${generatedUnix}:R>`,
    '',
    `## ${monthLabel(currentMonth)}`,
    `**${month.countedConvoys} Registered** · ${month.scheduled} Scheduled · ${month.completed} Completed · ${month.cancelled} Cancelled`,
    `${month.needsInformation} Needs Info · ${month.readyForApproval} Ready · ${month.submitted||0} Submitted · ${month.other||0} Other/Past`,
    `Next month: **${view.followingStats.countedConvoys}** registered · ${view.followingStats.scheduled} scheduled · ${view.followingStats.completed} completed · ${view.followingStats.cancelled} cancelled`,
    planLine,
    '',
    '## Planning — UTC claims only',
    combinedSource?'Center + Legacy; not Staff approvals.':null,
    capacitySourceChecked
      ? `External **${planning.months?.[currentMonth]?.external ?? 0}/30** · Partner **${planning.months?.[currentMonth]?.partner ?? 0}/30** · Kings **${planning.months?.[currentMonth]?.kings ?? 0}** (unlimited)${combinedSource?` · **${planning.months?.[currentMonth]?.unclassified??0}** Unclassified`:''}`
      : '⚪ Capacity source not verified; no quotas or available slots certified.',
    capacitySourceChecked
      ? `UTC Today **${todayTotal}/3 total** (Kings ${todayClaims.kings||0} · Partner ${todayClaims.partner||0} · External ${todayClaims.external||0}${combinedSource?` · Unknown ${todayClaims.unclassified||0}`:''})`
      : null,
    headroomSourceChecked
      ? `Source headroom: Partner **${Math.max(0,30-(planning.months?.[currentMonth]?.partner||0))}** · External **${Math.max(0,30-(planning.months?.[currentMonth]?.external||0))}** · UTC Today **${Math.max(0,3-todayTotal)}** (not free slots).`
      : 'Remaining headroom UNVERIFIED; review required.',
    capacitySourceChecked
      ? `⚠️ Alerts **${monthWarnings.length}** · Daily cap reviews **${dailyWarnings.length}** · <120m spacing **${departureWarnings.length}**`
      : null,
    capacitySourceChecked ? `Unclassified **${unresolvedTypes.length}** · Missing departure **${unknownDeparture.length}**` : null,
    capacitySourceChecked && futureUnclassified!==null &&
      historicUnclassified!==null && undatedClaims!==null
      ? `Manual Event-type reviews: **${futureUnclassified}** future · **${historicUnclassified}** older · **${undatedClaims}** undated originals.`
      : '⚪ Event-type review backlog UNVERIFIED — original Convoy Center source missing.',
    '',
    '## Next scheduled convoy'
  ];

  if (!next) {
    lines.push('No scheduled convoy with verified future time in the current or next month.');
  } else {
    lines.push(
      `**${truncate(next.publicEventName || next.name,42)}** · Event Type: ${truncate(next.eventType || 'Pending',24)}`,
      `Organizer: ${truncate(next.organizer || next.hostVtc || 'Not verified',30)} · Server: ${truncate(next.server || 'Pending',28)}`,
      `Meeting Time: ${convoyTimeLabel(next)} · Departure Time: ${convoyDepartureLabel(next)||'Pending'}`,
      `Point: ${truncate(next.meetingPoint || 'Pending',35)} · Route: ${truncate(next.route || 'Pending',30)}`,
      `Kings Slot: ${truncate(next.kingsSlot || 'Pending',32)} (${next.confirmedKingsSlot?'confirmed':'unconfirmed'})`,
      next.slotImageMessageUrl && /^https:\/\/discord(?:app)?\.com\/channels\/\d+\/\d+\/\d+$/.test(next.slotImageMessageUrl) ? `[Slot image](${next.slotImageMessageUrl})` : 'Slot image: not verified',
      next.eventId && /^\d+$/.test(String(next.eventId)) ? `[TruckersMP Event](https://truckersmp.com/events/${next.eventId})`: 'TruckersMP Event: not verified',
      next.legacy ? 'Legacy Calendar (read-only)' : null,
      reviewPending(next) ? '⚠️ Information requires review.' : null
    );
  }

  const upcomingHeader=`## 📅 Upcoming Convoys — ${currentMonth} & ${followingMonth}`;
  const upcomingStart=lines.length;
  lines.push('', upcomingHeader);
  const shown = upcoming.slice(0, 5);
  if (shown.length === 0) {
    lines.push('— No upcoming convoys scheduled for the current or next month.');
  } else {
    for (const convoy of shown) lines.push(compactUpcoming(convoy));
    if (upcoming.length > shown.length) lines.push(`…and **${upcoming.length - shown.length}** more.`);
  }

  const systemStart=lines.length;
  lines.push(
    '',
    '## System Overview',
    `Confirmed Kings Slots: **${overview.overall?.confirmedKingsSlots ?? overview.overall?.countedConvoys ?? 0}** · Center: **${overview.overall?.realConvoySubmissions || 0}**`,
    `Legacy: **${overview.overall?.legacyActiveConvoys || 0}** active · **${overview.overall?.legacyDuplicatesSuppressed || 0}** duplicates hidden`,
    `🗓️ Upcoming: **${upcoming.length}** · Info pending **${view.missing}** · Date unknown **${view.undated}**
Identity withheld **${view.withheld}** · Unlinked non-complete **${overview.overall?.centerWithoutRegistration ?? "?"}**`,
    '',
    '5-min target (GitHub may delay).'
  );

  // Reserve the entire System Overview; shorten only optional details and
  // upcoming rows, never silently cut off a required section.
  const clean=a=>a.filter(v=>v!==null&&v!==undefined);
  const head=clean(lines.slice(0,upcomingStart)),tail=clean(lines.slice(systemStart));
  const rows=shown.map(compactUpcoming);
  const footer='More convoy details: Kings Convoy Center.';
  let shortened=Boolean(next&&[next.route,next.meetingPoint,next.publicEventName||next.name,next.server,next.kingsSlot].some(v=>String(v||'').length>30));
  const fit=()=>[...head,'',upcomingHeader,...(rows.length?rows:
      [upcoming.length?'**'+upcoming.length+'** upcoming entries; see Convoy Center.':'— No upcoming convoys scheduled.']),
    ...(rows.length&&upcoming.length>rows.length?['…and **'+(upcoming.length-rows.length)+'** more.']:[]),
    ...tail,...(shortened?[footer]:[])].join('\n');
  let content=fit();

  while(brandMessageContent(content).length>1950&&rows.length>0){rows.pop();shortened=true;content=fit();}
  if(brandMessageContent(content).length>1950)throw new Error('Kings Convoy Overview exceeds Discord content limit.');

  return content;
}

function sourceFresh(overview, now=Date.now()) {
  const stamps=[overview.generatedAt,overview.sourceVerification?.generatedAt,overview.sourceVerification?.finalizedAt].map(verifiedUtcInstant);
  return overview.sourceVerification?.complete===true && overview.guildId===GUILD_ID &&
    overview.overall?.convoyReadErrors===0 && stamps.every(ms=>ms!==null && ms<=now+60000 && ms>=now-MAX_AGE_MINUTES*60000) &&
    stamps[1]<=stamps[2] && stamps[2]<=stamps[0];
}
function hasOverviewMarker(message) {
  const first=String(message?.content||'').split('\n')[0].replace(/<a?:[a-zA-Z0-9_]+:\d+>/g,'').replace(/👑|\*|#/g,'').trim();
  return first===MESSAGE_TEXT || first==='Kings Convoy Overview';
}
function owned(message,bot) {
  return /^\d+$/.test(String(message?.id||'')) && message.channel_id===CHANNEL_ID &&
    message.author?.id===bot.id && message.author?.bot===true && !message.webhook_id;
}
async function findExistingOverview(bot) {
  const seen=new Set(), matches=[];
  let before=null;
  for(let page=0;page<50;page++){
    const messages=await discord(`/channels/${CHANNEL_ID}/messages?limit=100${before?'&before='+before:''}`);
    if(!Array.isArray(messages)||messages.length>100)throw Error('Overview history unavailable');
    for(const msg of messages){
      if(!/^\d+$/.test(String(msg.id||''))||seen.has(msg.id)||msg.channel_id!==CHANNEL_ID)throw Error('Overview history ambiguous');
      seen.add(msg.id);
      if(owned(msg,bot)&&hasOverviewMarker(msg))matches.push(msg);
    }
    if(matches.length>1)throw Error('Existing Convoy Overview identity is ambiguous');
    if(messages.length<100){
      if(matches.length!==1)throw Error('Existing Convoy Overview not found; no new message created');
      return matches[0];
    }
    before=messages[messages.length-1].id;
  }
  throw Error('Overview history incomplete; no change made');
}
async function main() {
  const overview=JSON.parse(fs.readFileSync(OVERVIEW_PATH,'utf8'));
  if(!sourceFresh(overview))throw Error('Convoy Overview source incomplete or stale; previous message retained');
  const calendar=JSON.parse(fs.readFileSync(CALENDAR_FILE,'utf8'));
  if(!matchesCalendarProof(calendar,overview))throw Error('Convoy Calendar generation unverified or changed; previous Overview retained');
  const content=buildMessage(overview);
  const expectedStoredContent=brandMessageContent(content);
  const bot=await discord('/users/@me');
  const channel=await discord(`/channels/${CHANNEL_ID}`);
  if(!/^\d+$/.test(String(bot?.id||''))||bot.bot!==true||channel?.id!==CHANNEL_ID||channel.guild_id!==GUILD_ID||![0,5].includes(channel.type))throw Error('Overview bot or channel identity not verified');
  const existing=await findExistingOverview(bot);
  const path=`/channels/${CHANNEL_ID}/messages/${existing.id}`;
  const before=await discord(path);
  if(!owned(before,bot)||before.id!==existing.id||!hasOverviewMarker(before)||before.content!==existing.content)throw Error('Overview identity or content changed before update');
  if(before.content!==expectedStoredContent){
    await discord(path,{method:'PATCH',body:{content,allowed_mentions:{parse:[]}}});
    console.log('Updated existing Kings Convoy Overview message');
  } else console.log('Existing Kings Convoy Overview unchanged');
  const stored=await discord(path);
  if(!owned(stored,bot)||stored.id!==existing.id||stored.content!==expectedStoredContent)throw Error('Convoy Overview stored message verification failed');
  fs.writeFileSync(RECEIPT_FILE,JSON.stringify(publicReceipt(overview,calendar),null,2));
  console.log('CONVOY_OVERVIEW_STORED_READBACK_VERIFIED');
  console.log('CONVOY_SHARED_GENERATION_VERIFIED: same source, twelve-month Calendar and stored Overview; no new publication.');
}

main().catch((error) => {
  console.error('Kings Convoy Overview Discord sync failed:', error.message);
  process.exit(1);
});

