require('./kings-branding').installDiscordBranding();

const fs = require('fs');
const path = require('path');
const { syncTextMessage } = require('./leadership-message-sync');
const { encryptEventState, decryptEventState } = require('./event-leadership-state');
const {appendPrivateLeadershipReview} = require('./event-history-leadership-bridge');
const {buildEventObservation,buildEventRepairQueue} = require('./event-leadership-observation');
const {readInvitationTracker,trustedInvitationRepairQueue} = require('./event-invitation-tracker-source');
const {mergeHistory,cleanupPreview} = require('./event-durable-history');
const {nextMonthClosures,nextInvitationMonths}=require('./event-month-close-observations');
const {nextInvitationHistory}=require('./event-invitation-history');

const DISCORD_BOT_TOKEN = process.env.DISCORD_BOT_TOKEN || null;
const DISCORD_GUILD_ID = process.env.DISCORD_GUILD_ID || '1114967437788577792';
const CHANNEL_ID = process.env.DISCORD_EVENT_LEADERSHIP_CHANNEL_ID || null;
const CHANNEL_NAME = process.env.DISCORD_EVENT_LEADERSHIP_CHANNEL_NAME || 'event-leadership';
const REPORT_MODE = String(process.env.EVENT_LEADERSHIP_REPORT_MODE || 'daily').trim().toLowerCase();
const PREVIEW = /^(?:1|true|yes|on)$/i.test(process.env.EVENT_LEADERSHIP_REPORT_PREVIEW || '');

const REPORT_PATH = 'output/convoy-check-results.json';
const OVERVIEW_PATH = 'output/convoy-overview.json';
const STATE_PATH = path.join(__dirname, 'data', 'event-leadership-report-state.json');
const DISCORD_API = 'https://discord.com/api/v10';
const DAY_MS = 86400000;

if (!DISCORD_BOT_TOKEN) {
  console.error('DISCORD_BOT_TOKEN is missing.');
  process.exit(1);
}

function nowISO() {
  return new Date().toISOString();
}

function readJson(file, fallback = null) {
  if (!fs.existsSync(file)) return fallback;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { throw new Error('Event Leadership input/state JSON is invalid (details withheld).'); }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

function isTestThread(item) {
  if (typeof item?.testThread === 'boolean') return item.testThread;
  return /^\s*\[?test\]?(?:\s|[-_:])/i.test(item?.name || '');
}

function realThreads(report) {
  return (report?.threads || []).filter((item) =>
    !item.ignored && !item.error && !isTestThread(item)
  );
}

function snapshotOf(report) {
  return realThreads(report)
    .map((item) => ({
      threadId: String(item.threadId || ''),
      name: String(item.name || 'Unknown Event'),
      eventId: item.eventId ? String(item.eventId) : null,
      status: item.status || 'Unknown',
      eventDate: item.validation?.parsed?.eventDate || null,
      meetupTime: item.validation?.parsed?.meetupTime || null,
      responsibleStaff: item.validation?.parsed?.responsibleStaff || null,
      kingsSlot: item.validation?.parsed?.kingsSlot || null,
      missing: [...(item.validation?.missing || [])].sort(),
      duplicateEventId: Boolean(item.duplicateEventId),
      archived: Boolean(item.archived),
      eventUnix: Number(item.eventUnix || 0) || null
    }))
    .filter((item) => item.threadId)
    .sort((a, b) => a.threadId.localeCompare(b.threadId));
}

function sameArray(a, b) {
  const aa = Array.isArray(a) ? a : [];
  const bb = Array.isArray(b) ? b : [];
  return aa.length === bb.length && aa.every((value, index) => value === bb[index]);
}

function diffSnapshots(previous, current, at = nowISO()) {
  const oldMap = new Map((previous || []).map((item) => [String(item.threadId), item]));
  const newMap = new Map((current || []).map((item) => [String(item.threadId), item]));
  const changes = [];

  for (const item of current || []) {
    const old = oldMap.get(String(item.threadId));
    if (!old) {
      changes.push({ type: 'event_added', at, threadId: item.threadId, name: item.name, current: item });
      continue;
    }

    const fields = [];
    if (old.status !== item.status) fields.push('status');
    if (old.eventDate !== item.eventDate) fields.push('eventDate');
    if (old.meetupTime !== item.meetupTime) fields.push('meetupTime');
    if (old.responsibleStaff !== item.responsibleStaff) fields.push('responsibleStaff');
    if (old.kingsSlot !== item.kingsSlot) fields.push('kingsSlot');
    if (old.eventId !== item.eventId) fields.push('eventId');
    if (old.duplicateEventId !== item.duplicateEventId) fields.push('duplicateEventId');
    if (!sameArray(old.missing, item.missing)) fields.push('missingInformation');

    if (fields.length) {
      changes.push({
        type: 'event_changed',
        at,
        threadId: item.threadId,
        name: item.name,
        fields,
        previous: old,
        current: item
      });
    }
  }

  for (const old of previous || []) {
    if (!newMap.has(String(old.threadId))) {
      changes.push({ type: 'event_removed', at, threadId: old.threadId, name: old.name, previous: old });
    }
  }

  return changes;
}

function defaultState() {
  return {
    version: 1,
    createdAt: nowISO(),
    updatedAt: nowISO(),
    lastSnapshot: null,
    changeLog: [],
    publishedDailyKeys: [],
    publishedWeeklyKeys: [],
    publishedMonthlyKeys: [],
    weeklyReports: [],
    monthlyReports: []
  };
}

function eventStateSecret() {
  const secret = process.env.EVENT_LEADERSHIP_STATE_KEY || process.env.DRIVER_STATE_KEY;
  if (!secret || Buffer.byteLength(String(secret), 'utf8') < 32) {
    throw new Error('Event Leadership private state key is missing or too short.');
  }
  return String(secret);
}

function loadState() {
  const secret = eventStateSecret();
  const stored = readJson(STATE_PATH, null);
  if (!stored) return defaultState();
  const state = decryptEventState(stored, secret);
  const base = defaultState();
  return {
    ...base,
    ...state,
    changeLog: Array.isArray(state.changeLog) ? state.changeLog : [],
    publishedDailyKeys: Array.isArray(state.publishedDailyKeys) ? state.publishedDailyKeys : [],
    publishedWeeklyKeys: Array.isArray(state.publishedWeeklyKeys) ? state.publishedWeeklyKeys : [],
    publishedMonthlyKeys: Array.isArray(state.publishedMonthlyKeys) ? state.publishedMonthlyKeys : [],
    weeklyReports: Array.isArray(state.weeklyReports) ? state.weeklyReports : [],
    monthlyReports: Array.isArray(state.monthlyReports) ? state.monthlyReports : []
  };
}

function saveState(state) {
  const cutoff = Date.now() - 400 * DAY_MS;
  state.updatedAt = nowISO();
  state.changeLog = (state.changeLog || []).filter((item) => {
    const time = new Date(item.at || 0).getTime();
    return Number.isFinite(time) && time >= cutoff;
  });
  state.publishedDailyKeys = state.publishedDailyKeys.slice(-60);
  state.publishedWeeklyKeys = state.publishedWeeklyKeys.slice(-104);
  state.publishedMonthlyKeys = state.publishedMonthlyKeys.slice(-36);
  state.weeklyReports = state.weeklyReports.slice(-104);
  state.monthlyReports = state.monthlyReports.slice(-24);
  writeJson(STATE_PATH, encryptEventState(state, eventStateSecret()));
}

function escapeMarkdown(value = '') {
  return String(value).replace(/([\\`*_{}\[\]()#+\-.!|>])/g, '\\$1');
}

function truncate(value, max = 48) {
  const text = String(value || 'Unknown Event');
  return text.length <= max ? text : text.slice(0, max - 1) + '…';
}

function changeLine(change) {
  const name = `**${escapeMarkdown(truncate(change.name))}**`;
  if (change.type === 'event_added') {
    return `➕ ${name} — added · ${change.current?.status || 'Unknown'}`;
  }
  if (change.type === 'event_removed') {
    return `➖ ${name} — removed from tracked Event Center snapshot`;
  }
  const fields = (change.fields || []).join(', ');
  return `🔄 ${name} — changed: ${fields || 'event data'}`;
}

function compactChanges(changes, limit = 8) {
  if (!changes.length) return ['• None'];
  const lines = changes.slice(0, limit).map((change) => `• ${changeLine(change)}`);
  if (changes.length > limit) lines.push(`• +${changes.length - limit} more`);
  return lines;
}

function operationalSnapshot(report, overview) {
  const real = realThreads(report);
  const count = (status) => real.filter((item) => item.status === status).length;
  const now = Math.floor(Date.now() / 1000);
  const overdue = real.filter((item) =>
    item.status === 'Scheduled' &&
    Number(item.eventUnix || 0) > 0 &&
    Number(item.eventUnix) < now - 3 * 60 * 60
  ).length;

  return {
    realConvoys: real.length,
    scheduled: count('Scheduled'),
    ready: count('Ready for Approval'),
    needsInfo: count('Needs Information'),
    submitted: count('Submitted'),
    duplicateEventIds: Number(report?.summary?.duplicateEventIds || 0),
    overdueFinalStatus: overdue,
    upcoming: Array.isArray(overview?.upcomingConvoys) ? overview.upcomingConvoys : []
  };
}

function buildDailyMessage(changes, snapshot, end = new Date()) {
  const added = changes.filter((item) => item.type === 'event_added').length;
  const updated = changes.filter((item) => item.type === 'event_changed').length;
  const removed = changes.filter((item) => item.type === 'event_removed').length;
  const unix = Math.floor(end.getTime() / 1000);

  return [
    '🟢 **Kings Event Leadership — Daily Changes**',
    `**Window:** since previous Event snapshot · updated <t:${unix}:f>`,
    '',
    `➕ Added: **${added}** · 🔄 Updated: **${updated}** · ➖ Removed: **${removed}**`,
    '',
    '### Event Changes',
    ...compactChanges(changes),
    '',
    '### 📊 Current Event Snapshot',
    `Real Convoys: **${snapshot.realConvoys}** · Scheduled: **${snapshot.scheduled}** · Ready: **${snapshot.ready}** · Needs Info: **${snapshot.needsInfo}**`,
    `Duplicate IDs: **${snapshot.duplicateEventIds}** · Awaiting Final Status: **${snapshot.overdueFinalStatus}** · Upcoming Scheduled: **${snapshot.upcoming.length}**`,
    '',
    '🛡️ **Operational information only:** Event Leadership remains responsible for approvals and final decisions.'
  ].join('\n');
}

function previousCompletedWeek(now = new Date()) {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const daysSinceMonday = (today.getUTCDay() + 6) % 7;
  const end = new Date(today.getTime() - daysSinceMonday * DAY_MS);
  const start = new Date(end.getTime() - 7 * DAY_MS);
  return {
    start,
    end,
    key: start.toISOString().slice(0, 10),
    label: `${start.toISOString().slice(0, 10)} – ${new Date(end.getTime() - 1).toISOString().slice(0, 10)}`
  };
}

function previousCompletedMonth(now = new Date()) {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 1, 1));
  return {
    start,
    end,
    key: start.toISOString().slice(0, 7),
    label: new Intl.DateTimeFormat('en-GB', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC'
    }).format(start)
  };
}

function changesInPeriod(state, period) {
  return (state.changeLog || []).filter((item) => {
    const time = new Date(item.at || 0).getTime();
    return Number.isFinite(time) && time >= period.start.getTime() && time < period.end.getTime();
  });
}

function nextWithin(snapshot, days = 14, now = Date.now()) {
  const limit = now + days * DAY_MS;
  return (snapshot.upcoming || [])
    .filter((item) => {
      const time = Number(item.eventUnix || 0) * 1000;
      return Number.isFinite(time) && time >= now && time <= limit;
    })
    .slice(0, 6);
}

function buildWeeklyMessage(period, changes, snapshot, previous = null) {
  const upcoming = nextWithin(snapshot, 14);
  const comparison = previous
    ? [
        '',
        '### 📈 Compared with Previous Week',
        `Tracked Convoys: **${snapshot.realConvoys - Number(previous.realConvoys || 0) >= 0 ? '+' : ''}${snapshot.realConvoys - Number(previous.realConvoys || 0)}** · Needs Info: **${snapshot.needsInfo - Number(previous.needsInfo || 0) >= 0 ? '+' : ''}${snapshot.needsInfo - Number(previous.needsInfo || 0)}**`
      ]
    : [];

  return [
    '🟣 **Kings Event Leadership — Weekly Review**',
    `**Period:** ${period.label}`,
    '',
    '### 📊 Current Operations',
    `Real Convoys: **${snapshot.realConvoys}** · Scheduled: **${snapshot.scheduled}** · Ready: **${snapshot.ready}** · Needs Info: **${snapshot.needsInfo}**`,
    `Awaiting Final Status: **${snapshot.overdueFinalStatus}** · Duplicate Event IDs: **${snapshot.duplicateEventIds}**`,
    '',
    '### 🔄 Changes Recorded This Week',
    ...compactChanges(changes),
    '',
    '### 🗓️ Next 14 Days',
    ...(upcoming.length
      ? upcoming.map((event) => {
          const unix = Number(event.eventUnix || 0);
          return `• <t:${unix}:d> · **${escapeMarkdown(truncate(event.name))}** · ${event.kingsSlot || 'No slot'}`;
        })
      : ['• No confirmed scheduled convoy in the next 14 days.']),
    ...comparison,
    '',
    '🛡️ **Operational information only:** No Event approval or personnel action is performed automatically.'
  ].join('\n');
}

function monthStats(overview, key) {
  const value = overview?.months?.[key] || {};
  return {
    counted: Number(value.countedConvoys || 0),
    scheduled: Number(value.scheduled || 0),
    completed: Number(value.completed || 0),
    cancelled: Number(value.cancelled || 0),
    needsInfo: Number(value.needsInformation || 0),
    ready: Number(value.readyForApproval || 0)
  };
}

function signed(value) {
  return value > 0 ? `+${value}` : String(value);
}

function buildMonthlyMessage(period, stats, changes, snapshot, previous = null) {
  const comparison = previous
    ? [
        '',
        '### 📈 Compared with Previous Report',
        `Tracked/Counted: **${signed(stats.counted - Number(previous.counted || 0))}** · Completed: **${signed(stats.completed - Number(previous.completed || 0))}** · Cancelled: **${signed(stats.cancelled - Number(previous.cancelled || 0))}**`
      ]
    : [];

  return [
    '👑 **Kings Event Leadership — Monthly Report**',
    `**Month:** ${period.label}`,
    '',
    '### 🚚 Event Operations',
    `Counted Convoys: **${stats.counted}** · Completed: **${stats.completed}** · Cancelled: **${stats.cancelled}**`,
    `Scheduled: **${stats.scheduled}** · Ready for Approval: **${stats.ready}** · Needs Information: **${stats.needsInfo}**`,
    '',
    '### 🔄 Recorded Event Changes',
    `Changes recorded by Leadership reporting: **${changes.length}**`,
    ...compactChanges(changes, 6),
    '',
    '### 📊 Current Pipeline',
    `Real Convoys: **${snapshot.realConvoys}** · Upcoming Scheduled: **${snapshot.upcoming.length}** · Awaiting Final Status: **${snapshot.overdueFinalStatus}**`,
    ...comparison,
    '',
    'ℹ️ This is the **internal Event Operations report**. Verified Kings convoy attendance statistics remain a separate Convoy History dataset.',
    '🛡️ No approvals or Event decisions are made automatically.'
  ].join('\n');
}

async function discord(pathname, options = {}) {
  const method = String(options.method || 'GET').toUpperCase();
  if (method !== 'GET') {
    const allowed = /^\/channels\/\d+\/messages$/.test(pathname) && method === 'POST';
    if (!allowed) throw new Error(`Safety guard blocked Discord write: ${method} ${pathname}`);
  }

  const headers = {
    Authorization: `Bot ${DISCORD_BOT_TOKEN}`,
    'User-Agent': 'Kings Logistics Event Leadership Reports/1.0'
  };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetch(`${DISCORD_API}${pathname}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(15000)
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Event Leadership Discord HTTP ${response.status}`);
  if (!text) return null;
  try { return JSON.parse(text); } catch { return text; }
}

function normalizeChannelName(value = '') {
  return String(value).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-');
}

async function resolveChannel() {
  if (CHANNEL_ID) {
    const channel = await discord(`/channels/${CHANNEL_ID}`);
    if (channel.guild_id && String(channel.guild_id) !== String(DISCORD_GUILD_ID)) {
      throw new Error('Configured Event Leadership channel is not in the configured guild.');
    }
    return channel;
  }

  const channels = await discord(`/guilds/${DISCORD_GUILD_ID}/channels`);
  const text = (channels || []).filter((channel) => [0, 5].includes(Number(channel.type)));
  const wanted = normalizeChannelName(CHANNEL_NAME);
  const exact = text.find((channel) => normalizeChannelName(channel.name) === wanted);
  if (exact) return exact;
  const fuzzy = text.filter((channel) => {
    const name = normalizeChannelName(channel.name);
    return name.includes('event') && name.includes('leadership');
  });
  if (fuzzy.length === 1) return fuzzy[0];
  throw new Error(`Could not uniquely find Event Leadership channel "${CHANNEL_NAME}".`);
}

async function post(channel, content) {
  if (content.length > 1950) throw new Error(`Event Leadership report exceeds safe Discord length: ${content.length}`);
  await discord(`/channels/${channel.id}/messages`, {
    method: 'POST',
    body: { content, flags: 4, allowed_mentions: { parse: [] } }
  });
}

// A suppressed legacy report is NOT a publication, but it may record a
// separately reconciled, encrypted, read-only source observation for the
// existing consolidated Event/Management dashboard. Do not touch publish keys.
function updateSourceObservation(state,report,overview) {
  try {
    const observation=buildEventObservation(report,overview);
    const queue=buildEventRepairQueue(report,observation);
    const history=mergeHistory(state.durableEventHistory,report,overview);
    const cleanup={observedAt:history.observedAt,...cleanupPreview(history,report)};
    const monthClosures=nextMonthClosures(state.eventMonthClosures,history);
    state.eventMonthClosures=monthClosures;
    state.eventSourceObservation=observation;
    state.eventRepairQueue=queue;
    state.durableEventHistory=history;
    state.eventCleanupPreview=cleanup;
    return true;
  } catch {
    console.warn('Kings Event Calendar/History source observation UNVERIFIED; previous observation not refreshed.');
    return false;
  }
}

async function runDaily(report, overview, state, invitationUpdated=false) {
  const key = new Date().toISOString().slice(0, 10);
  const current = snapshotOf(report);
  const snapshot = operationalSnapshot(report, overview);
  const changes = Array.isArray(state.lastSnapshot)
    ? diffSnapshots(state.lastSnapshot, current)
    : [];

  const channel = await resolveChannel();
  const content = appendPrivateLeadershipReview(
    buildDailyMessage(changes, snapshot),report,overview);

  if (PREVIEW) {
    console.log(`PREVIEW Event Daily Changes: ${changes.length} changes; private report content withheld from CI logs.`);
    return;
  }

  const result = await syncTextMessage({
    token: DISCORD_BOT_TOKEN,
    channelId: channel.id,
    marker: '🟢 **Kings Event Leadership — Daily Changes**',
    content,
    userAgent: 'Kings Logistics Event Leadership Reports/2.0'
  });
  if (result.action === 'suppressed') {
    const sourceUpdated=updateSourceObservation(state,report,overview);
    if (sourceUpdated || invitationUpdated) saveState(state);
    console.log('Legacy Leadership publication suppressed; only reconciled read-only source observations may be saved.');
    return;
  }
  updateSourceObservation(state,report,overview);

  state.lastSnapshot = current;
  state.changeLog.push(...changes);
  if (!state.publishedDailyKeys.includes(key)) state.publishedDailyKeys.push(key);
  saveState(state);

  console.log(`Event Daily dashboard ${result.action} in #${channel.name}; changes since last snapshot: ${changes.length}.`);
}

async function runWeekly(report, overview, state, invitationUpdated=false) {
  const period = previousCompletedWeek();
  const changes = changesInPeriod(state, period);
  const snapshot = operationalSnapshot(report, overview);
  const previous = state.weeklyReports.filter((item) => item.key !== period.key).at(-1) || null;
  const content = appendPrivateLeadershipReview(
    buildWeeklyMessage(period, changes, snapshot, previous),report,overview);
  const channel = await resolveChannel();

  if (PREVIEW) {
    console.log(`PREVIEW Event Weekly Review for ${period.key}; private report content withheld from CI logs.`);
    return;
  }

  const result = await syncTextMessage({
    token: DISCORD_BOT_TOKEN,
    channelId: channel.id,
    marker: '🟣 **Kings Event Leadership — Weekly Review**',
    content,
    userAgent: 'Kings Logistics Event Leadership Reports/2.0'
  });
  if (result.action === 'suppressed') {
    const sourceUpdated=updateSourceObservation(state,report,overview);
    if (sourceUpdated || invitationUpdated) saveState(state);
    console.log('Legacy Leadership publication suppressed; only reconciled read-only source observations may be saved.');
    return;
  }
  updateSourceObservation(state,report,overview);

  const record = {
    key: period.key,
    publishedAt: nowISO(),
    realConvoys: snapshot.realConvoys,
    scheduled: snapshot.scheduled,
    ready: snapshot.ready,
    needsInfo: snapshot.needsInfo,
    changes: changes.length
  };
  const index = state.weeklyReports.findIndex((item) => item.key === period.key);
  if (index >= 0) state.weeklyReports[index] = record;
  else state.weeklyReports.push(record);
  if (!state.publishedWeeklyKeys.includes(period.key)) state.publishedWeeklyKeys.push(period.key);
  saveState(state);

  console.log(`Event Weekly dashboard ${result.action} for ${period.key} in #${channel.name}.`);
}

async function runMonthly(report, overview, state, invitationUpdated=false) {
  const period = previousCompletedMonth();
  const stats = monthStats(overview, period.key);
  const changes = changesInPeriod(state, period);
  const snapshot = operationalSnapshot(report, overview);
  const previous = state.monthlyReports.filter((item) => item.key !== period.key).at(-1) || null;
  const content = appendPrivateLeadershipReview(
    buildMonthlyMessage(period, stats, changes, snapshot, previous),report,overview);
  const channel = await resolveChannel();

  if (PREVIEW) {
    console.log(`PREVIEW Event Monthly Report for ${period.key}; private report content withheld from CI logs.`);
    return;
  }

  const result = await syncTextMessage({
    token: DISCORD_BOT_TOKEN,
    channelId: channel.id,
    marker: '👑 **Kings Event Leadership — Monthly Report**',
    content,
    userAgent: 'Kings Logistics Event Leadership Reports/2.0'
  });
  if (result.action === 'suppressed') {
    const sourceUpdated=updateSourceObservation(state,report,overview);
    if (sourceUpdated || invitationUpdated) saveState(state);
    console.log('Legacy Leadership publication suppressed; only reconciled read-only source observations may be saved.');
    return;
  }
  updateSourceObservation(state,report,overview);

  const record = {
    key: period.key,
    publishedAt: nowISO(),
    ...stats,
    changes: changes.length,
    realConvoys: snapshot.realConvoys
  };
  const index = state.monthlyReports.findIndex((item) => item.key === period.key);
  if (index >= 0) state.monthlyReports[index] = record;
  else state.monthlyReports.push(record);
  if (!state.publishedMonthlyKeys.includes(period.key)) state.publishedMonthlyKeys.push(period.key);
  saveState(state);

  console.log(`Event Monthly dashboard ${result.action} for ${period.key} in #${channel.name}.`);
}
async function main() {
  const report = readJson(REPORT_PATH, null);
  const overview = readJson(OVERVIEW_PATH, null);
  if (!report || !overview) throw new Error('Fresh convoy report/overview is missing.');

  const state = loadState();
  // Code/policy pushes must refresh CURRENT original Event + Invitation source
  // together before the existing consolidated dashboard can be accepted.
  // This mode records only encrypted observations. No legacy report, Staff
  // command, Event approval, slot, invitation, or public Discord post.
  if (REPORT_MODE === 'source-refresh') {
    if (PREVIEW) throw Error('Kings Event source refresh requires real GET-only evidence');
    const event=buildEventObservation(report,overview);
    const queue=buildEventRepairQueue(report,event);
    const history=mergeHistory(state.durableEventHistory,report,overview);
    const cleanup={observedAt:history.observedAt,...cleanupPreview(history,report)};
    let invitationRepair=null,invitationInventory=null;
    const invitation=await readInvitationTracker({
      token:DISCORD_BOT_TOKEN,centerReport:report,
      tagIds:process.env.DISCORD_INVITATION_TAG_IDS||null,
      onPrivateReview:queue=>{invitationRepair=queue;},
      onPrivateInventory:inventory=>{invitationInventory=inventory;}
    });
    if(!trustedInvitationRepairQueue(invitationRepair,invitation))throw Error('Invitation repair source unverified');
    if(invitation?.sourceForumVerified!==true||
       invitation?.tagSchemaVerified!==true||
       invitation?.readOnly!==true||
       invitation?.bookingsCreated!==0||
       invitation?.staffApprovalsVerified!==false)
      throw Error('Kings Event source refresh not fully reconciled');
    const monthClosures=nextMonthClosures(state.eventMonthClosures,history);
    const invitationMonths=nextInvitationMonths(state.invitationMonthObservations,invitation);
    const invitationHistory=nextInvitationHistory(state.invitationHistory,state.invitationSourceObservation,invitationInventory,invitation);
    // Atomic in-memory assignment: never persist a half-refreshed state.
    state.eventMonthClosures=monthClosures;
    state.invitationMonthObservations=invitationMonths;
    state.invitationHistory=invitationHistory;
    state.eventSourceObservation=event;
    state.eventRepairQueue=queue;
    state.durableEventHistory=history;
    state.eventCleanupPreview=cleanup;
    state.invitationSourceObservation=invitation;
    state.invitationRepairQueue=invitationRepair;
    saveState(state);
    console.log('Kings Event protected source: BOTH_SOURCE_OBSERVATIONS_REFRESHED');
    console.log('Kings durable Event history: ENCRYPTED_SOURCE_INVENTORY_SAVED');
    console.log('Kings Invitation Tracker: ENCRYPTED_PROVENANCE_HISTORY_SAVED');
    return;
  }
  let invitationUpdated=false;
  // Existing private Forum #15. Strictly GET-only and aggregates-only.
  // A missing permission, incomplete archived scan or malformed source must
  // not falsely become zero invitations or affect Event/Calendar approvals.
  if (!PREVIEW) {
    try {
      // The independent Convoy Center snapshot must reconcile first.
      buildEventObservation(report,overview);
      let invitationRepair=null,invitationInventory=null;
      const invitation=await readInvitationTracker({
        token:DISCORD_BOT_TOKEN,centerReport:report,
        tagIds:process.env.DISCORD_INVITATION_TAG_IDS||null,
        onPrivateReview:queue=>{invitationRepair=queue;},
      onPrivateInventory:inventory=>{invitationInventory=inventory;}
      });
      if(!trustedInvitationRepairQueue(invitationRepair,invitation))throw Error('Invitation repair source unverified');
      const invitationMonths=nextInvitationMonths(state.invitationMonthObservations,invitation);
    const invitationHistory=nextInvitationHistory(state.invitationHistory,state.invitationSourceObservation,invitationInventory,invitation);
      state.invitationMonthObservations=invitationMonths;
    state.invitationHistory=invitationHistory;
      state.invitationSourceObservation=invitation;
      state.invitationRepairQueue=invitationRepair;
      invitationUpdated=true;
    } catch {
      console.warn('Kings Event Invitation Tracker: SOURCE_UNAVAILABLE; existing observations not refreshed.');
    }
  }

  if (REPORT_MODE === 'daily') return runDaily(report, overview, state,invitationUpdated);
  if (REPORT_MODE === 'weekly') return runWeekly(report, overview, state,invitationUpdated);
  if (REPORT_MODE === 'monthly') return runMonthly(report, overview, state,invitationUpdated);

  throw new Error(`Unsupported EVENT_LEADERSHIP_REPORT_MODE: ${REPORT_MODE}`);
}

if (require.main === module) {
  main().catch((error) => {
    const message = String(error?.message || '');
    const code = message.match(/^Event Leadership Discord HTTP (\\d{3})$/);
    console.error('Kings Event Leadership Reports failed:', code
      ? `Discord HTTP ${code[1]}`
      : 'private source, publishing or integrity failure (details withheld)');
    process.exit(1);
  });
}

module.exports = {
  snapshotOf,
  diffSnapshots,
  operationalSnapshot,
  previousCompletedWeek,
  previousCompletedMonth,
  monthStats,
  buildDailyMessage,
  buildWeeklyMessage,
  buildMonthlyMessage
};
