const fs = require('fs');
const {scanMonthlyHistory,checkMonthlyReceipt}=require('./monthly-discord-proof');
const {readStatisticsDocument} = require('./statistics-source-provenance');
const {loadPublicationState} = require('./report-publication-journal-guard');
const path = require('path');

const WEBHOOK_URL = process.env.MONTHLY_REPORT_DISCORD_WEBHOOK_URL || null;
const DISCORD_BOT_TOKEN = process.env.DISCORD_BOT_TOKEN || null;
const DISCORD_API = 'https://discord.com/api/v10';
const TIMEOUT_MS = 15000;
const DATA = path.join(__dirname, 'data');
const OUTPUT = path.join(__dirname, 'output', 'monthly-report-verification.json');
const LIMITED_REPORT_MARKER = 'LIMITED REPORT — incomplete map data';
// CEO-approved prospective policy. Do not retroactively relax older months.
function supportsLimitedReport(period) {
  return period.start >= new Date('2026-12-01T00:00:00Z');
}

function readJson(name, fallback = null) {
  const file = path.join(DATA, name);
  if (!fs.existsSync(file)) return fallback;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function monthName(date) {
  return new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date);
}

function monthKey(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function periodForVerification(now = new Date()) {
  const currentStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  if (now.getUTCDate() === 1) {
    const start = new Date(Date.UTC(currentStart.getUTCFullYear(), currentStart.getUTCMonth() - 1, 1));
    // Monthly publisher runs at 10:00 UTC and its dedicated verifier at
    // 11:00 UTC. Before then, a completed month can legitimately be pending.
    const deadline = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 11));
    const phase = now < deadline ? 'awaiting-publish' : 'post-publish';
    return { start, end: currentStart, key: monthKey(start), label: monthName(start), phase };
  }
  const nextStart = new Date(Date.UTC(currentStart.getUTCFullYear(), currentStart.getUTCMonth() + 1, 1));
  return { start: currentStart, end: nextStart, key: monthKey(currentStart), label: monthName(currentStart), phase: 'readiness' };
}

// Manual, GET-only recheck of the most recently completed UTC month.
// The scheduled/default verifier retains its existing readiness cadence.
function periodForPreviousMonth(now = new Date()) {
  const end = new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1));
  const start = new Date(Date.UTC(end.getUTCFullYear(),end.getUTCMonth()-1,1));
  return {start,end,key:monthKey(start),label:monthName(start),phase:'post-publish'};
}
function periodForVerificationTarget(target = 'current', now = new Date()) {
  if (target === 'current') return periodForVerification(now);
  if (target === 'previous') return periodForPreviousMonth(now);
  throw Error('Monthly verification target is invalid');
}

function statisticsPeriod(period) {
  const epoch = new Date('2026-12-19T00:00:00Z');
  return period.start < epoch && epoch < period.end ? { ...period, start: epoch } : period;
}

function expectedDates(period, now, fullMonth) {
  period = statisticsPeriod(period);
  const limit = fullMonth ? period.end.getTime() : Math.min(period.end.getTime(), Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  const dates = [];
  for (let t = period.start.getTime(); t < limit; t += 86400000) dates.push(new Date(t).toISOString().slice(0, 10));
  return dates;
}

function loadHistory(allowMissing = false) {
  const raw=readStatisticsDocument(path.join(DATA,'statistics.json'),{allowMissing});
  return Array.isArray(raw)?raw:(Array.isArray(raw.history)?raw.history:raw.days);
}

async function requestJson(url, headers = {}) {
  const response = await fetch(url, { method: 'GET', headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const text = await response.text();
  if (!response.ok) throw new Error(`Kings Monthly read-only source HTTP ${response.status} (endpoint and credentials withheld)`);
  return text ? JSON.parse(text) : null;
}

async function getWebhookTarget() {
  const base = new URL(WEBHOOK_URL);
  base.searchParams.delete('wait');
  const metadata = await requestJson(base, { 'User-Agent': 'Kings Logistics Monthly Report Verifier/1.0' });
  const configured = new URL(WEBHOOK_URL);
  const channelId = configured.searchParams.get('thread_id') || metadata?.channel_id;
  if (!metadata?.id || !channelId) throw new Error('Webhook metadata does not expose a usable webhook/channel ID.');
  return { webhookId: String(metadata.id), channelId: String(channelId) };
}

async function discordGet(route) {
  return requestJson(DISCORD_API+route,{
    Authorization:`Bot ${DISCORD_BOT_TOKEN}`,
    'User-Agent':'Kings Logistics Monthly Report Verifier/1.0'
  });
}

async function main() {
  if (!WEBHOOK_URL) throw new Error('MONTHLY_REPORT_DISCORD_WEBHOOK_URL is missing.');
  if (!DISCORD_BOT_TOKEN) throw new Error('DISCORD_BOT_TOKEN is missing.');

  const now = new Date();
  const period = periodForVerificationTarget(process.env.KINGS_MONTHLY_VERIFICATION_TARGET || 'current',now);
  const fullMonthExpected = period.phase !== 'readiness';
  const history = loadHistory(supportsLimitedReport(period));
  const observed = new Set(history.map((day) => String(day.date)));
  const expected = expectedDates(period, now, fullMonthExpected);
  const missingDates = expected.filter((date) => !observed.has(date));
  const today = now.toISOString().slice(0,10);
  const completedDates = expected.filter(date=>date < today);
  const missingCompletedDates = missingDates.filter(date=>date < today);

  const driverHistory = readJson('driver-history.json', null);
  const driverInitialized = driverHistory?.initializedAt ? new Date(driverHistory.initializedAt) : null;
  const driverHistoryComplete = Boolean(driverInitialized && !Number.isNaN(driverInitialized.getTime()) && driverInitialized <= period.start);

  const state = loadPublicationState(path.join(DATA,'monthly-report-state.json'),'publishedMonths',()=>({publishedMonths:[]}));
  const stateEntry = (state?.publishedMonths || []).find((item) => item.key === period.key) || null;

  const target = await getWebhookTarget();
  const matchingMessages = await scanMonthlyHistory(discordGet,target.channelId,target.webhookId,period);
  const issues = [];
  if (missingDates.length) issues.push(`Statistics dates missing: ${missingDates.join(', ')}`);
  let receiptIssue=null;
  if(period.phase==='post-publish'&&stateEntry&&matchingMessages.length===1&&Object.hasOwn(stateEntry,'publicationReceipt')){
    receiptIssue=checkMonthlyReceipt(matchingMessages[0],stateEntry,target.webhookId);
    if(!receiptIssue&&/^\d{17,22}$/.test(String(stateEntry.discordMessageId||''))&&stateEntry.discordChannelId===target.channelId){
      const stored=await discordGet('/channels/'+target.channelId+'/messages/'+stateEntry.discordMessageId);
      receiptIssue=checkMonthlyReceipt(stored,stateEntry,target.webhookId);
    }
    if(receiptIssue)issues.push(receiptIssue);
  }
  const limitedState = stateEntry?.publicationQuality === 'limited';
  const limitedMessage = String(matchingMessages[0]?.content || '').includes(LIMITED_REPORT_MARKER);
  const publicationIdentityVerified = period.phase === 'post-publish' && Boolean(stateEntry) &&
    matchingMessages.length === 1 &&
    /^\d{17,22}$/.test(String(stateEntry.discordMessageId || '')) &&
    String(stateEntry.discordChannelId || '') === target.channelId &&
    String(matchingMessages[0]?.id || '') === String(stateEntry.discordMessageId) &&
    String(matchingMessages[0]?.channel_id || '') === target.channelId &&
    !receiptIssue && Date.parse(matchingMessages[0].timestamp)>=period.end.getTime();
  if (period.phase === 'post-publish') {
    if(matchingMessages.some(m=>Date.parse(m.timestamp)<period.end.getTime()))issues.push('Official Monthly Report predates month close.');
    if (limitedState || limitedMessage) {
      if (!supportsLimitedReport(period) || !limitedState || !limitedMessage ||
          !['peakOnline','peakETS2','peakATS','mostUsedServer'].every(key=>stateEntry?.[key]===null)) {
        issues.push('Limited Monthly Report evidence or labeling mismatch.');
      }
      // A correctly delivered limited report is not a full statistics pass,
      // even if original data is subsequently recovered.
      issues.push('Limited Monthly Report: full statistics acceptance remains open.');
    }
    if (!stateEntry) issues.push(`Monthly Report state missing ${period.key}.`);
    if (stateEntry && (!/^\d{17,22}$/.test(String(stateEntry.discordMessageId || '')) || String(stateEntry.discordChannelId || '') !== target.channelId)) {
      issues.push('Monthly Report state message/channel identity is missing or mismatched.');
    }
    if (matchingMessages.some(m=>!/^\d{17,22}$/.test(String(m.id || '')) || String(m.channel_id || '') !== target.channelId)) {
      issues.push('Monthly Report Discord message/channel identity is unverified.');
    }
    if (matchingMessages.length !== 1) issues.push(`Expected exactly one Discord Monthly Report for ${period.key}, found ${matchingMessages.length}.`);
    if (stateEntry?.discordMessageId && matchingMessages[0]?.id && String(stateEntry.discordMessageId) !== String(matchingMessages[0].id)) {
      issues.push('Monthly Report state Discord message ID does not match live Discord history.');
    }
  } else if (period.phase === 'awaiting-publish') {
    // Publishing is still inside its allowed window, so absence is not a
    // failure. Still detect duplicates or obvious mismatched state immediately.
    if (matchingMessages.length > 1) {
      issues.push(`Duplicate official Monthly Reports before publication deadline: ${matchingMessages.length}.`);
    }
    if (stateEntry?.discordMessageId && matchingMessages.length === 1 &&
        String(stateEntry.discordMessageId) !== String(matchingMessages[0].id)) {
      issues.push('Monthly Report state Discord message ID does not match live Discord history.');
    }
  } else {
    if (stateEntry) issues.push(`Monthly Report state already contains future/current month ${period.key}.`);
    if (matchingMessages.length) issues.push(`Official Monthly Report already exists before month close for ${period.key}.`);
  }

  const report = {
    version: 1,
    checkedAt: now.toISOString(),
    mode: 'read-only',
    phase: period.phase,
    targetMonth: { key: period.key, label: period.label, start: period.start.toISOString(), end: period.end.toISOString() },
    statistics: {
      reportingStart: statisticsPeriod(period).start.toISOString(),
      historicalPartialMonth: statisticsPeriod(period).start > period.start,
      expectedDatesChecked: expected.length,
      completedDatesChecked: completedDates.length,
      missingCompletedDates,
      currentDayPending: period.phase === 'readiness' && missingDates.includes(today),
      missingDates,
      coverageHealthy: missingDates.length === 0,
      monthClosed: now >= period.end
    },
    driverHistory: {
      initializedAt: driverInitialized && !Number.isNaN(driverInitialized.getTime()) ? driverInitialized.toISOString() : null,
      completeForTargetMonth: driverHistoryComplete,
      note: driverHistoryComplete ? 'Monthly Driver Movement can be reported.' : 'Driver Movement must be omitted because full-month history is unavailable.'
    },
    discord: {
      webhookId: target.webhookId,
      channelId: target.channelId,
      officialReportMatches: matchingMessages.length,
      messageId: matchingMessages[0]?.id || null,
      publicationIdentityVerified,
      exactContentReceiptVerified: Boolean(publicationIdentityVerified&&stateEntry&&Object.hasOwn(stateEntry,'publicationReceipt'))
    },
    state: {
      published: Boolean(stateEntry),
      publicationQuality: limitedState ? 'limited' : stateEntry ? 'standard' : null,
      entry: stateEntry
    },
    readyForScheduledPublish: period.phase === 'awaiting-publish' && issues.length === 0 && !stateEntry && matchingMessages.length === 0,
    healthy: issues.length === 0,
    issues
  };

  fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
  fs.writeFileSync(OUTPUT, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  console.log(`Monthly Report Verification — ${period.label} (${period.phase})`);
  console.log(`Statistics coverage: ${expected.length - missingDates.length}/${expected.length}`);
  console.log(`Completed UTC day coverage: ${completedDates.length - missingCompletedDates.length}/${completedDates.length}; current day pending: ${report.statistics.currentDayPending}`);
  console.log(`Driver History complete: ${driverHistoryComplete}`);
  console.log(`Discord official matches: ${matchingMessages.length}`);
  console.log(`State published: ${Boolean(stateEntry)}`);
  console.log(`Publication quality: ${report.state.publicationQuality ?? 'not published'}; publication identity verified: ${publicationIdentityVerified}`);
  console.log(`Ready for scheduled publish: ${report.readyForScheduledPublish}`);
  console.log(`Issues: ${issues.length}`);
  for (const issue of issues) console.error(`- ${issue}`);
  if (issues.length) process.exitCode = 1;
}

if (require.main === module) {
  main().catch((error) => {
    console.error('Monthly Report Verification failed:', error.message);
    process.exit(1);
  });
}

module.exports = { periodForVerification, periodForPreviousMonth, periodForVerificationTarget, expectedDates, statisticsPeriod, supportsLimitedReport, LIMITED_REPORT_MARKER };
