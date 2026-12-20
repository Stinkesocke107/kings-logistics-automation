require('./kings-branding').installDiscordBranding();

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {parseVtcJoinDate}=require('./kings-vtc-register-contract');
const { syncEmbedMessage } = require('./leadership-message-sync');
const {decryptEventState}=require('./event-leadership-state');
const {trustedEventObservation,renderEventRepairQueue}=require('./event-leadership-observation');
const {periodDashboard}=require('./event-durable-history');
const {trustedInvitationObservation,renderInvitationDashboardSource,renderInvitationRepairQueue}=require('./event-invitation-tracker-source');
const {observeOperations,renderOperationsReview,operationsWorklist,renderOperationsWorklist,WORK_LABELS}=require('./event-operations-staff-triage');
const {reviewSummary,renderReviewSummary,renderPrivateReviewTokens}=require('./event-operations-manual-review-state');
const {renderReviewAgenda,CODES}=require('./event-history-review-agenda');
const {renderEventReviewCommandGuide}=require('./event-review-command-guide');
const {fitEventEmbed}=require('./kings-leadership-embed-budget');
const {trustedStaffStatistics,verifiedDiscordStaffCount,renderStaffPeriod}=require('./kings-staff-statistics-source');
const {monthlyAwardsReview}=require('./kings-monthly-awards-review');

const DRIVER_STATE_KEY = process.env.DRIVER_STATE_KEY;
const DISCORD_BOT_TOKEN = process.env.DISCORD_BOT_TOKEN;
const DISCORD_GUILD_ID = process.env.DISCORD_GUILD_ID || '1114967437788577792';

const CHANNELS = {
  driver: process.env.DRIVER_LEADERSHIP_CHANNEL_ID || '1551675577226887229',
  hr: process.env.HR_LEADERSHIP_CHANNEL_ID || '1383508442857340969',
  staff: process.env.STAFF_LEADERSHIP_CHANNEL_ID || '1551675877178474526',
  event: process.env.EVENT_LEADERSHIP_CHANNEL_ID || '1551675735633297418',
  management: process.env.MANAGEMENT_OVERVIEW_CHANNEL_ID || '1492936683304517792'
};

const {assessHrDriverRegistration}=require('./hr-driver-register-status');
const DATA = path.join(__dirname, 'data');
const FILES = {
  driverState: path.join(DATA, 'driver-management.json'),
  driverSummary: path.join(DATA, 'driver-management-summary.json'),
  driverLoyaltySummary: path.join(DATA, 'driver-loyalty-roles-summary.json'),
  loa: path.join(DATA, 'driver-loa.json'),
  hr: path.join(DATA, 'hr-probation.json'),
  staffState: path.join(DATA, 'staff-management.json'),
  staffSummary: path.join(DATA, 'staff-management-summary.json'),
  staffDiscordSummary:path.join(DATA,'staff-discord-updates-summary.json'),
  staffLiveOverview:path.join(DATA,'staff-leadership-live-overview.json'),
  awardsCatalog:path.join(DATA,'awards-catalog.json'),
  driverReports: path.join(DATA, 'driver-leadership-report-state.json'),
  driverWeekly: path.join(DATA, 'driver-weekly-summary-state.json'),
  hrReports: path.join(DATA, 'hr-leadership-report-state.json'),
  hrWeekly: path.join(DATA, 'hr-weekly-summary-state.json'),
  staffReports: path.join(DATA, 'staff-leadership-report-state.json'),
  eventReports: path.join(DATA, 'event-leadership-report-state.json'),
  managementWeekly: path.join(DATA, 'management-weekly-overview-state.json'),
  managementMonthly: path.join(DATA, 'management-monthly-overview-state.json'),
  dashboardState: path.join(DATA, 'leadership-dashboard-state.json')
};

const KINGS_BLUE = 0x182dff;
const DAY_MS = 86400000;
const API = 'https://discord.com/api/v10';

if (!DRIVER_STATE_KEY || String(DRIVER_STATE_KEY).length < 32) {
  console.error('DRIVER_STATE_KEY is missing or too short.');
  process.exit(1);
}
if (!DISCORD_BOT_TOKEN) {
  console.error('DISCORD_BOT_TOKEN is missing.');
  process.exit(1);
}

function nowISO() { return new Date().toISOString(); }
function readJson(file, fallback = null) {
  if (!fs.existsSync(file)) return fallback;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { throw new Error(`Invalid JSON in ${path.basename(file)}: ${error.message}`); }
}
// The Event Leadership report state is encrypted at rest in the public repo.
function readPrivateEventReports() {
  const container=readJson(FILES.eventReports,null);
  if(container===null)return {lastSnapshot:null,changeLog:[],
    weeklyReports:[],monthlyReports:[],eventSourceObservation:null};
  if(container?.encrypted!==true)
    throw Error('Kings Event Leadership state is not encrypted');
  return decryptEventState(container,String(DRIVER_STATE_KEY));
}
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8');
}
function deriveKey(domain) {
  return crypto.createHash('sha256').update(`${domain}\0`).update(String(DRIVER_STATE_KEY)).digest();
}
function decryptFile(file, domain, fallback) {
  const container = readJson(file, null);
  if (!container) return fallback;
  if (!container.encrypted || container.algorithm !== 'aes-256-gcm') {
    throw new Error(`Unexpected encrypted state format: ${path.basename(file)}`);
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(domain), Buffer.from(container.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(container.authTag, 'base64'));
  return JSON.parse(Buffer.concat([
    decipher.update(Buffer.from(container.ciphertext, 'base64')),
    decipher.final()
  ]).toString('utf8'));
}
function date(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}
function recent(value, start) {
  const d = date(value);
  return Boolean(d && d.getTime() >= start);
}
function ageDays(value, now = Date.now()) {
  const d = date(value);
  return d ? Math.max(0, Math.floor((now - d.getTime()) / DAY_MS)) : null;
}
// Current online is only a trustworthy measurement when Driver Management
// explicitly verified full live-server coverage and its observation is fresh.
// It must not accidentally turn a stale cache, a contradictory status, or a
// missing observation into a false zero or a believable nonzero count.
function verifiedLiveOnline(summary, now = Date.now()) {
  if (summary?.onlineObservationStatus !== 'verified-live') return 'Unavailable';
  const online = summary.onlineNow;
  if (!Number.isSafeInteger(online) || online < 0) return 'Unavailable';
  if (Number.isSafeInteger(summary.currentDrivers) &&
      summary.currentDrivers >= 0 && online > summary.currentDrivers) return 'Unavailable';
  const time = date(summary.updatedAt)?.getTime();
  const checkAt = new Date(now).getTime();
  if (!Number.isFinite(time) || !Number.isFinite(checkAt) ||
      time > checkAt + 5 * 60000 || checkAt - time > 160 * 60000) {
    return 'Unavailable';
  }
  return String(online);
}

function signed(value) {
  const n = Number(value || 0);
  return n > 0 ? `+${n}` : String(n);
}
function pct(value) {
  return Number.isFinite(Number(value)) ? `${Number(value).toFixed(1)}%` : 'n/a';
}
function latest(list) {
  return Array.isArray(list) && list.length ? list[list.length - 1] : null;
}
function fmtKey(key) { return key || 'n/a'; }
function field(name, value) { return { name, value: value || 'No data available.', inline: false }; }
function dashboardState() {
  const s = readJson(FILES.dashboardState, null);
  return {
    version: 1,
    createdAt: s?.createdAt || nowISO(),
    updatedAt: s?.updatedAt || nowISO(),
    eventGuideMessageId: s?.eventGuideMessageId || null,
    messageIds: {
      driver: s?.messageIds?.driver || null,
      hr: s?.messageIds?.hr || null,
      staff: s?.messageIds?.staff || null,
      event: s?.messageIds?.event || null,
      management: s?.messageIds?.management || null
    }
  };
}
function leaveStatus(leave, now = Date.now()) {
  const start = date(leave?.startAt)?.getTime();
  const end = date(leave?.closedAt || leave?.endAt)?.getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 'invalid';
  if (now < start) return 'scheduled';
  if (now <= end) return 'active';
  return 'ended';
}
function reviewStatus(review, now = Date.now()) {
  if (review?.status === 'completed') return 'completed';
  if (review?.status === 'extended') {
    const due = date(review.dueAt)?.getTime();
    return Number.isFinite(due) && due > now ? 'extended' : 'open';
  }
  return 'open';
}
function shortPeople(items, limit = 3) {
  const list = (items || []).slice(0, limit).map((x) => String(x.username || x.name || `TMP ${x.tmpId || '?'}`));
  if ((items || []).length > limit) list.push(`+${items.length - limit} more`);
  return list.length ? list.join(', ') : 'None';
}

function loadAll() {
  return {
    driver: decryptFile(FILES.driverState, 'kings-driver-management-v1', { drivers: [] }),
    driverSummary: readJson(FILES.driverSummary, {}),
    driverLoyaltySummary: readJson(FILES.driverLoyaltySummary, null),
    loa: decryptFile(FILES.loa, 'kings-driver-loa-v1', { leaves: [] }),
    hr: decryptFile(FILES.hr, 'kings-hr-probation-v1', { reviews: [] }),
    staff: decryptFile(FILES.staffState, 'kings-staff-management-v1', { staff: [], history: [] }),
    staffSummary: readJson(FILES.staffSummary, {}),
    staffDiscordSummary:readJson(FILES.staffDiscordSummary,null),
    staffLiveOverview:readJson(FILES.staffLiveOverview,null),
    awardsCatalog:readJson(FILES.awardsCatalog,null),
    driverReports: readJson(FILES.driverReports, {}),
    driverWeekly: readJson(FILES.driverWeekly, {}),
    hrReports: readJson(FILES.hrReports, {}),
    hrWeekly: readJson(FILES.hrWeekly, {}),
    staffReports: readJson(FILES.staffReports, {}),
    eventReports: readPrivateEventReports(),
    managementWeekly: readJson(FILES.managementWeekly, {}),
    managementMonthly: readJson(FILES.managementMonthly, {})
  };
}

function buildDriver(data, now = Date.now()) {
  const start = now - DAY_MS;
  const drivers = data.driver.drivers || [];
  const current = drivers.filter((d) => d.current);
  const leaves = data.loa.leaves || [];
  const joined = drivers.filter((d) => recent(d.joinDate || d.firstObservedAt, start));
  const left = drivers.filter((d) => recent(d.leftAt, start));
  const restored = drivers.filter((d) => d.current && d.lastActivityAlertLevel === 'Active' && recent(d.lastActivityAlertAt, start));
  const reviewChanges = current.filter((d) => ['Info','Attention','HR Review'].includes(d.activityLevel) && recent(d.activityLevelSince, start));
  const loaStarted = leaves.filter((l) => recent(l.createdAt, start));
  const loaEnded = leaves.filter((l) => recent(l.closedAt || l.endAt, start) && leaveStatus(l, now) === 'ended');
  const w = latest(data.driverWeekly.publishedWeeks);
  const m = latest(data.driverReports.monthlyReports);
  const s = data.driverSummary;
  const t = s.tenure || {};
  const activity = s.activity || {};
  const safeActivityCount = key => Number.isSafeInteger(activity[key]) &&
    activity[key] >= 0 ? activity[key] : 'Unavailable';
  const live =
    `VTC Drivers **${s.currentDrivers ?? current.length}** • Online **${verifiedLiveOnline(s, now)}** • Grace **${s.activity?.grace ?? 0}** • LOA **${s.activity?.approvedLeave ?? 0}**\n` +
    `Activity: Active **${s.activity?.active ?? 0}** • Info **${s.activity?.info7Days ?? 0}** • Attention **${s.activity?.attention14Days ?? 0}** • HR Review **${s.activity?.hrReview30Days ?? 0}**\n` +
    `Activity data are advisory and use the last verified observations.`;
  // Resolve named newest drivers only from decrypted, authorized Leadership
  // state, NEVER from the public Driver Management aggregate summary.
  const newestPrivate = current.filter(driver => date(driver.joinDate || driver.firstObservedAt))
    .sort((a, b) => date(b.joinDate || b.firstObservedAt).getTime() -
      date(a.joinDate || a.firstObservedAt).getTime())
    .slice(0, 5);
  const daily =
    `Joined **${joined.length}** • Left **${left.length}** • Restored **${restored.length}** • New review levels **${reviewChanges.length}** • LOA +**${loaStarted.length}** / ended **${loaEnded.length}**\n` +
    `Newest: ${shortPeople(newestPrivate, 3)}`;
  const weekly = w
    ? `${fmtKey(w.key)} • Drivers **${w.currentDrivers}** • Joined **${w.joined}** • Left **${w.left}** • Net **${signed(w.netGrowth)}** • Open Reviews **${w.openReviews}** • Restored **${w.restored}**`
    : 'No completed weekly report yet.';
  const monthly = m
    ? `${fmtKey(m.key)} • Start **${m.startDrivers}** → End **${m.endDrivers}** • Joined **${m.joined}** • Left **${m.left}** • Net **${signed(m.netGrowth)}** • Retention **${pct(m.retention)}**`
    : 'No completed monthly report yet.';
  return {
    title: '🚛 Kings Driver Leadership Dashboard',
    description: 'One fixed Driver dashboard. Driver totals cover the full TruckersMP VTC roster, including members without the Discord Kings Driver role. Live online status is shown only when verified.',
    color: KINGS_BLUE,
    fields: [
      field('🔵 Live Overview',live),
      field('🎯 Next Driver Review',
        'Attention **'+safeActivityCount('attention14Days')+'** • HR review **'+
        safeActivityCount('hrReview30Days')+'** • Approved LOA **'+
        safeActivityCount('approvedLeave')+'**. Review only current trusted private Driver records; no automated decisions.'),
      field('🟢 Last 24 Hours',daily),
      field('🟣 Last Completed Week',weekly),
      field('👑 Last Completed Month',monthly)
    ],
    footer: { text: 'Kings Logistics • Driver Leadership • Advisory only' },
    timestamp: nowISO()
  };
}

function buildHr(data, now = Date.now()) {
  const start = now - DAY_MS;
  const drivers = (data.driver.drivers || []).filter((d) => d.current);
  const leaves = data.loa.leaves || [];
  // A first observation or an invalid/future VTC date is not a join date.
  // Keep the VTC advisory metric distinct from the HR ticket's real start.
  const vtcDates = drivers.map(d => {
    try { return parseVtcJoinDate(d.joinDate,new Date(now)).getTime(); }
    catch { return null; }
  });
  const first7 = vtcDates.filter(t => t!==null && now-t<7*DAY_MS);
  const unknownVtcDates = vtcDates.filter(t=>t===null).length;
  const hrReviews = drivers.filter((d) => d.activityLevel === 'HR Review');
  const activeLoa = leaves.filter((l) => leaveStatus(l, now) === 'active');
  const scheduledLoa = leaves.filter((l) => leaveStatus(l, now) === 'scheduled');
  const hrStarted24 = drivers.filter((d) => d.activityLevel === 'HR Review' && recent(d.activityLevelSince, start));
  const loa24 = leaves.filter((l) => recent(l.createdAt, start));
  const w = latest(data.hrWeekly.publishedWeeks);
  const m = latest(data.hrReports.monthlyReports);
  const register = assessHrDriverRegistration(data.driverLoyaltySummary,now);
  const registerStatus = register.status==='complete'||register.status==='incomplete'
    ? `Active Discord Kings Drivers registered **${register.registered}/${register.activeDrivers}** • Needs HR registration review **${register.missing}** • Source <t:${Math.floor(Date.parse(register.sourceAt)/1000)}:R>. Original Kings dates and rejoin decisions require human Management confirmation.`
    : 'Verified Kings Driver registration **Unavailable / stale**. Do not infer a joining date or treat missing data as zero. Consult the private Driver Leadership register queue.';
  return {
    title: '👥 Kings HR Leadership Dashboard',
    description: 'One fixed HR dashboard. Information only — all HR and personnel decisions remain human. Probation handling takes place exclusively in the relevant HR ticket; no reply, reaction or command is required here. VTC dates are not original Kings dates or confirmed probation starts.',
    color: KINGS_BLUE,
    fields: [
      field('🔵 VTC Driver & HR Overview', `VTC Drivers **${drivers.length}** • First 7d (VTC date only) **${first7.length}** • VTC join date unavailable **${unknownVtcDates}** • 30d HR Reviews **${hrReviews.length}** • LOA active/scheduled **${activeLoa.length}/${scheduledLoa.length}**`),
      field('🎯 Next HR Review', 'HR-flagged Drivers **'+
        hrReviews.length+'** • Driver registration **'+
        ((register.status==='complete'||register.status==='incomplete')?
          register.missing:'Unavailable')+
        '** pending source review. Human HR/Management confirmation is required.'),
      field('🗂️ Kings Driver Registration — HR Review', registerStatus),
      field('🟢 Last 24 Hours', `New HR Reviews **${hrStarted24.length}** • LOA approved **${loa24.length}**`),
      field('🟣 Last Completed Week', w ? `${fmtKey(w.key)} • Drivers **${w.currentDrivers}** • Joined **${w.joined}** • Left **${w.left}** • Net **${signed(w.netGrowth)}** • HR Reviews **${w.hrReviews30d ?? 0}**` : 'No completed weekly report yet.'),
      field('👑 Last Completed Month', m ? `${fmtKey(m.key)} • Start **${m.startDrivers}** → End **${m.endDrivers}** • Joined **${m.joined}** • Left **${m.left}** • Retention **${pct(m.retention)}**` : 'No completed monthly report yet.')
    ],
    footer: { text: 'Kings Logistics • HR Leadership • Information only' },
    timestamp: nowISO()
  };
}

function buildStaff(data, now = Date.now()) {
  const start = now - DAY_MS;
  const history = data.staff.history || [];
  const recentEvents = history.filter(e=>recent(e.at,start));
  const joined24=recentEvents.filter(e=>e.type==='staff_joined').length;
  const left24=recentEvents.filter(e=>e.type==='staff_left').length;
  const role24=recentEvents.filter(e=>e.type==='role_changed').length;
  const w=latest(data.staffReports.weeklyReports),m=latest(data.staffReports.monthlyReports);
  const s=data.staffSummary||{};
  const current=verifiedDiscordStaffCount(data.staffLiveOverview,data.staffDiscordSummary,now);
  const stats=trustedStaffStatistics(data.staffDiscordSummary,now);
  const topDepartments=Object.entries(s.departmentCounts||{}).slice(0,5).map(([k,v])=>k+' **'+v+'**').join(' • ')||'No VTC department data';
  const date=new Date(now),closedMonth=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()-1,1)).toISOString().slice(0,7);
  let award='Unavailable — approved award catalog not verified.';
  if(data.awardsCatalog)try{
    const review=monthlyAwardsReview(closedMonth,data.awardsCatalog);
    const staff=review.awards.find(row=>row.id==='staff-of-the-month');
    if(staff)award='**'+staff.name+'** · '+review.month+' UTC · includes all Leadership levels. Human nomination, evidence review and CEO final approval only; winner not verified by this system.';
  }catch{}
  const tmpPeriod=(doc)=>doc?fmtKey(doc.key)+' · VTC Start **'+doc.startStaff+'** → End **'+doc.endStaff+
    '** · Joined **'+doc.joined+'** · Left **'+doc.left+'** · Role changes **'+doc.roleChanges+'**':'No recorded VTC period.';
  return {
    title:'🛡️ Kings Staff Leadership Dashboard',
    description:'Discord Staff-role membership is a different count from TruckersMP VTC classifications. Discord period statistics are observed role transitions only; historical VTC records remain separate. No automatic personnel actions.',
    color:KINGS_BLUE,
    fields:[
      field('🔵 Discord Staff — Verified Current Roles',current?'Discord hierarchy Staff **'+current.count+'** · observed <t:'+Math.floor(Date.parse(current.observedAt)/1000)+':R>. See Staff Leadership Live Overview for departments and Trial Staff.':'Unavailable — no fresh verified Discord role snapshot.'),
      field('🎯 Next Staff Review','Use the existing Staff Leadership Live Overview and authorized HR records. Review current role observations; no automatic personnel action.'),
      field('🟢 Discord Today (UTC)',renderStaffPeriod(stats?.periods.today)),
      field('🟣 Last Completed Week — Discord',renderStaffPeriod(stats?.periods.week)),
      field('👑 Last Completed Month — Discord',renderStaffPeriod(stats?.periods.month)),
      field('🔵 VTC Staff Classification — Separate', 'VTC-classified Staff **'+(s.currentStaff??'Unavailable')+'** • Tracked Records **'+(s.trackedStaffRecords??'Unavailable')+'**\n'+topDepartments),
      field('VTC observations — Last 24 Hours','VTC joined **'+joined24+'** • VTC left **'+left24+'** • VTC role classification changes **'+role24+'**. Not Discord personnel events.'),
      field('Historical VTC reports — last recorded periods','Week: '+tmpPeriod(w)+'\nMonth: '+tmpPeriod(m)),
      field('Staff awards — manual monthly review',award)
    ],
    footer:{text:'Kings Logistics • Staff Leadership • Advisory only'},timestamp:nowISO()
  };
}

function buildEvent(data, now = Date.now()) {
  const state=data.eventReports||{};
  const observed=trustedEventObservation(state.eventSourceObservation,now);
  const operations=observeOperations({eventSourceObservation:state.eventSourceObservation,
    invitationSourceObservation:state.invitationSourceObservation,nowMs:now});
  const w=latest(state.weeklyReports);
  const m=latest(state.monthlyReports);
  const periods=periodDashboard(state,now);
  const compactField=(name,value)=>({...field(name,value),inline:true});
  const refreshed=observed
    ? '<t:'+Math.floor(Date.parse(observed.observedAt)/1000)+':R>'
    : null;
  const sourceLine=observed
    ? 'Reconciled '+refreshed+' · Tracked **'+observed.tracked+'**\n'+
      'Scheduled **'+observed.scheduled+'** · Ready **'+observed.readyForApproval+
      '** · Needs info **'+observed.needsInformation+'** · Completed **'+
      observed.completed+'** (source status).'
    : 'Unavailable — Event source missing or stale. Counts are not zero.';
  const calendarLine=observed
    ? 'Next 12 months: unclassified **'+observed.futureUnclassified+
      '** · days to review **'+observed.futureDaysRequiringReview+'**.\n'+
      'Past 24 months: months with claims **'+observed.historyMonthsWithClaims+
      '/24** · no claims **'+observed.historyMonthsWithoutClaims+
      '** · undated **'+observed.historyUndatedClaims+'**. Coverage unverified.'
    : 'Calendar and historical coverage unverified. No available slots certified.';
  const historyEvidenceLine=observed
    ? 'past Center outcomes unclear **'+observed.historyPastCenterOutcomeUnresolved+
      '** · frozen Legacy claims requiring original Staff records **'+
      observed.historyLegacyEvidencePending+'** · future dated Legacy holds requiring review **'+
      observed.historyFutureLegacyHoldReview+'**.\n'+
      'Source claims: Center **'+observed.historyCenterClaims+'** · Legacy **'+
      observed.historyLegacyClaims+'** · read errors **'+observed.historyReadErrors+
      '**. Historical decisions NOT verified. No free slots certified.'
    : 'Unavailable — original Event History source is missing or stale; do not interpret absent records as no confirmed events.';
  const capacityLine=observed
    ? 'UTC: **3 total/day** · **30 Partner/month** · **30 External/month** · Kings no monthly cap.\n'+
      'Days above 3 **'+observed.futureDaysOverDailyLimit+
      '** · Partner months above 30 **'+observed.futurePartnerMonthsOver30+
      '** · External months above 30 **'+observed.futureExternalMonthsOver30+
      '** · UTC days with departures <2h apart **'+observed.futureDaysWithShortDepartureGap+
      '**. Warning only. No free slots certified. See Convoy Overview for monthly counts.'
    : 'Unavailable — no recent reconciled capacity source. Never infer an empty calendar or available bookings.';
  const invitationLine=renderInvitationDashboardSource(state.invitationSourceObservation,now);
  return fitEventEmbed({
    title: '📅 Kings Event Leadership Dashboard',
    description: 'Internal event planning & Staff review. Source counts are not approvals or confirmed free slots. Verified convoy attendance/history remains a separate statistics dataset.',
    color: KINGS_BLUE,
    fields: [
      field('🔵 Live Overview',sourceLine),
      // Put next human tasks and real review progress before diagnostic
      // details, while preserving every existing verified source check.
      field('🎯 Next Staff Step', observed
        ? 'Review **'+observed.readyForApproval+'** ready entries; complete **'+
          observed.needsInformation+'** missing-info entries. Follow Review Order and private codes below.'
        : 'Validate the original Event source first. Unavailable data are not an empty calendar.'),
      field('🔧 Original Records to Fix',renderEventRepairQueue(state,now)),
      field('🔧 Original Records — UTC departure',renderEventRepairQueue(state,now,'dates')),
      field('📝 Event Operations — Manual Staff Progress',renderReviewSummary(state,now)),
      field('🔐 Event Operations — Private Review Codes',
        renderPrivateReviewTokens(state,String(DRIVER_STATE_KEY),now)),
      field('💬 Event Operations — Discord Staff Commands',
        renderEventReviewCommandGuide(state)),
      field('⏱️ Event Operations — Review Order',
        'Source-data alerts, not Staff progress. A BLOCKED source can still be under manual review.\n'+
          renderOperationsWorklist(operations)),
      field('🗓️ Calendar / History — Source Review',calendarLine),
      field('📊 Event Capacity — Advisory Review',capacityLine),
      field('🧾 Event History — Decision Evidence Review',historyEvidenceLine),
      field('🗂️ Event History — Priority Months',
        observed?renderReviewAgenda(observed.reviewAgenda):
          'Unavailable — a fresh reconciled Event source is required.'),
      field('✉️ Invitation Tracker — Source Review',invitationLine),
      ...(state.invitationRepairQueue?[field('🔧 Invitation Records to Fix',renderInvitationRepairQueue(state,now))]:[]),
      compactField('🟣 Last Completed Week', periods?.week || (state.durableEventHistory ? 'Current period source unavailable or stale.' : w ? fmtKey(w.key)+'\nTracked **'+w.realConvoys+'** · Scheduled **'+w.scheduled+'** · Ready **'+w.ready+'** · Needs info **'+w.needsInfo+'** · Changes **'+w.changes+'**' : 'No verified weekly report yet.')),
      compactField('👑 Last Completed Month', periods?.month || (state.durableEventHistory ? 'Current period source unavailable or stale.' : m ? fmtKey(m.key)+'\nCounted **'+m.counted+'** · Completed **'+m.completed+'** · Cancelled **'+m.cancelled+'** · Scheduled **'+m.scheduled+'** · Needs info **'+m.needsInfo+'**' : 'No verified monthly report yet.'))
    ],
    footer: { text: 'Kings Logistics • Event Leadership • Internal operations' },
    timestamp: nowISO()
  });
}

function buildManagement(data, driverEmbed, hrEmbed, staffEmbed, eventEmbed, now = Date.now()) {
  const dw = latest(data.managementWeekly.publishedWeeks);
  const mm = latest(data.managementMonthly.monthlyReports);
  const ds = data.driverSummary;
  const ss = data.staffSummary;
  const discordStaff=verifiedDiscordStaffCount(data.staffLiveOverview,data.staffDiscordSummary,now);
  const eventSource=trustedEventObservation(data.eventReports?.eventSourceObservation,now);
  const invitationSource=trustedInvitationObservation(data.eventReports?.invitationSourceObservation,now);
  const operations=observeOperations({
    eventSourceObservation:data.eventReports?.eventSourceObservation,
    invitationSourceObservation:data.eventReports?.invitationSourceObservation,
    nowMs:now
  });
  const nextOperationsReview=operationsWorklist(operations)[0]||null;
  const manualProgress=reviewSummary(data.eventReports||{},now);
  const reviewAgenda=eventSource?.reviewAgenda;
  const nextHistoryMonth=Array.isArray(reviewAgenda)&&reviewAgenda.length
    ?reviewAgenda[0]:null;
  const historyAgendaSummary=nextHistoryMonth
    ?(nextHistoryMonth.utcMonth||'Undated')+' · '+CODES[nextHistoryMonth.code]
    :'Unavailable or no specifically flagged source month';
  const eventNeeds=eventSource?.needsInformation||0;
  const eventReady=eventSource?.readyForApproval||0;
  // Probation ticket outcomes are not available to the dashboard. Do not
  // count historical channel-command reviews as outstanding HR actions.
  const attention = (ds.activity?.attention14Days || 0) + (ds.activity?.hrReview30Days || 0) + eventNeeds + eventReady;
  return {
    title: '👑 Kings Management Leadership Dashboard',
    description: `One fixed Management dashboard. Drivers count the full TruckersMP VTC roster; Staff history uses VTC Staff classification. Discord role-member counts are separate. Current attention indicators: **${attention}** (Event attention excluded if source unavailable).`,
    color: KINGS_BLUE,
    fields: [
      field('🎯 Management — Next Review',
        'Driver attention **'+(ds.activity?.attention14Days ?? 'Unavailable')+
        '** • HR activity review **'+(ds.activity?.hrReview30Days ?? 'Unavailable')+'** • Event action flags **'+
        (eventSource ? eventReady+eventNeeds : 'Unavailable')+'**. '+
        'Event counts require source reconciliation; no automatic personnel decisions or Event approvals.'),
      field('🚛 VTC Drivers — Live', `VTC Drivers **${ds.currentDrivers ?? 0}** • Online **${verifiedLiveOnline(ds)}** • Info **${ds.activity?.info7Days ?? 0}** • Attention **${ds.activity?.attention14Days ?? 0}** • HR Review **${ds.activity?.hrReview30Days ?? 0}**`),
      field('👥 HR — Live', `Probation handling: HR tickets only • Active LOA **${(data.loa.leaves || []).filter(l=>leaveStatus(l)==='active').length}**`),
      field('🛡️ Discord Staff — Current Roles', discordStaff?'Discord hierarchy Staff **'+discordStaff.count+'**':'Unavailable — Discord role source not fresh and verified.'),
      field('🛡️ VTC Staff Classification', `VTC-classified Staff **${ss.currentStaff ?? 0}** • 30d joined **${ss.changesLast30Days?.joinedStaff ?? 0}** • role changes **${ss.changesLast30Days?.roleChanges ?? 0}** • left **${ss.changesLast30Days?.leftStaff ?? 0}**`),
      field('🧾 Event History — Evidence Gaps', eventSource
        ? `Historical outcomes unclear **${eventSource.historyPastCenterOutcomeUnresolved}** · frozen Legacy claims needing original records **${eventSource.historyLegacyEvidencePending}** · future Legacy dated holds to review **${eventSource.historyFutureLegacyHoldReview}**. Priority month: ${historyAgendaSummary}. No original Staff decisions independently verified.`
        : 'Unavailable — missing fresh original Event source evidence. Never infer capacity release.'),
      field('📊 Event Capacity — Source Review', eventSource
        ? `3 total/day · Partner 30/month · External 30/month · Kings uncapped monthly. Source conflicts: days >3 **${eventSource.futureDaysOverDailyLimit}** · Partner months >30 **${eventSource.futurePartnerMonthsOver30}** · External months >30 **${eventSource.futureExternalMonthsOver30}** · UTC days <2h apart **${eventSource.futureDaysWithShortDepartureGap}**. Review only, no free slots certified.`
        : 'Unavailable — no verified fresh 12-month capacity review; free capacity cannot be inferred.'),
      field('📅 Events — Live', eventSource ? `Reconciled source: Tracked **${eventSource.tracked}** • Source Scheduled **${eventSource.scheduled}** • Ready **${eventReady}** • Needs Info **${eventNeeds}** (advisory, not approval)` : 'Unavailable — no recent reconciled Event source; historical state is not a verified zero.'),
      field('✉️ Event Invitations — Source Review', invitationSource ? `Documented unique VTC invitations **${invitationSource.invitedVtcs}** • convoy threads **${invitationSource.convoyThreads}** • duplicate replies **${invitationSource.duplicateVtcReplies}** • malformed replies **${invitationSource.malformedReplies}** • Forum lifecycle tags **${invitationSource.tagSchemaVerified?'schema matched':'UNVERIFIED'}** (recorded claims, NOT confirmed attendance)` : 'Unavailable — no verified recent read-only Invitation Tracker scan.'),
      field('🛠️ Event Operations — Staff Review', `Convoy/Calendar source: **${operations.eventSource}** · Invitation source: **${operations.invitationSource}**. Suggested next Staff review: **${nextOperationsReview?.priority||'NONE'}** · ${nextOperationsReview?WORK_LABELS[nextOperationsReview.code]:'No current source-review items'}. Manual checks recorded: **${manualProgress.valid?manualProgress.staffChecksRecorded:'Unavailable'}**; source conflicts remain advisory. Open private Event Leadership dashboard; no auto invitations, approvals or rebookings.`),
      field('🟣 Last Completed Week', dw ? `${fmtKey(dw.key)} • Drivers **${dw.members}** • Joined **${dw.joined}** • Left **${dw.left}** • Net **${signed(dw.netGrowth)}** • VTC-classified Staff **${dw.currentStaff ?? 'Unavailable'}** • Active Event Threads **${dw.activeEventThreads ?? 0}** • Weekly Peak **${dw.weeklyPeak ?? 0}**` : 'No completed Management weekly report yet.'),
      field('👑 Last Completed Month', mm ? `${fmtKey(mm.key)} • Drivers **${mm.drivers}** • Driver Net **${signed(mm.driverNetGrowth)}** • VTC-classified Staff **${mm.staff}** • VTC Staff Net **${signed(mm.staffNetGrowth)}** • Open Reviews **${mm.openReviews}** • Event Issues **${mm.eventIssues}**` : 'No completed Management monthly report yet.')
    ],
    footer: { text: 'Kings Logistics • Management Control • One-message dashboard' },
    timestamp: nowISO()
  };
}

async function discord(pathname, options = {}) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(API + pathname, {
        method: options.method || 'GET',
        headers: {
          Authorization: `Bot ${DISCORD_BOT_TOKEN}`,
          'User-Agent': 'Kings Consolidated Leadership Dashboard/1.0',
          ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {})
        },
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: AbortSignal.timeout(15000)
      });
      const text = await response.text();
      if (!response.ok) throw new Error(`Discord API ${response.status} (Leadership request failed)`);
      return text ? JSON.parse(text) : null;
    } catch (error) {
      lastError = error;
      if (attempt < 3) await new Promise((r) => setTimeout(r, attempt * 1200));
    }
  }
  throw lastError;
}

const OLD_MARKERS = {
  driver: [
    'Kings Driver Leadership Overview',
    'Kings Driver Leadership — Daily Changes',
    'Kings Driver Leadership — Weekly Review',
    'Kings Driver Leadership — Monthly Report',
    'Kings Driver Leadership Weekly Summary',
    'Kings Driver Leadership Dashboard'
  ],
  hr: [
    'Kings HR Leadership Overview',
    'Kings HR Leadership — Daily Changes',
    'Kings HR Leadership — Weekly Review',
    'Kings HR Leadership — Monthly Report',
    'Kings HR Weekly Summary',
    'Kings HR Leadership Dashboard'
  ],
  staff: [
    'Kings Staff Leadership Overview',
    'Kings Staff Management Overview',
    'Kings Staff Leadership — Daily Changes',
    'Kings Staff Leadership — Weekly Review',
    'Kings Staff Leadership — Monthly Report',
    'Kings Staff Leadership Dashboard'
  ],
  event: [
    'Kings Event Leadership Overview',
    'Kings Event Leadership — Daily Changes',
    'Kings Event Leadership — Weekly Review',
    'Kings Event Leadership — Monthly Report',
    'Kings Event Leadership Dashboard'
  ],
  management: [
    'Kings Management Overview',
    'Kings Weekly Management Overview',
    'Kings Management Weekly Review',
    'Kings Management — Monthly Report',
    'Kings Management Leadership Dashboard'
  ]
};

function messageHasMarker(message, markers) {
  const content = String(message?.content || '');
  if (markers.some((m) => content.includes(m))) return true;
  return (message?.embeds || []).some((embed) => {
    const haystack = `${embed?.title || ''}\n${embed?.description || ''}`;
    return markers.some((m) => haystack.includes(m));
  });
}

async function cleanupOld(key, keepId, botId) {
  const messages = await discord(`/channels/${CHANNELS[key]}/messages?limit=100`);
  let removed = 0;
  for (const message of messages || []) {
    if (String(message.id) === String(keepId)) continue;
    // Never delete staff/member/other-bot messages based solely on marker text.
    if (String(message.author?.id || '') !== String(botId)) continue;
    if (!messageHasMarker(message, OLD_MARKERS[key])) continue;
    await discord(`/channels/${CHANNELS[key]}/messages/${message.id}`, { method: 'DELETE' });
    removed++;
  }
  return removed;
}

// A static companion guide, not a sixth dashboard or a source of Event decisions.
// Its exact title deliberately differs from every legacy cleanup marker.
const EVENT_GUIDE_TITLE='📘 Kings Event Leadership – Quick Guide';
function buildEventGuide(){
  return {
    title: EVENT_GUIDE_TITLE,
    description: 'This guide helps our Event Team understand and use the Event Leadership dashboard.',
    color: KINGS_BLUE,
    fields: [
      field('📊 1. Check the dashboard',
        'Check Live Overview, Next Staff Step and Review Order. Review missing information and planning warnings before approving events.'),
      field('📅 2. Check event capacity',
        '• Maximum 3 convoys per UTC day across all categories.\n'+
        '• 30 Partner Convoys per UTC month.\n'+
        '• 30 External Convoys per UTC month.\n'+
        '• No separate monthly limit for Kings Convoys.\n'+
        '• Departures less than 120 minutes apart require review.'),
      field('📝 3. Manage Staff reviews',
        'Copy a current private review command into `#event-operations`. Start the review, check the original records and record your findings. Use `block` if evidence is missing.'),
      field('✉️ 4. Keep event records updated',
        'Maintain the Convoy Center and Invitation Tracker. Record changes, responses, cancellations and completed events accurately.'),
      field('⚠️ Important',
        'The system provides information and warnings, not automatic approvals. Unverified data must never be treated as available capacity. All final event decisions remain with authorised Staff.')
    ],
    footer: {text:'Kings Logistics • Event Coordination • Internal Guide'}
  };
}
function isOwnedEventGuide(message,botId,channelId){
  return /^\d{17,22}$/.test(String(message?.id||''))&&
    String(message.channel_id)===String(channelId)&&
    String(message.author?.id)===String(botId)&&
    Array.isArray(message.embeds)&&message.embeds.length===1&&
    message.embeds[0]?.title===EVENT_GUIDE_TITLE;
}
function eventGuideMatches(message,embed){
  const actual=message?.embeds?.[0];
  return Boolean(actual&&actual.title===embed.title&&
    actual.description===embed.description&&actual.color===embed.color&&
    actual.footer?.text===embed.footer.text&&
    Array.isArray(actual.fields)&&actual.fields.length===embed.fields.length&&
    embed.fields.every((f,i)=>actual.fields[i]?.name===f.name&&
      actual.fields[i]?.value===f.value&&Boolean(actual.fields[i]?.inline)===Boolean(f.inline)));
}
async function syncEventGuide(state,botId){
  const channelId=CHANNELS.event;
  const guide=buildEventGuide();
  let existing=null;
  const saved=state.eventGuideMessageId;
  if(saved){
    if(!/^\d{17,22}$/.test(String(saved))||
      Object.values(state.messageIds).some(id=>String(id)===String(saved)))
      throw Error('Event guide pointer unverified');
    try{existing=await discord('/channels/'+channelId+'/messages/'+saved);}
    catch(error){if(!/Discord API 404\b/.test(String(error?.message)))throw error;}
    if(existing&&!isOwnedEventGuide(existing,botId,channelId))
      throw Error('Event guide identity unverified');
  }
  if(!existing){
    const messages=await discord('/channels/'+channelId+'/messages?limit=100');
    if(!Array.isArray(messages))throw Error('Event guide discovery unavailable');
    const matches=messages.filter(m=>isOwnedEventGuide(m,botId,channelId));
    if(matches.length>1)throw Error('Multiple Event guides require manual review');
    existing=matches[0]||null;
  }
  let id=existing?.id;
  let action='unchanged';
  if(existing&&!eventGuideMatches(existing,guide)){
    await discord('/channels/'+channelId+'/messages/'+id,{
      method:'PATCH',body:{embeds:[guide],allowed_mentions:{parse:[]}}
    });
    action='updated';
  }else if(!existing){
    const result=await syncEmbedMessage({
      token:DISCORD_BOT_TOKEN,channelId,marker:EVENT_GUIDE_TITLE,
      embed:guide,createWithoutDiscovery:true,verifyDelivery:true,
      userAgent:'Kings Event Leadership Quick Guide/1.0'
    });
    id=result.messageId;action=result.action;
  }
  if(!/^\d{17,22}$/.test(String(id||''))||
    Object.values(state.messageIds).some(value=>String(value)===String(id)))
    throw Error('Event guide result unverified');
  const actual=await discord('/channels/'+channelId+'/messages/'+id);
  if(!isOwnedEventGuide(actual,botId,channelId)||
    !eventGuideMatches(actual,guide))
    throw Error('Event guide delivery unverified');
  state.eventGuideMessageId=id;
  return action;
}

// Staff reporting owns one existing message. Never create a replacement or
// delete messages when the saved message identity cannot be verified.
async function syncFixedStaffDashboard(state,botId,embed){
  const id=state.messageIds.staff,channel=CHANNELS.staff;
  if(!/^\d{17,22}$/.test(String(id||'')))throw Error('Staff dashboard pointer unavailable');
  const route='/channels/'+channel+'/messages/'+id;
  const owned=m=>String(m?.id)===String(id)&&String(m.channel_id)===String(channel)&&
    String(m.author?.id)===String(botId)&&m.embeds?.length===1&&m.embeds[0].title===embed.title;
  if(!owned(await discord(route)))throw Error('Staff dashboard identity unverified');
  await discord(route,{method:'PATCH',body:{embeds:[embed],allowed_mentions:{parse:[]}}});
  const actual=await discord(route);
  if(!owned(actual)||!eventGuideMatches(actual,embed)||
    Date.parse(actual.embeds[0].timestamp)!==Date.parse(embed.timestamp))
    throw Error('Staff dashboard delivery unverified');
  return id;
}

async function main() {
  const data = loadAll();
  const state = dashboardState();
  const originalIds = JSON.stringify([state.messageIds,state.eventGuideMessageId]);
  const self = await discord('/users/@me');
  if (!self?.id) throw new Error('Cannot verify Kings Bot identity; refusing cleanup.');

  const dashboards = {
    driver: buildDriver(data),
    hr: buildHr(data),
    staff: buildStaff(data),
    event: buildEvent(data)
  };
  dashboards.management = buildManagement(data, dashboards.driver, dashboards.hr, dashboards.staff, dashboards.event);

  for (const key of ['driver','hr','staff','event','management']) {
    if(key==='staff'){
      const id=await syncFixedStaffDashboard(state,self.id,dashboards.staff);
      console.log('staff: updated existing '+id+'; exact Discord embed readback verified; no replacement or cleanup.');
      continue;
    }
    const result = await syncEmbedMessage({
      token: DISCORD_BOT_TOKEN,
      channelId: CHANNELS[key],
      marker: dashboards[key].title,
      embed: dashboards[key],
      userAgent: 'Kings Consolidated Leadership Dashboard/1.0',
      messageId: state.messageIds[key],
      createWithoutDiscovery: true,
      // #18 Event Staff reviews need a real Discord read-back of the saved embed.
      verifyDelivery: key === 'event'
    });
    state.messageIds[key] = result.messageId || state.messageIds[key];
    const removed = await cleanupOld(key, state.messageIds[key], self.id);
    console.log(`${key}: ${result.action}; kept ${state.messageIds[key]}; removed ${removed} old dashboard messages.`);
  }

  const guideAction=await syncEventGuide(state,self.id);
  console.log('Event Leadership Quick Guide: '+guideAction+'; stored embed verified.');

  // Persist stable message IDs only when they change. Updating a heartbeat on
  // every run causes harmless simultaneous dashboard refreshes to conflict.
  if (JSON.stringify([state.messageIds,state.eventGuideMessageId]) !== originalIds) {
    state.updatedAt = nowISO();
    writeJson(FILES.dashboardState, state);
  }
  console.log('All Kings Leadership channels use one consolidated dashboard each; Event Leadership also has a static Quick Guide.');
}

main().catch((error) => {
  console.error('Kings consolidated Leadership dashboard failed:', error.message);
  process.exit(1);
});
