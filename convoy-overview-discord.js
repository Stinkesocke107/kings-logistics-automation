const { installDiscordBranding, brandMessageContent } = require('./kings-branding');
installDiscordBranding();
const fs = require('fs');
const { discordTimestamp } = require('./convoy-time-utils');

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
    throw new Error(`Discord API ${response.status} on ${method} ${path}: ${text.slice(0, 500)}`);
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
  const raw=convoy?.departureAtUtc;
  // Reject time-zone-less strings; GitHub runners have no authority to
  // interpret the Event owner's local wall clock.
  if(typeof raw!=='string' ||
     !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(raw))
    return null;
  const ms=Date.parse(raw);
  return Number.isFinite(ms)&&ms>0 ? ms : null;
}
function fixedUtcLabel(instantMs) {
  if(!Number.isFinite(instantMs)||instantMs<=0)return null;
  const date=new Date(instantMs);
  if(!Number.isFinite(date.getTime()))return null;
  return date.toISOString().slice(0,16).replace('T',' ')+' UTC+0';
}
function convoyMonthKey(convoy) {
  // A verified UTC departure overrides a potentially local display date.
  const departure=verifiedDepartureMs(convoy);
  if(departure!==null)return new Date(departure).toISOString().slice(0,7);
  const unix=Number(convoy?.eventUnix||0);
  if(convoy?.eventTimeValid===true&&Number.isSafeInteger(unix)&&unix>0){
    const fixed=fixedUtcLabel(unix*1000);
    if(fixed)return fixed.slice(0,7);
  }
  const date=String(convoy?.eventDate||'');
  return /^\d{4}-\d{2}-\d{2}$/.test(date)?date.slice(0,7):null;
}

function convoyDateUnix(convoy) {
  const unix = Number(convoy?.eventUnix || 0);
  if (Number.isFinite(unix) && unix > 0) return unix;

  const date = String(convoy?.eventDate || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const parsed = Math.floor(new Date(`${date}T00:00:00Z`).getTime() / 1000);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

function convoyDateLabel(convoy) {
  const unix=Number(convoy?.eventUnix||0);
  if(convoy?.eventTimeValid===true&&Number.isSafeInteger(unix)&&unix>0){
    const fixed=fixedUtcLabel(unix*1000);
    if(fixed)return fixed.slice(0,10)+' UTC+0';
  }
  const departure=verifiedDepartureMs(convoy);
  if(departure!==null)return new Date(departure).toISOString().slice(0,10)+' UTC+0';
  const date=String(convoy?.eventDate||'');
  if(/^\d{4}-\d{2}-\d{2}$/.test(date))
    return date+' (source date; UTC+0 time unverified)';
  return 'Date unavailable (UTC+0 unverified)';
}

function isPlannedUpcoming(convoy, today) {
  const status = String(convoy?.status || '');
  if (['Completed', 'Cancelled', 'Legacy Past'].includes(status)) return false;

  const unix = Number(convoy?.eventUnix || 0);
  if (Number.isFinite(unix) && unix > 0) {
    return unix > Math.floor(Date.now() / 1000);
  }

  const date = String(convoy?.eventDate || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    // A date-only convoy on the current day is ambiguous: without a reliable
    // Meeting Time we cannot know whether it is still upcoming or already over.
    // Keep it tracked in monthly data, but do not present it as "Next Convoy".
    return date > today;
  }

  return false;
}

function plannedSort(a, b) {
  const aValue = convoyDateUnix(a);
  const bValue = convoyDateUnix(b);

  if (aValue !== null && bValue !== null && aValue !== bValue) {
    return aValue - bValue;
  }

  const aDate = String(a?.eventDate || '9999-99-99');
  const bDate = String(b?.eventDate || '9999-99-99');
  const dateCompare = aDate.localeCompare(bDate);
  if (dateCompare !== 0) return dateCompare;

  return String(a?.name || '').localeCompare(String(b?.name || ''));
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
    if(fixed)return fixed+' · '+discordTimestamp(unix,'R');
  }
  return '⚠️ Time unavailable (UTC+0 not verified)';
}
function convoyDepartureLabel(convoy) {
  const ms=verifiedDepartureMs(convoy);
  return ms===null?null:fixedUtcLabel(ms);
}

function compactUpcoming(convoy) {
  const server = convoy.server ? ` · 🎮 ${truncate(convoy.server, 24)}` : '';
  const source = convoy.legacy ? ' 📚' : '';
  const info = !convoy.eventTimeValid || !convoy.confirmedKingsSlot ? ' · ⚠️ Info pending' : '';
  return `${statusIcon(convoy.status)}${source} ${convoyDateLabel(convoy)} — **${truncate(convoy.name, 42)}**${server}${info}`;
}

function buildMessage(overview) {
  if (!overview || !overview.generatedAt) throw new Error('Convoy Overview has no generatedAt source timestamp.');
  const generatedAt = new Date(overview.generatedAt);
  if (!Number.isFinite(generatedAt.getTime())) throw new Error('Convoy Overview source timestamp is invalid.');
  const generatedUnix = Math.floor(generatedAt.getTime() / 1000);
  const currentMonth = generatedAt.toISOString().slice(0, 7);
  const followingMonth = nextMonthKey(currentMonth);
  const month = overview.months?.[currentMonth] || makeEmptyMonth();

  const today = generatedAt.toISOString().slice(0, 10);
  const planning = overview.planning || {};
  const limits=planning.limits||{};
  const capacitySourceChecked=planning.version===2 &&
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
    planning.undatedSourceClaims===0 &&
    Array.isArray(planning.unknownTypes)&&Array.isArray(planning.missingDepartures)&&
    !planning.unknownTypes.some(x=>String(x.date||'').slice(0,7)===currentMonth)&&
    !planning.missingDepartures.some(x=>String(x.date||'').slice(0,7)===currentMonth);
  const todayTotal=Number.isSafeInteger(todayClaims.total)?todayClaims.total:
    (todayClaims.external||0)+(todayClaims.partner||0)+(todayClaims.kings||0);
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


  // Convoy Overview shows every planned convoy, even when some operational
  // details are still pending. Reminder eligibility remains stricter elsewhere.
  const upcoming = [...(overview.countedConvoys || [])]
    .filter((convoy) => {
      const key = convoyMonthKey(convoy);
      return (
        (key === currentMonth || key === followingMonth) &&
        isPlannedUpcoming(convoy, today)
      );
    })
    .sort(plannedSort);

  const next = upcoming[0] || null;

  console.log(
    next
      ? `Convoy Overview next planned: ${next.eventDate || 'date-unknown'} | ${next.name} | source=${next.legacy ? 'legacy-calendar' : 'convoy-center'} | time=${next.eventTimeValid ? next.eventUnix : 'pending'} | slot=${next.confirmedKingsSlot ? 'confirmed' : 'pending'}`
      : 'Convoy Overview next planned: none'
  );

  const lines = [
    MESSAGE_MARKER,
    `🚛 Latest Kings Convoy Center snapshot <t:${generatedUnix}:R>`,
    '',
    `## 📊 ${monthLabel(currentMonth)}`,
    `🚛 **${month.countedConvoys}** Convoys  ·  🟢 **${month.scheduled}** Scheduled  ·  ✅ **${month.completed}** Completed  ·  ❌ **${month.cancelled}** Cancelled`,
    `⚠️ **${month.needsInformation}** Needs Info  ·  ⏳ **${month.readyForApproval}** Ready for Approval`,
    '',
    '## 📈 Convoy Planning — UTC source claims only',
    capacitySourceChecked
      ? `🚛 External **${planning.months?.[currentMonth]?.external ?? 0}/30** · 🤝 Partner **${planning.months?.[currentMonth]?.partner ?? 0}/30** · 👑 Kings **${planning.months?.[currentMonth]?.kings ?? 0}** (no monthly cap)`
      : '⚪ Capacity source not verified; no quotas or available slots certified.',
    capacitySourceChecked
      ? `📅 UTC Today **${todayTotal}/3 total** (Kings ${todayClaims.kings||0} · Partner ${todayClaims.partner||0} · External ${todayClaims.external||0})`
      : null,
    headroomSourceChecked
      ? `📉 Source-only arithmetic headroom: Partner **${Math.max(0,30-(planning.months?.[currentMonth]?.partner||0))}** · External **${Math.max(0,30-(planning.months?.[currentMonth]?.external||0))}** · UTC Today **${Math.max(0,3-todayTotal)}** (NOT confirmed free places).`
      : '⚪ Remaining headroom UNVERIFIED — original Event records require Staff review.',
    capacitySourceChecked
      ? `⚠️ Planning alerts **${monthWarnings.length}** · Daily combined cap reviews **${dailyWarnings.length}** (3/3 or over limit) · <120m spacing warnings **${departureWarnings.length}**`
      : null,
    `🔎 Unclassified: **${unresolvedTypes.length}** · Departure time missing: **${unknownDeparture.length}** · Read errors: **${overview.overall?.convoyReadErrors ?? 0}**`,
    capacitySourceChecked && futureUnclassified!==null &&
      historicUnclassified!==null && undatedClaims!==null
      ? `📋 Manual Event-type reviews: **${futureUnclassified}** future (next 12 UTC months) · **${historicUnclassified}** older · **${undatedClaims}** undated originals. Check Convoy Center; no booking approval.`
      : '⚪ Event-type review backlog UNVERIFIED — original Convoy Center source missing.',
    capacitySourceChecked && monthWarnings.length
      ? `⚠️ **Needs Staff review:** ${monthWarnings.slice(0, 2).map(w => w.code === 'departure-under-two-hours' ? 'Spacing <120m (warning)' : w.code === 'external-month-threshold' || w.code === 'partner-month-threshold' ? (w.code.startsWith('partner')?'Partner ':'External ')+w.threshold+'/30' : w.code.replace(/-/g, ' ')).join(' · ')}${monthWarnings.length > 2 ? ' · +' + (monthWarnings.length - 2) + ' more' : ''}`
      : 'ℹ️ Claims are not Staff approvals; no free capacity certified.',
    '',
    '## ⏭️ Next Convoy'
  ];

  if (!next) {
    lines.push('No upcoming planned convoy in the current or next month.');
  } else {
    lines.push(
      `**${truncate(next.name, 70)}**`,
      next.eventType && next.eventType !== 'Legacy Calendar' ? `📋 **Event Type:** ${next.eventType}` : null,
      `🕒 **Meeting Time:** ${convoyTimeLabel(next)}`,
      convoyDepartureLabel(next) ? `🚦 **Departure Time:** ${convoyDepartureLabel(next)}` : null,
      next.server ? `🎮 **Server:** ${truncate(next.server, 90)}` : null,
      next.meetingPoint ? `📍 **Meeting Point:** ${next.meetingPoint}` : null,
      next.route ? `🛣️ **Route:** ${next.route}` : null,
      next.kingsSlot ? `🚚 **Kings Slot:** ${next.kingsSlot}` : '🚚 **Kings Slot:** ⚠️ Not recorded yet',
      next.slotImageMessageUrl ? `🖼️ **Kings Slot Image:** [Open original slot image](${next.slotImageMessageUrl})` : null,
      next.eventUrl ? `🔗 **TruckersMP Event:** ${next.eventUrl}` : '🔗 **TruckersMP Event:** ⚠️ Not recorded yet',
      next.legacy ? '📚 **Source:** Legacy Convoy Calendar (read-only migration)' : null
    );
  }

  lines.push('', `## 📅 Upcoming Convoys — ${monthLabel(currentMonth)} & ${monthLabel(followingMonth)}`);
  const shown = upcoming.slice(0, 5);
  if (shown.length === 0) {
    lines.push('— No upcoming convoys scheduled for the current or next month.');
  } else {
    for (const convoy of shown) lines.push(compactUpcoming(convoy));
    if (upcoming.length > shown.length) lines.push(`…and **${upcoming.length - shown.length}** more.`);
  }

  lines.push(
    '',
    '## 📋 System Overview',
    `👑 Confirmed Kings Slots: **${overview.overall?.confirmedKingsSlots ?? overview.overall?.countedConvoys ?? 0}**  ·  📥 New Convoy Center: **${overview.overall?.realConvoySubmissions || 0}**`,
    `📚 Legacy Calendar: **${overview.overall?.legacyActiveConvoys || 0}** active · **${overview.overall?.legacyDuplicatesSuppressed || 0}** duplicate(s) suppressed`,
    `🗓️ Upcoming Planned (current + next month): **${upcoming.length}**  ·  ⚠️ Missing Date: **${overview.overall?.undatedCountedConvoys || 0}**  ·  🕒 Missing/Invalid Time: **${overview.overall?.invalidEventTimeConvoys || 0}**`,
    '',
    '🤖 Scheduled checks approx. every 15 minutes (GitHub may delay). 📚 = legacy calendar. ⚠️ Info pending = meeting time or Kings Slot missing.'
  );

  // Keep complete fields / links intact when Discord's 2000-character cap
  // applies; never cut a TruckersMP URL in the middle.
  const usable = lines.filter((value) => value !== null && value !== undefined);
  const footer = '… More convoy details are available in the Kings Convoy Center.';
  let content = usable.join('\n');
  if (brandMessageContent(content).length > 1950) {
    const retained = [];
    for (const line of usable) {
      const candidate = [...retained, line, footer].join('\n');
      if (brandMessageContent(candidate).length > 1950) break;
      retained.push(line);
    }
    content = [...retained, footer].join('\n');
  }
  if (brandMessageContent(content).length > 1950) throw new Error('Kings Convoy Overview exceeds Discord content limit.');
  return content;
}

async function main() {
  const overview = JSON.parse(fs.readFileSync(OVERVIEW_PATH, 'utf8'));
  const bot = await discord('/users/@me');
  const channel = await discord(`/channels/${CHANNEL_ID}`);

  if (channel.guild_id && channel.guild_id !== GUILD_ID) {
    throw new Error(`Overview channel ${CHANNEL_ID} does not belong to guild ${GUILD_ID}.`);
  }

  const content = buildMessage(overview);
  const expectedStoredContent = brandMessageContent(content);
  const messages = await discord(`/channels/${CHANNEL_ID}/messages?limit=100`);
  const matching = (messages || [])
    .filter((message) =>
      message.author?.id === bot.id &&
      (String(message.content || '').includes(MESSAGE_TEXT) || String(message.content || '').includes('Kings Convoy Overview'))
    )
    .sort((a, b) => new Date(a.timestamp || 0) - new Date(b.timestamp || 0));

  let existing = matching[0] || null;

  if (!existing) {
    existing = await discord(`/channels/${CHANNEL_ID}/messages`, {
      method: 'POST',
      body: {
        content,
        allowed_mentions: { parse: [] }
      }
    });
    console.log(`Created Kings Convoy Overview message: ${existing?.id || 'unknown'}`);
  } else if ((existing.content || '').trim() === expectedStoredContent.trim()) {
    console.log(`Kings Convoy Overview unchanged: ${existing.id}`);
  } else {
    await discord(`/channels/${CHANNEL_ID}/messages/${existing.id}`, {
      method: 'PATCH',
      body: {
        content,
        allowed_mentions: { parse: [] }
      }
    });
    console.log(`Updated Kings Convoy Overview message: ${existing.id}`);
  }

  let removedDuplicates = 0;
  for (const duplicate of matching.slice(1)) {
    await discord(`/channels/${CHANNEL_ID}/messages/${duplicate.id}`, { method: 'DELETE' });
    removedDuplicates += 1;
  }
  if (removedDuplicates > 0) {
    console.log(`Removed ${removedDuplicates} duplicate Kings Convoy Overview message(s).`);
  }
}

main().catch((error) => {
  console.error('Kings Convoy Overview Discord sync failed:', error.message);
  process.exit(1);
});
