require('./kings-branding').installDiscordBranding();

const fs = require('fs');
const {activeDiscordStaffSummary,renderStaffPeriod}=require('./kings-staff-statistics-source');
const {loadPublicationKeyState} = require('./report-publication-journal-guard');
const {readProtectedEventMonthlyReport} = require('./management-monthly-event-source');
const path = require('path');
const { syncEmbedMessage } = require('./leadership-message-sync');

const DISCORD_BOT_TOKEN = process.env.DISCORD_BOT_TOKEN || null;
const DISCORD_GUILD_ID = process.env.DISCORD_GUILD_ID || '1114967437788577792';
const CHANNEL_ID = process.env.MANAGEMENT_OVERVIEW_CHANNEL_ID || null;
const CHANNEL_NAME = process.env.MANAGEMENT_OVERVIEW_CHANNEL_NAME || 'management-overview';
const PREVIEW = /^(?:1|true|yes|on)$/i.test(process.env.MANAGEMENT_MONTHLY_PREVIEW || '');

const DRIVER_REPORTS = path.join(__dirname, 'data', 'driver-leadership-report-state.json');
const HR_REPORTS = path.join(__dirname, 'data', 'hr-leadership-report-state.json');
const STAFF_SUMMARY = path.join(__dirname, 'data', 'staff-discord-updates-summary.json');
const EVENT_REPORTS = path.join(__dirname, 'data', 'event-leadership-report-state.json');
const STATE_FILE = path.join(__dirname, 'data', 'management-monthly-overview-state.json');

const DISCORD_API = 'https://discord.com/api/v10';
const KINGS_BLUE = 0x182dff;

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
  catch (error) { throw new Error(`Invalid JSON in ${path.basename(file)}: ${error.message}`); }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8');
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

function monthlyReport(file, key) {
  const state = readJson(file, null);
  const reports = Array.isArray(state?.monthlyReports) ? state.monthlyReports : [];
  return reports.find((item) => item.key === key) || null;
}

function loadState() {
  const state=loadPublicationKeyState(STATE_FILE,
    ['publishedMonths'],['monthlyReports'],()=>({
      version:1,createdAt:nowISO(),updatedAt:nowISO(),
      publishedMonths:[],monthlyReports:[],messageId:null
    }));
  state.messageId=state.messageId||null;
  return state;
}
function saveState(state) {
  state.updatedAt = nowISO();
  state.publishedMonths = state.publishedMonths.slice(-36);
  state.monthlyReports = state.monthlyReports.slice(-24);
  writeJson(STATE_FILE, state);
}

function number(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function signed(value) {
  return value > 0 ? `+${value}` : String(value);
}

function pct(value) {
  return Number.isFinite(Number(value)) ? `${Number(value).toFixed(1)}%` : 'n/a';
}

function days(value) {
  return Number.isFinite(Number(value)) ? `${Math.round(Number(value))}d` : 'n/a';
}

function buildEmbed(period, reports, previous = null) {
  const { driver, hr, staff, event } = reports;
  const discordStaff=staff?.source==='discord-staff-role-observations';
  const coverageOk = [driver, hr, staff]
    .every((item) => item.completeCoverage === true);

  const attention = number(driver.openReviews) + number(hr.openProbation) +
    number(hr.extendedProbation) + number(hr.hrReviews) + number(event.needsInfo) + number(event.ready);

  const comparison = previous
    ? `Drivers **${signed(number(driver.endDrivers) - number(previous.drivers))}** • ${discordStaff?'Staff comparison unavailable (separate source)':('Staff **'+signed(number(staff.endStaff) - number(previous.staff))+'**')} • Open Reviews **${signed(number(driver.openReviews) - number(previous.openReviews))}** • Event Issues **${signed(number(event.needsInfo) + number(event.ready) - number(previous.eventIssues))}**`
    : 'First consolidated monthly report — comparison starts next month.';

  return {
    title: '👑 Kings Management — Monthly Report',
    description:
      `**Month:** ${period.label}\n` +
      `${coverageOk ? '✅ Driver/HR/Staff report coverage explicitly marked complete.' : '⚠️ Driver/HR/Staff reporting coverage incomplete or unverified.'}\n` +
      '⚠️ Original 24-month Event history, approvals and attendance remain unverified.\n' +
      `Management attention indicators at report time: **${attention}**`,
    color: KINGS_BLUE,
    fields: [
      {
        name: '🚛 Drivers',
        value:
          `Start **${number(driver.startDrivers)}** • End **${number(driver.endDrivers)}** • Net **${signed(number(driver.netGrowth))}**\n` +
          `Joined **${number(driver.joined)}** • Left **${number(driver.left)}** • Retention **${pct(driver.retention)}**\n` +
          `Open Reviews **${number(driver.openReviews)}** • Active LOA **${number(driver.activeLoa)}** • Avg Membership **${days(driver.averageTenureDays)}**`,
        inline: false
      },
      {
        name: '👥 HR',
        value:
          `Probation Opened **${number(hr.probationOpened)}** • Completed **${number(hr.probationCompleted)}**\n` +
          `Current Open **${number(hr.openProbation)}** • Extended **${number(hr.extendedProbation)}** • 30d HR Reviews **${number(hr.hrReviews)}**\n` +
          `Active LOA **${number(hr.activeLoa)}** • Retention **${pct(hr.retention)}**`,
        inline: false
      },
      {
        name: discordStaff?'🛡️ Discord Staff — Role Observations':'🛡️ Staff',
        value: discordStaff?renderStaffPeriod(staff.period):
          `Start **${number(staff.startStaff)}** • End **${number(staff.endStaff)}** • Net **${signed(number(staff.netGrowth))}**\n` +
          `Joined **${number(staff.joined)}** • Left **${number(staff.left)}** • Role Changes **${number(staff.roleChanges)}**`,
        inline: false
      },
      {
        name: '📅 Events / Convoys — Internal Operations',
        value:
          `Counted **${number(event.counted)}** • Completed **${number(event.completed)}** • Cancelled **${number(event.cancelled)}**\n` +
          `Scheduled **${number(event.scheduled)}** • Ready **${number(event.ready)}** • Needs Info **${number(event.needsInfo)}**\n` +
          `Recorded Event changes **${number(event.changes)}**`,
        inline: false
      },
      {
        name: '📈 Compared with Previous Month',
        value: comparison,
        inline: false
      },
      {
        name: '🔒 Scope & Safety',
        value:
          'This is the consolidated Management summary. Event counters reflect recorded operations only, not verified attendance or approved bookings. Detailed cases remain in Driver, HR, Staff and Event Leadership. ' +
          'Kings Systems never performs personnel, disciplinary, Staff-role or Event-approval decisions automatically.',
        inline: false
      }
    ],
    footer: { text: 'Kings Logistics • Management Control • Monthly' },
    timestamp: nowISO()
  };
}

async function discord(pathname, options = {}) {
  const method = String(options.method || 'GET').toUpperCase();
  if (method !== 'GET') {
    const allowed = /^\/channels\/\d+\/messages$/.test(pathname) && method === 'POST';
    if (!allowed) throw new Error(`Safety guard blocked Discord write: ${method} ${pathname}`);
  }

  const headers = {
    Authorization: `Bot ${DISCORD_BOT_TOKEN}`,
    'User-Agent': 'Kings Logistics Management Monthly/1.0'
  };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetch(`${DISCORD_API}${pathname}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(15000)
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Discord API ${response.status} on ${method} ${pathname}: [redacted]`);
  if (!text) return null;
  try { return JSON.parse(text); } catch { return text; }
}

function normalizeChannelName(value = '') {
  return String(value).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

async function resolveChannel() {
  if (CHANNEL_ID) {
    return { id: String(CHANNEL_ID), name: CHANNEL_NAME };
  }

  const channels = await discord(`/guilds/${DISCORD_GUILD_ID}/channels`);
  const text = (channels || []).filter((channel) => [0, 5].includes(Number(channel.type)));
  const wanted = normalizeChannelName(CHANNEL_NAME);
  const exact = text.find((channel) => normalizeChannelName(channel.name) === wanted);
  if (exact) return exact;

  const fuzzy = text.filter((channel) => {
    const name = normalizeChannelName(channel.name);
    return name.includes('management') && name.includes('overview');
  });
  if (fuzzy.length === 1) return fuzzy[0];

  throw new Error(`Could not uniquely resolve Management Overview channel "${CHANNEL_NAME}".`);
}

async function main() {
  const period = previousCompletedMonth();
  const state = loadState();

  const active=activeDiscordStaffSummary(readJson(STAFF_SUMMARY,null));
  const month=active?.statistics?.periods.month;
  const observed=month?.start===period.start.toISOString()&&month?.endExclusive===period.end.toISOString()?month:null;
  const reports = {
    driver: monthlyReport(DRIVER_REPORTS, period.key),
    hr: monthlyReport(HR_REPORTS, period.key),
    staff: {source:'discord-staff-role-observations',period:observed,completeCoverage:false},
    event: readProtectedEventMonthlyReport(EVENT_REPORTS,period.key,
      process.env.EVENT_LEADERSHIP_STATE_KEY || process.env.DRIVER_STATE_KEY)
  };

  const missing = Object.entries(reports).filter(([, value]) => !value).map(([name]) => name);
  if (missing.length) {
    console.log(`Management Monthly Report waiting for source reports: ${missing.join(', ')}.`);
    console.log('No Management dashboard update posted; the next scheduled retry can complete it.');
    return;
  }

  const previous = state.monthlyReports.filter((item) => item.key !== period.key).at(-1) || null;
  const embed = buildEmbed(period, reports, previous);
  const channel = await resolveChannel();

  if (PREVIEW) {
    console.log(`PREVIEW Management Monthly Report ready for #${channel.name}.`);
    return;
  }

  const result = await syncEmbedMessage({
    token: DISCORD_BOT_TOKEN,
    channelId: channel.id,
    marker: '👑 Kings Management — Monthly Report',
    embed,
    userAgent: 'Kings Logistics Management Monthly/2.1',
    messageId: state.messageId,
    createWithoutDiscovery: true
  });
  if(result.action==='suppressed'){
    console.log('Legacy Management Monthly publication suppressed; no publication state recorded.');
    return;
  }
  if(!result.messageId)throw Error('Management Monthly message ID missing; no publication recorded.');
  state.messageId = result.messageId || state.messageId;

  const record = {
    key: period.key,
    publishedAt: nowISO(),
    drivers: number(reports.driver.endDrivers),
    staff: observed?.endStaff??null,
    staffSource: 'discord-staff-role-observations',
    openReviews: number(reports.driver.openReviews),
    eventIssues: number(reports.event.needsInfo) + number(reports.event.ready),
    driverNetGrowth: number(reports.driver.netGrowth),
    staffNetGrowth: observed?.counts?observed.counts.joined-observed.counts.left:null,
    eventCompleted: number(reports.event.completed)
  };

  const index = state.monthlyReports.findIndex((item) => item.key === period.key);
  if (index >= 0) state.monthlyReports[index] = record;
  else state.monthlyReports.push(record);
  if (!state.publishedMonths.includes(period.key)) state.publishedMonths.push(period.key);
  saveState(state);

  console.log(`Management Monthly dashboard ${result.action} for ${period.key} in #${channel.name}.`);
}
if (require.main === module) {
  main().catch((error) => {
    console.error('Kings Management Monthly Report failed:', error.message);
    process.exit(1);
  });
}

module.exports = { previousCompletedMonth, monthlyReport, buildEmbed };
