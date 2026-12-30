const { statisticsPeriod, supportsLimitedReport, LIMITED_REPORT_MARKER, expectedDates, periodForVerificationTarget } = require('./monthly-report-verifier');
const {scanMonthlyHistory,makeMonthlyReceipt}=require('./monthly-discord-proof');
const {validateState:validateMilestoneState,thresholds:milestoneThresholds,COHORTS:milestoneCohorts,key:milestoneKey}=require('./discord-milestone-state');
const {readOfficialState,validateSeries}=require('./official-membership-statistics');
require('./kings-branding').installDiscordBranding();
const fs = require('fs');
const {readStatisticsDocument} = require('./statistics-source-provenance');
const {loadPublicationState} = require('./report-publication-journal-guard');
const { attendedRegisteredConvoysForPeriod } = require('./convoy-participation');
const {reviewedNovemberParticipation}=require('./monthly-report-reviewed-participation');
const {decryptEventState}=require('./event-leadership-state');
const {mergeHistory,participationFromHistory}=require('./event-durable-history');
const path = require('path');

const WEBHOOK_URL = process.env.MONTHLY_REPORT_DISCORD_WEBHOOK_URL || null;
const DISCORD_BOT_TOKEN = process.env.DISCORD_BOT_TOKEN || null;
const NEWS_ROLE_ID = process.env.NEWS_NOTIFICATIONS_ROLE_ID || null;
const PREVIEW_MODE = String(process.env.MONTHLY_REPORT_PREVIEW || '').toLowerCase() === 'true';
const OFFLINE_PREFLIGHT = process.argv?.includes('--offline-preflight') === true;

const DATA_DIR = path.join(__dirname, 'data');
const STATISTICS_FILE = path.join(DATA_DIR, 'statistics.json');
const DRIVER_HISTORY_FILE = path.join(DATA_DIR, 'driver-history.json');
const CHANGELOG_QUEUE_FILE = path.join(DATA_DIR, 'changelog-queue.json');
const CHANGELOG_HISTORY_FILE = path.join(DATA_DIR, 'changelog-history.json');
const STATE_FILE = path.join(DATA_DIR, 'monthly-report-state.json');
const CONVOY_OVERVIEW_FILE = path.join(__dirname, 'output', 'convoy-overview.json');
const OCTOBER_BACKFILL = process.env.MONTHLY_REPORT_CONVOY_BACKFILL === '2026-10';

const DISCORD_API = 'https://discord.com/api/v10';
const REQUEST_TIMEOUT_MS = 15000;

function nowISO() {
  return new Date().toISOString();
}

function readJson(file, fallback = null) {
  if (!fs.existsSync(file)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    console.warn(`Could not read ${path.basename(file)}: ${error.message}`);
    return fallback;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function number(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function normalizeDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatSigned(value) {
  const parsed = number(value);
  return parsed > 0 ? `+${parsed}` : String(parsed);
}

function percent(part, total) {
  return total > 0 ? Math.round((part / total) * 100) : 0;
}

function monthName(date) {
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC'
  }).format(date);
}

function monthKey(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function getPreviousMonth() {
  const now = new Date();
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 1, 1));
  return { start, end, key: monthKey(start), label: monthName(start) };
}

function getOctober2026() {
  return {
    start: new Date('2026-10-01T00:00:00.000Z'),
    end: new Date('2026-11-01T00:00:00.000Z'),
    key: '2026-10',
    label: 'October 2026'
  };
}

function loadConvoyParticipation(period) {
  const reviewed=reviewedNovemberParticipation(period);
  if(reviewed){
    console.log('November 2026 participation: 22 CEO-confirmed convoys; confirmed-slot total unavailable.');
    return reviewed;
  }
  const overview = readJson(CONVOY_OVERVIEW_FILE, null);
  const generatedAt = normalizeDate(overview?.generatedAt);
  if (!generatedAt ||
      Math.abs(Date.now() - generatedAt.getTime()) > 60 * 60 * 1000) {
    throw new Error('Fresh (max 60 minutes) Convoy Overview is required before publishing participation counts.');
  }
  if (String(overview.guildId || '') !== '1114967437788577792') {
    throw new Error('Convoy Overview is not from the official Kings Discord.');
  }
  let result;
  // Existing official participation policy is unchanged. For closed
  // periods, join the fresh source with the encrypted retained inventory.
  // Never publish retained history from a stale or unreadable live source.
  if(process.env.KINGS_USE_DURABLE_EVENT_HISTORY==='true'){
    const protectedState=readJson(path.join(DATA_DIR,'event-leadership-report-state.json'),null);
    if(protectedState?.encrypted!==true)throw Error('Protected Event history unavailable');
    const state=decryptEventState(protectedState,process.env.EVENT_LEADERSHIP_STATE_KEY);
    const report=readJson(path.join(__dirname,'output','convoy-check-results.json'),null);
    const ledger=mergeHistory(state.durableEventHistory,report,overview);
    result=participationFromHistory(ledger,period);
  }else result = attendedRegisteredConvoysForPeriod(overview, period);
  console.log('Kings held, registered convoy participation: ' + result.count +
    ' (with confirmed slots: ' + result.confirmedSlotCount +
    ', undated: ' + result.undatedRegistered +
    ', cancelled: ' + result.cancelledExcluded +
    ', not yet held: ' + result.notYetHeld + ')');
  return result;
}

function getPreviewMonth() {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  return { start, end: now, key: 'preview', label: `${monthName(start)} • Preview` };
}

function eachUtcDate(period) {
  const dates = [];
  for (let t = period.start.getTime(); t < period.end.getTime(); t += 86400000) {
    dates.push(new Date(t).toISOString().slice(0, 10));
  }
  return dates;
}

function loadStatistics(allowMissing = false) {
  const raw=readStatisticsDocument(STATISTICS_FILE,{allowMissing});
  const history=Array.isArray(raw)?raw:(Array.isArray(raw.history)?raw.history:raw.days);
  return history.slice().sort((a,b)=>String(a.date).localeCompare(String(b.date)));
}

function getMonthStatistics(history, period) {
  return history.filter((day) => {
    const date = normalizeDate(`${day.date}T00:00:00.000Z`);
    return Boolean(date && date >= period.start && date < period.end);
  });
}

function verifyCalendarCoverage(days, period) {
  const expectedDates = eachUtcDate(period);
  const observedDates = new Set(days.map((day) => String(day.date)));
  const missingDates = expectedDates.filter((date) => !observedDates.has(date));
  return {
    complete: missingDates.length === 0 && observedDates.size >= expectedDates.length,
    expectedDays: expectedDates.length,
    recordedDays: observedDates.size,
    missingDates
  };
}

function buildStatistics(days) {
  if (!days.length) return null;
  const first = days[0];
  const last = days[days.length - 1];
  const startMembers = number(first.startMembers, first.members);
  const endMembers = number(last.members, startMembers);
  return {
    recordedDays: days.length,
    firstRecordedDate: first.date,
    lastRecordedDate: last.date,
    startMembers,
    endMembers,
    growth: endMembers - startMembers,
    peakOnline: Math.max(0, ...days.map((day) => number(day.peakOnline))),
    peakETS2: Math.max(0, ...days.map((day) => number(day.peakETS2))),
    peakATS: Math.max(0, ...days.map((day) => number(day.peakATS)))
  };
}

// The map and official membership observations are different evidence streams.
// Never infer peaks, month boundaries, or individual joins from a missing map.
function buildLimitedStatistics(coverage, period, series) {
  const days = series ? validateSeries(series).days.filter(day =>
    Date.parse(day.firstAt) >= period.start.getTime() &&
    Date.parse(day.lastAt) < period.end.getTime()) : [];
  const first = days[0], last = days.at(-1);
  const hasInterval = first && last && first.firstAt < last.lastAt;
  return {
    publicationQuality: 'limited',
    expectedDays: coverage.expectedDays,
    recordedDays: coverage.recordedDays,
    missingDates: coverage.missingDates.slice(),
    memberObservationDays: days.length,
    memberFirstAt: first?.firstAt ?? null,
    memberLastAt: last?.lastAt ?? null,
    startMembers: first?.firstCount ?? null,
    endMembers: last?.lastCount ?? null,
    growth: hasInterval ? last.lastCount - first.firstCount : null,
    peakOnline: null, peakETS2: null, peakATS: null
  };
}

function utcObservation(at) {
  return at.slice(0,16).replace('T',' ') + ' UTC';
}

function buildActivityAnalytics(days) {
  let ets2Samples = 0;
  let atsSamples = 0;
  let sampleCount = 0;
  const serverSamples = {};

  for (const day of days) {
    ets2Samples += number(day.ets2PlayerSamples);
    atsSamples += number(day.atsPlayerSamples);
    sampleCount += number(day.activitySamples);
    const servers = day.serverPlayerSamples && typeof day.serverPlayerSamples === 'object'
      ? day.serverPlayerSamples
      : {};
    for (const [server, count] of Object.entries(servers)) {
      serverSamples[server] = number(serverSamples[server]) + number(count);
    }
  }

  const totalActivity = ets2Samples + atsSamples;
  const ranking = Object.entries(serverSamples)
    .map(([server, count]) => ({ server, count: number(count) }))
    .sort((a, b) => b.count - a.count || a.server.localeCompare(b.server));
  const mostUsed = ranking[0] || null;

  return {
    sampleCount,
    totalActivity,
    ets2Samples,
    atsSamples,
    ets2Percent: percent(ets2Samples, totalActivity),
    atsPercent: percent(atsSamples, totalActivity),
    mostUsedServer: mostUsed?.server || null,
    mostUsedPercent: mostUsed ? percent(mostUsed.count, totalActivity) : 0
  };
}

function loadDriverHistory() {
  const history = readJson(DRIVER_HISTORY_FILE, null);
  return history && Array.isArray(history.events) ? history : null;
}

function getDriverMovement(history, period) {
  const initializedAt = normalizeDate(history?.initializedAt);
  const complete = Boolean(initializedAt && initializedAt <= period.start);
  if (!complete) {
    return {
      complete: false,
      initializedAt: initializedAt?.toISOString() || null,
      joined: null,
      left: null,
      net: null,
      nameChanges: null
    };
  }

  let joined = 0;
  let left = 0;
  let nameChanges = 0;
  for (const event of history.events) {
    const date = normalizeDate(event.occurredAt || event.detectedAt);
    if (!date || date < period.start || date >= period.end) continue;
    if (event.type === 'join') joined++;
    if (event.type === 'leave') left++;
    if (event.type === 'name_change') nameChanges++;
  }
  return { complete: true, initializedAt: initializedAt.toISOString(), joined, left, net: joined - left, nameChanges };
}

function collectMilestoneObjects(value, results = []) {
  if (Array.isArray(value)) {
    for (const item of value) collectMilestoneObjects(item, results);
    return results;
  }
  if (!value || typeof value !== 'object') return results;
  if (typeof value.source === 'string' && /^milestone-\d+$/.test(value.source)) results.push(value);
  for (const child of Object.values(value)) {
    if (child && typeof child === 'object') collectMilestoneObjects(child, results);
  }
  return results;
}

function getMilestones(period) {
  const queue = readJson(CHANGELOG_QUEUE_FILE, []);
  const history = readJson(CHANGELOG_HISTORY_FILE, []);
  const unique = new Map();
  for (const item of [
    ...collectMilestoneObjects(queue),
    ...collectMilestoneObjects(history)
  ]) {
    const date = normalizeDate(item.addedAt);
    if (!date || date < period.start || date >= period.end) continue;
    const match = String(item.source).match(/^milestone-(\d+)$/);
    if (match) unique.set(item.source, Number(match[1]));
  }
  return [...unique.values()].sort((a, b) => a - b);
}

function loadReportState() {
  const state=loadPublicationState(STATE_FILE,'publishedMonths',()=>({
    version:2, createdAt:nowISO(), updatedAt:nowISO(), publishedMonths:[]
  }));
  state.version=2;
  return state;
}
function saveReportState(state) {
  state.version = 2;
  state.updatedAt = nowISO();
  if (state.publishedMonths.length > 60) state.publishedMonths = state.publishedMonths.slice(-60);
  writeJson(STATE_FILE, state);
}

function reportMarker(period) {
  return `Kings Logistics — ${period.label} Monthly Report`;
}

function getDiscordMilestones(period) {
  // The old TruckersMP milestone policy applies to historical months only.
  if (period.end <= new Date('2026-12-28T00:00:00Z')) return null;
  let state;
  try {state=validateMilestoneState(readJson(path.join(DATA_DIR,'milestones.json'),null));}
  catch {return {status:'unavailable',events:[]};}
  const events=state.reached.filter(x=>x.status==='published'&&
    Date.parse(x.publishedAt)>=period.start.getTime()&&Date.parse(x.publishedAt)<period.end.getTime())
    .map(x=>({cohort:x.cohort,threshold:x.threshold,messageId:x.messageId,publishedAt:x.publishedAt}));
  const reached=new Set(state.reached.map(x=>milestoneKey(x.cohort,x.threshold)));
  const due=milestoneCohorts.some(c=>milestoneThresholds(c,state.snapshot[c]).some(n=>!reached.has(milestoneKey(c,n))));
  const partial=Date.parse(state.initializedAt)>period.start.getTime()||
    Date.parse(state.snapshot.at)<period.end.getTime()||Boolean(state.pending)||due;
  return {status:partial?'partial':'covered',initializedAt:state.initializedAt,observedThroughAt:state.snapshot.at,events};
}

function buildReport(period, statistics, activity, movement, milestones, convoys, discordMilestones=null) {
  const lines = [];
  if (!PREVIEW_MODE && NEWS_ROLE_ID) lines.push(`<@&${NEWS_ROLE_ID}>`, '');
  lines.push(`👑📊 **${reportMarker(period)}**`, '');
  if (PREVIEW_MODE) lines.push('**PREVIEW — this is not an official monthly publication.**', '');
  const limited = statistics.publicationQuality === 'limited';
  if (limited) lines.push('**' + LIMITED_REPORT_MARKER + '**', 'TruckersMP map data is incomplete. Only verified information is shown.', '');
  else lines.push('Another month of Kings Logistics activity, growth and community is behind us. Here is the monthly overview.', '');
  const partial = statisticsPeriod(period).start > period.start;
  if (partial) lines.push(limited ? '*Member and TruckersMP reporting starts 19 December (UTC); earlier data is outside this reporting period.*' : '*Member and TruckersMP statistics cover 19 December onward (UTC); earlier data is outside this reporting period. Other sections retain their own monthly coverage.*', '');
  lines.push('**Members**');
  if (limited) {
    if (statistics.memberFirstAt) {
      lines.push(`First observation: **${statistics.startMembers}** (${utcObservation(statistics.memberFirstAt)})`);
      lines.push(`Latest observation: **${statistics.endMembers}** (${utcObservation(statistics.memberLastAt)})`);
      if (statistics.growth !== null) lines.push(`Observed net change: **${formatSigned(statistics.growth)}**`);
      lines.push(`Official VTC data: ${statistics.memberObservationDays} observed UTC days; not a full-month count.`, '');
    } else lines.push('*No verified membership observations available.*', '');
  } else {
    lines.push(`${partial ? 'Start of Reporting Period' : 'Start of Month'}: **${statistics.startMembers}**`);
    lines.push(`End of Month: **${statistics.endMembers}**`);
    lines.push(`${partial ? 'Reporting Period Growth' : 'Monthly Growth'}: **${formatSigned(statistics.growth)}**`, '');
  }
  lines.push('**Driver Movement**');
  if (limited) {
    if (movement.complete) {
      lines.push(`Recorded joins: **${movement.joined}** • recorded departures: **${movement.left}**`);
      lines.push(`Recorded net change: **${formatSigned(movement.net)}**`);
      lines.push('*Recorded Discord roster changes only; full-month coverage is not certified.*');
    } else lines.push('*Full-month Driver Movement is not verified.*');
  } else if (movement.complete) {
    lines.push(`Joined: **${movement.joined}**`);
    lines.push(`Left: **${movement.left}**`);
    lines.push(`Net Growth: **${formatSigned(movement.net)}**`);
    lines.push(`Name Changes: **${movement.nameChanges}**`);
  } else {
    lines.push('*Driver History did not cover the complete month, so monthly movement totals are intentionally omitted.*');
  }
  lines.push('', '**TruckersMP Activity**');
  if (limited) {
    lines.push(`Verified map days: **${statistics.recordedDays}/${statistics.expectedDays}** (UTC).`);
    lines.push('Online peaks, activity and server ranking: **Unavailable — incomplete map data.**');
  } else {
    lines.push(`Highest Online: **${statistics.peakOnline}**`);
    lines.push(`ETS2 Peak: **${statistics.peakETS2}**`);
    lines.push(`ATS Peak: **${statistics.peakATS}**`);
  }
  if (!limited && activity.totalActivity > 0) {
    lines.push(`Activity Distribution: **ETS2 ${activity.ets2Percent}% • ATS ${activity.atsPercent}%**`);
    if (activity.mostUsedServer) lines.push(`Most Used Server: **${activity.mostUsedServer}** (${activity.mostUsedPercent}%)`);
  }
  lines.push('', '**Convoy Participation**');
  lines.push(`Convoys Participated: **${convoys.count}**`);
  if (convoys.confirmedSlotCount == null) lines.push('With Confirmed Kings Slot: **Unavailable / not fully verified**');
  else lines.push(`With Confirmed Kings Slot: **${convoys.confirmedSlotCount}**`);
  if(convoys.source==='ceo-confirmed-november-convoy-list') lines.push('*Participation confirmed by Kings leadership from the November convoy list.*');
  lines.push('', '**Milestones**');
  if (!discordMilestones) {
    if (!milestones.length) lines.push(limited ? 'No verified new 50-member milestone recorded.' : 'No new 50-member milestone was reached this month.');
    else for (const milestone of milestones) lines.push(`👑 **${milestone} TruckersMP Members reached**`);
  } else {
    for (const milestone of milestones) lines.push(`👑 **${milestone} TruckersMP Members reached (legacy tracking)**`);
    for (const item of discordMilestones.events) lines.push(`👑 **${item.threshold.toLocaleString('en-US')} ${item.cohort==='community'?'Discord Community Members (excluding bots)':'confirmed Kings Drivers'} reached**`);
    if (discordMilestones.status==='unavailable') lines.push('*Discord milestone history unavailable — no claim about new milestones.*');
    else {
      if (!discordMilestones.events.length) lines.push('No new verified Discord milestone publication recorded.');
      if (discordMilestones.status==='partial') lines.push('*Discord milestone coverage is partial; reached baselines are not new publications.*');
    }
  }
  lines.push('', 'Thank you to everyone who continues to be part of the Kings Family and contributes to Kings Logistics.', '');
  lines.push('*Kings Logistics — Connecting the world, creating friendships.*');
  return lines.join('\n');
}

function webhookBaseUrl() {
  if (!WEBHOOK_URL) return null;
  const url = new URL(WEBHOOK_URL);
  url.searchParams.delete('wait');
  return url;
}

async function fetchWebhookMetadata() {
  if (!WEBHOOK_URL) throw new Error('MONTHLY_REPORT_DISCORD_WEBHOOK_URL is missing.');
  const url = webhookBaseUrl();
  const response = await fetch(url, {
    method: 'GET',
    headers: { 'User-Agent': 'Kings Logistics Monthly Report/2.0' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Monthly Report webhook metadata failed: HTTP ${response.status} - [redacted]`);
  return text ? JSON.parse(text) : null;
}

async function discordGet(pathname) {
  if (!DISCORD_BOT_TOKEN) throw new Error('DISCORD_BOT_TOKEN is missing for Monthly Report duplicate protection.');
  const response = await fetch(`${DISCORD_API}${pathname}`, {
    method: 'GET',
    headers: {
      Authorization: `Bot ${DISCORD_BOT_TOKEN}`,
      'User-Agent': 'Kings Logistics Monthly Report/2.0'
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Discord API ${response.status} on GET ${pathname}: [redacted]`);
  return text ? JSON.parse(text) : null;
}

async function findExistingDiscordReport(period) {
  const webhook = await fetchWebhookMetadata();
  if (!/^\d{17,22}$/.test(String(webhook?.id || ''))) throw new Error('Monthly Report webhook metadata did not include a valid webhook ID.');
  const configured = new URL(WEBHOOK_URL);
  const targetChannelId = configured.searchParams.get('thread_id') || webhook.channel_id;
  if (!/^\d{17,22}$/.test(String(targetChannelId || ''))) throw new Error('Monthly Report webhook target channel could not be resolved.');

  const matches = await scanMonthlyHistory(discordGet,String(targetChannelId),String(webhook.id),period);
  if (matches.length > 1) throw new Error('Duplicate official Monthly Reports found; publication blocked.');
  const existing = matches[0] || null;
  if (existing && (!/^\d{17,22}$/.test(String(existing.id || '')) || String(existing.channel_id || '') !== String(targetChannelId))) {
    throw new Error('Existing Monthly Report identity unverified; publication blocked.');
  }
  return { webhook, targetChannelId: String(targetChannelId), existing };
}

async function sendReport(content) {
  if (!WEBHOOK_URL) throw new Error('MONTHLY_REPORT_DISCORD_WEBHOOK_URL is missing.');
  if (content.length > 2000) throw new Error(`Monthly Report is too long for Discord: ${content.length} characters.`);

  const url = new URL(WEBHOOK_URL);
  url.searchParams.set('wait', 'true');
  const payload = {
    content,
    allowed_mentions: !PREVIEW_MODE && NEWS_ROLE_ID
      ? { parse: [], roles: [NEWS_ROLE_ID] }
      : { parse: [] }
  };
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Monthly Report Discord webhook failed: HTTP ${response.status} - [redacted]`);
  return text ? JSON.parse(text) : null;
}

async function verifySentMonthlyReport(sent, target, period, content) {
  const id = String(sent?.id || '');
  const channel = String(target?.targetChannelId || '');
  const webhook = String(target?.webhook?.id || '');
  if (![id,channel,webhook].every(value=>/^\d{17,22}$/.test(value)))
    throw new Error('Monthly Report publication identity unavailable; state not advanced.');
  const stored = await discordGet('/channels/'+channel+'/messages/'+id);
  const expected = require('./kings-branding').brandMessageContent(content);
  if (String(stored?.id || '') !== id || String(stored?.channel_id || '') !== channel ||
      String(stored?.webhook_id || '') !== webhook || String(stored?.content || '') !== expected ||
      !String(stored.content).includes(reportMarker(period)) || String(stored.content).includes('PREVIEW'))
    throw new Error('Monthly Report Discord readback mismatch; state not advanced.');
  makeMonthlyReceipt(stored,period,webhook);
  return stored;
}

function makeStateEntry(period, statistics, activity, movement, milestones, discord, extra = {}) {
  return {
    key: period.key,
    month: period.label,
    publishedAt: new Date(discord.timestamp).toISOString(),
    publicationReceipt: makeMonthlyReceipt(discord,period,String(discord.webhook_id)),
    startMembers: statistics.startMembers,
    endMembers: statistics.endMembers,
    growth: statistics.growth,
    joined: movement.complete && statistics.publicationQuality !== 'limited' ? movement.joined : null,
    left: movement.complete && statistics.publicationQuality !== 'limited' ? movement.left : null,
    netDriverGrowth: movement.complete && statistics.publicationQuality !== 'limited' ? movement.net : null,
    nameChanges: movement.complete && statistics.publicationQuality !== 'limited' ? movement.nameChanges : null,
    driverHistoryComplete: movement.complete && statistics.publicationQuality !== 'limited',
    driverHistoryInitializedAt: movement.initializedAt,
    peakOnline: statistics.peakOnline,
    peakETS2: statistics.peakETS2,
    peakATS: statistics.peakATS,
    mostUsedServer: activity.mostUsedServer,
    ...(statistics.publicationQuality === 'limited' ? {
      publicationQuality: 'limited', mapExpectedDays: statistics.expectedDays,
      mapRecordedDays: statistics.recordedDays, mapMissingDates: statistics.missingDates,
      membershipSource: 'truckersmp-official-v2', memberObservationDays: statistics.memberObservationDays,
      memberFirstAt: statistics.memberFirstAt, memberLastAt: statistics.memberLastAt,
      recordedDriverMovement: movement.complete ? {joined: movement.joined, left: movement.left, net: movement.net} : null
    } : {}),
    milestones,
    convoysParticipated: extra.convoysParticipated ?? null,
    convoysWithConfirmedSlot: extra.convoysWithConfirmedSlot ?? null,
    convoyParticipationSource: extra.convoyParticipationSource || null,
    discordMessageId: discord?.id || null,
    discordChannelId: discord?.channel_id || null,
    ...extra
  };
}

async function backfillOctoberConvoyParticipation() {
  if (PREVIEW_MODE) throw new Error('Convoy backfill cannot run in preview mode.');
  const period = getOctober2026();
  const reportState = loadReportState();
  const entry = reportState.publishedMonths.find((month) => month.key === period.key);
  if (!entry?.discordMessageId || !entry?.discordChannelId) {
    throw new Error('Existing October Monthly Report publication ID is required; will not create a duplicate.');
  }
  const convoys = loadConvoyParticipation(period);
  const webhook = await fetchWebhookMetadata();
  const channel = await discordGet('/channels/' + entry.discordChannelId + '/messages/' + entry.discordMessageId);
  if (String(channel?.webhook_id || '') !== String(webhook.id || '') ||
      !String(channel.content || '').includes(reportMarker(period)) ||
      String(channel.content || '').includes('PREVIEW')) {
    throw new Error('October Discord message does not match the official published Kings report.');
  }
  const oldContent = String(channel.content);
  const section = '**Convoy Participation**';
  const replacement = section + '\n' +
    'Convoys Participated: **' + convoys.count + '**\n' +
    'With Confirmed Kings Slot: **' + convoys.confirmedSlotCount + '**';
  let updatedContent = null;
  if (oldContent.includes(section)) {
    // Edit only the known Convoy block of the original published report.
    // Do not rewrite unrelated stats or create a second Discord report.
    const pattern = /\*\*Convoy Participation\*\*\n(?:Convoys Participated \(Confirmed Kings Slot\): \*\*\d+\*\*|Convoys Participated: \*\*\d+\*\*\nWith Confirmed Kings Slot: \*\*\d+\*\*)/g;
    const found = [...oldContent.matchAll(pattern)];
    if (found.length !== 1) throw new Error('Existing October report has an unknown/duplicate convoy section.');
    updatedContent = oldContent.replace(pattern, replacement);
  } else {
    if (!oldContent.includes('**Milestones**')) {
      throw new Error('Existing October report has no known insertion anchor.');
    }
    updatedContent = oldContent.replace('**Milestones**', replacement + '\n\n**Milestones**');
  }
  if (updatedContent === oldContent &&
      Number(entry.convoysParticipated) === convoys.count &&
      Number(entry.convoysWithConfirmedSlot) === convoys.confirmedSlotCount &&
      entry.convoyParticipationSource === convoys.source) {
    console.log('October registered convoy participation is already current.');
    return;
  }
  if (!updatedContent || updatedContent.length > 2000) {
    throw new Error('October Monthly Report cannot be safely updated within Discord length limits.');
  }
  if (updatedContent === oldContent) {
    // Discord was already edited; only persist the previously uncheckpointed state.
    entry.convoysParticipated = convoys.count;
    entry.convoysWithConfirmedSlot = convoys.confirmedSlotCount;
    entry.convoyParticipationSource = convoys.source;
    entry.convoyParticipationUpdatedAt = nowISO();
    saveReportState(reportState);
    console.log('October published Discord convoy section already correct; updated state only.');
    return;
  }
  if (!WEBHOOK_URL) throw new Error('October Monthly Report webhook is missing.');
  const url = webhookBaseUrl();
  url.pathname = url.pathname.replace(/\/$/, '') + '/messages/' + encodeURIComponent(entry.discordMessageId);
  const response = await fetch(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: updatedContent, allowed_mentions: { parse: [] } }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });
  const text = await response.text();
  if (!response.ok) throw new Error('Updating original October Discord report failed: HTTP ' + response.status + ' ' + '[redacted]');
  const edited = text ? JSON.parse(text) : null;
  if (String(edited?.id) !== String(entry.discordMessageId) ||
      String(edited?.content || '') !== updatedContent) {
    throw new Error('Discord did not confirm the original October report edit; do not claim completion.');
  }
  entry.convoysParticipated = convoys.count;
  entry.convoysWithConfirmedSlot = convoys.confirmedSlotCount;
  entry.convoyParticipationSource = convoys.source;
  entry.convoyParticipationUpdatedAt = nowISO();
  saveReportState(reportState);
  console.log('Existing October Monthly Report updated in place; message ID ' + entry.discordMessageId);
}

// Local, aggregate-only planning view. This is intentionally not the existing
// Discord preview: no webhook, no protected Convoy read, no journal changes.
// A final report is still built from fresh sources in the scheduled workflow.
function buildOfflinePreflight(now = new Date()) {
  const period = periodForVerificationTarget('current', now);
  const reporting = statisticsPeriod(period);
  const closed = now >= period.end;
  const cutoff = new Date(Math.min(now.getTime(), period.end.getTime()));
  const expected = expectedDates(period, now, closed);
  const actual = new Set(loadStatistics(supportsLimitedReport(period)).map(day => day.date));
  const today = now.toISOString().slice(0, 10);
  const completed = expected.filter(date => date < today);
  const missingDates = expected.filter(date => !actual.has(date));
  const missingCompletedDates = completed.filter(date => !actual.has(date));
  const fullPeriodDays = expectedDates(period, now, true);
  const coverage = {expectedDays:expected.length,recordedDays:expected.length-missingDates.length,missingDates};
  // Reuse the production independent membership calculation; exclude
  // observations after this exact planning cutoff (not a month-end total).
  const membership = buildLimitedStatistics(coverage, {...reporting,end:cutoff}, readOfficialState().membershipObservations);
  const movement = getDriverMovement(loadDriverHistory(), {...period,end:cutoff});
  const alreadyPublished = loadReportState().publishedMonths.some(item => item.key === period.key);
  return {
    mode:'offline-preflight',checkedAt:now.toISOString(),month:period.key,monthClosed:closed,
    reportingStart:reporting.start.toISOString().slice(0,10),
    scheduledPublishAt:new Date(period.end.getTime()+10*60*60*1000).toISOString(),
    statistics:{expectedDaysToDate:expected.length,recordedDaysToDate:coverage.recordedDays,
      completedDays:completed.length,recordedCompletedDays:completed.length-missingCompletedDates.length,
      missingCompletedDates,currentDayPending:!closed&&missingDates.includes(today),
      fullPeriodExpectedDays:fullPeriodDays.length,fullMapCoverageReady:closed&&missingDates.length===0,
      limitedPolicyApplies:supportsLimitedReport(period),
      limitedCandidate:supportsLimitedReport(period)&&missingCompletedDates.length>0},
    membership:{source:'truckersmp-official-v2',observedDays:membership.memberObservationDays,
      firstAt:membership.memberFirstAt,lastAt:membership.memberLastAt,
      firstCount:membership.startMembers,lastCount:membership.endMembers,observedNetChange:membership.growth},
    driverMovement:{historyInitializedBeforeMonth:movement.complete,
      recordedJoins:movement.joined,recordedDepartures:movement.left,recordedNetChange:movement.net,
      fullMonthAccepted:false},
    convoyParticipation:'pending-protected-live-source',milestones:'pending-final-source-review',
    journalAlreadyPublished:alreadyPublished,discordUniqueness:'not-checked',
    readyToPublish:false,fullAcceptance:false,filesWritten:0,networkRequests:0
  };
}

async function createMonthlyReport() {
  if (OFFLINE_PREFLIGHT) {
    if (PREVIEW_MODE || OCTOBER_BACKFILL) throw Error('Offline preflight cannot be combined with a Discord preview or backfill.');
    const result = buildOfflinePreflight();
    console.log(JSON.stringify(result,null,2));
    return result;
  }
  if (OCTOBER_BACKFILL) return backfillOctoberConvoyParticipation();
  const period = PREVIEW_MODE ? getPreviewMonth() : getPreviousMonth();
  console.log(`Preparing Monthly Report for ${period.label}...`);
  if (PREVIEW_MODE) console.log('Preview mode enabled.');

  const limitedAllowed = supportsLimitedReport(period);
  const history = loadStatistics(limitedAllowed);
  const reportingPeriod = statisticsPeriod(period);
  const monthDays = getMonthStatistics(history, reportingPeriod);
  const coverage = verifyCalendarCoverage(monthDays, reportingPeriod);
  const limited = !coverage.complete || !monthDays.length;
  console.log(`Calendar coverage: ${coverage.recordedDays}/${coverage.expectedDays} days.`);
  if (limited) {
    console.log(`Missing dates: ${coverage.missingDates.join(', ') || 'unknown'}`);
    if (!limitedAllowed) {
      if (!monthDays.length) {
        console.log('No verified Statistics data. No Monthly Report will be posted.');
        if (!PREVIEW_MODE) throw new Error('MONTHLY_REPORT_SOURCE_UNAVAILABLE');
        return;
      }
      if (!PREVIEW_MODE) throw new Error('MONTHLY_REPORT_INCOMPLETE_UTC_COVERAGE');
    } else {
      console.log('MONTHLY_REPORT_LIMITED_MAP_COVERAGE: only verified independent sections; full acceptance remains open.');
    }
  }

  const reportState = loadReportState();
  if (!PREVIEW_MODE && reportState.publishedMonths.some((item) => item.key === period.key)) {
    console.log(`${period.label} Monthly Report was already published. No duplicate Monthly Report will be posted.`);
    return;
  }

  const statistics = limited && limitedAllowed
    ? buildLimitedStatistics(coverage, reportingPeriod, readOfficialState().membershipObservations)
    : buildStatistics(monthDays);
  const activity = statistics.publicationQuality === 'limited'
    ? {totalActivity: null, mostUsedServer: null} : buildActivityAnalytics(monthDays);
  const movement = getDriverMovement(loadDriverHistory(), period);
  const discordMilestones = getDiscordMilestones(period);
  const legacyEnd = discordMilestones ? new Date(discordMilestones.initializedAt||'2026-12-28T00:00:00Z') : period.end;
  const milestones = period.start>=legacyEnd?[]:getMilestones({...period,end:new Date(Math.min(period.end.getTime(),legacyEnd.getTime()))});
  const convoys = loadConvoyParticipation(period);
  const content = buildReport(period, statistics, activity, movement, milestones, convoys, discordMilestones);
  if (content.length > 2000) throw new Error(`Monthly Report is too long for Discord: ${content.length} characters.`);

  console.log(`Recorded days: ${statistics.recordedDays}`);
  console.log(`Members: ${statistics.startMembers ?? 'unavailable'} -> ${statistics.endMembers ?? 'unavailable'}`);
  console.log(`Growth: ${statistics.growth === null ? 'unavailable' : formatSigned(statistics.growth)}`);
  console.log(`Peak Online: ${statistics.peakOnline ?? 'unavailable'}`);
  console.log(`Driver Movement complete: ${movement.complete && statistics.publicationQuality !== 'limited'}`);
  console.log(`Milestones: ${milestones.length ? milestones.join(', ') : 'none'}`);

  let discordState = null;
  if (!PREVIEW_MODE) {
    discordState = await findExistingDiscordReport(period);
    if (discordState.existing) {
      const verifiedExisting = await verifySentMonthlyReport(discordState.existing, discordState, period, content);
      console.log(`Existing Discord Monthly Report found (${verifiedExisting.id}). Reconstructing missing publication state without reposting.`);
      reportState.publishedMonths.push(makeStateEntry(
        period,
        statistics,
        activity,
        movement,
        milestones,
        verifiedExisting,
        { recoveredFromDiscord: true, ...(discordMilestones?{discordMilestones}:{}), convoysParticipated: convoys.count, convoysWithConfirmedSlot: convoys.confirmedSlotCount, convoyParticipationSource: convoys.source }
      ));
      saveReportState(reportState);
      console.log('Monthly Report state recovered successfully.');
      return;
    }
  }

  const sent = await sendReport(content);
  if (PREVIEW_MODE) {
    console.log('Monthly Report PREVIEW sent successfully. No publication state was changed.');
    return;
  }

  // A webhook response alone is not delivery proof. Read the stored message
  // using the independently configured bot before writing publication state.
  const verified = await verifySentMonthlyReport(sent, discordState, period, content);
  reportState.publishedMonths.push(makeStateEntry(period, statistics, activity, movement, milestones, verified,
    { ...(discordMilestones?{discordMilestones}:{}), convoysParticipated: convoys.count, convoysWithConfirmedSlot: convoys.confirmedSlotCount, convoyParticipationSource: convoys.source }));
  saveReportState(reportState);
  console.log(`${period.label} Monthly Report published successfully.`);
}

createMonthlyReport().then(() => {
  console.log('Kings Monthly Report process completed successfully.');
}).catch((error) => {
  console.error('Kings Monthly Report failed:', error.message);
  process.exit(1);
});

