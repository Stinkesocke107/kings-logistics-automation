require('./kings-branding').installDiscordBranding();

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {parseVtcJoinDate}=require('./kings-vtc-register-contract');
const { syncEmbedMessage } = require('./leadership-message-sync');
const {decryptEventState}=require('./event-leadership-state');
const {trustedEventObservation}=require('./event-leadership-observation');
const {trustedInvitationObservation}=require('./event-invitation-tracker-source');
const {observeOperations,operationsWorklist,WORK_LABELS}=require('./event-operations-staff-triage');
const {reviewSummary}=require('./event-operations-manual-review-state');
const {CODES}=require('./event-history-review-agenda');
const {buildEventEmbed,buildEventPrivateReviewEmbed}=require('./event-leadership-dashboard-embed');
const {readLive,trusted:trustedLivePlanning}=require('./event-live-planning');
const {inspectEventLeadershipAccess,eventLeadershipPublicationAllowed,renderEventViewRepair}=require('./kings-staff-access-review');
const {syncPrivateReview}=require('./event-operations-dashboard-delivery');
const {coordinatedStaffProjection,trustedStaffStatistics,verifiedDiscordStaffCount,renderStaffPeriod}=require('./kings-staff-statistics-source');
const {monthlyAwardsReview}=require('./kings-monthly-awards-review');
const {previousClosedUtcMonth}=require('./kings-non-event-contracts');
const {auditHrDecisions}=require('./hr-driver-decision-audit');
const {lastCompletedUtcRecruitingWeek}=require('./hr-driver-decision-source');
const {observedPeriods:driverObservedPeriods}=require('./driver-role-period-observations');
const {periodDashboard:eventPeriodDashboard}=require('./event-durable-history');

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
const {consolidatedRegistration}=require('./driver-registration-overview');
const DATA = path.join(__dirname, 'data');
const FILES = {
  driverState: path.join(DATA, 'driver-management.json'),
  driverSummary: path.join(DATA, 'driver-management-summary.json'),
  driverHistory: path.join(DATA, 'driver-history.json'),
  driverLoyaltySummary: path.join(DATA, 'driver-loyalty-roles-summary.json'),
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
    eventOperationsPointer: s?.eventOperationsPointer || null,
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

function readDriverObservationHistory(){
  // Historical period evidence is optional; a broken archive must not block
  // the existing independently verified current personnel dashboards.
  try{return readJson(FILES.driverHistory,null);}catch{return null;}
}
function loadAll() {
  const driver=decryptFile(FILES.driverState, 'kings-driver-management-v1', { drivers: [] });
  const driverSummary=readJson(FILES.driverSummary, {});
  const discordOnly=hasDiscordDriverSource({driver,driverSummary});
  return {
    driver,
    driverSummary,
    driverHistory:readDriverObservationHistory(),
    driverLoyaltySummary: readJson(FILES.driverLoyaltySummary, null),
    // Legacy fixture/report compatibility only; Discord-only dashboards never
    // open the retired leave archive even before the next membership refresh.
    loa: {leaves:[]},
    hr: decryptFile(FILES.hr, 'kings-hr-probation-v1', { reviews: [] }),
    staff: discordOnly?{staff:[],history:[]}:decryptFile(FILES.staffState, 'kings-staff-management-v1', { staff: [], history: [] }),
    staffSummary: discordOnly?{}:readJson(FILES.staffSummary, {}),
    staffDiscordSummary:readJson(FILES.staffDiscordSummary,null),
    staffLiveOverview:readJson(FILES.staffLiveOverview,null),
    awardsCatalog:readJson(FILES.awardsCatalog,null),
    driverReports: readJson(FILES.driverReports, {}),
    driverWeekly: readJson(FILES.driverWeekly, {}),
    hrReports: readJson(FILES.hrReports, {}),
    hrWeekly: readJson(FILES.hrWeekly, {}),
    staffReports: discordOnly?{}:readJson(FILES.staffReports, {}),
    eventReports: readPrivateEventReports(),
    eventLivePlanning: readLive(DRIVER_STATE_KEY),
    managementWeekly: readJson(FILES.managementWeekly, {}),
    managementMonthly: readJson(FILES.managementMonthly, {})
  };
}

// Both department views display the same verified aggregate, not a second
// register or an inferred count from TruckersMP membership.
function driverRegisterOverview(register) {
  return register.status==='complete'||register.status==='incomplete'
    ? `Active Discord Kings Drivers registered **${register.registered}/${register.activeDrivers}** • Needs HR registration review **${register.missing}** • Source <t:${Math.floor(Date.parse(register.sourceAt)/1000)}:R>.`
    : 'Verified Kings Driver registration **Unavailable / stale**.';
}
function historicalVtcPeriod(record, value) {
  return record ? 'Historical VTC report (not a current recruiting statistic)\n'+value
    : 'No historical VTC report available; current period is unverified.';
}

// Discord-only source is a versioned, freshness-checked projection from the
// existing encrypted Driver Management store. Never translate old
// VTC activity metrics into Discord membership observations.
function hasDiscordDriverSource(data){
  return data.driver?.source==='discord-kings-driver-role'||data.driverSummary?.source==='discord-kings-driver-role';
}
function discordManagementView(data,now){
  const state=data.driver,s=data.driverSummary,at=Date.parse(s?.updatedAt||'');
  if(state?.source!=='discord-kings-driver-role'||state.version!==4||s?.source!==state.source||s.version!==4||
    !Array.isArray(state.drivers)||
    state.updatedAt!==s.updatedAt||!Number.isFinite(at)||at>now||now-at>3*60*60*1000||
    !Number.isSafeInteger(s.currentDrivers)||s.currentDrivers<1||
    state.drivers.length!==s.currentDrivers||!state.drivers.every(d=>d.current===true&&typeof d.discordId==='string'&&/^[1-9]\d{16,19}$/.test(d.discordId))||
    new Set(state.drivers.map(d=>d.discordId)).size!==s.currentDrivers||
    ![s.trialOnly,s.registeredKingsDates,s.unregisteredDrivers].every(n=>Number.isSafeInteger(n)&&n>=0)||
    s.registeredKingsDates+s.unregisteredDrivers!==s.currentDrivers||
    !state.drivers.every(d=>d.joinDate===null||(typeof d.joinDate==='string'&&Number.isFinite(Date.parse(d.joinDate))&&Date.parse(d.joinDate)<=at))||
    state.drivers.filter(d=>d.joinDate!==null).length!==s.registeredKingsDates)return null;
  return {drivers:s.currentDrivers,trials:s.trialOnly,registered:s.registeredKingsDates,missing:s.unregisteredDrivers,
    at};
}
function discordManagementOverview(data,now){
  const v=discordManagementView(data,now);
  return v?'Discord Kings Drivers **'+v.drivers+'** • Trials **'+v.trials+'** • Original records **'+v.registered+'/'+v.drivers+'**\nSource <t:'+Math.floor(v.at/1000)+':R>.':
    'Unavailable — Discord Driver Management source not fresh and verified.';
}
// Aggregate original joining-date ages only, never restored Loyalty time.
function originalMembershipDuration(data,now){
  const view=discordManagementView(data,now);
  if(!view)return 'Unavailable — fresh original membership source not verified.';
  const bands=[0,0,0,0,0,0];
  const thresholds=[1,3,6,12,24];
  const anniversary=(date,months)=>{
    const d=new Date(date);const day=d.getUTCDate();
    d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+months);
    d.setUTCDate(Math.min(day,new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate()));
    return d.getTime();
  };
  for(const driver of data.driver.drivers){
    if(driver.joinDate===null)continue;
    const index=thresholds.filter(months=>anniversary(driver.joinDate,months)<=view.at).length;
    bands[index]++;
  }
  return '<1m **'+bands[0]+'** · 1–<3m **'+bands[1]+'** · 3–<6m **'+bands[2]+'**\n'+
    '6–<12m **'+bands[3]+'** · 1–<2y **'+bands[4]+'** · 2y+ **'+bands[5]+'** · Unknown **'+view.missing+'**\n'+
    'Original join dates; not uninterrupted membership or current Loyalty time.';
}
function driverLoyaltyOverview(data,now){
  const view=discordManagementView(data,now);
  const s=data.driverLoyaltySummary;
  const register=assessHrDriverRegistration(s,now);
  const count=n=>Number.isSafeInteger(n)&&n>=0;
  if(!view||register.status==='unavailable'||register.activeDrivers!==view.drivers||
     register.registered!==view.registered||register.missing!==view.missing||
     s.version!==4||s.fullDiscordMemberListAvailable!==true||
     !['dry-run','live'].includes(s.mode)||
     !['WITHIN_REMOVAL_LIMIT','MANAGEMENT_REVIEW_REQUIRED','BOUNDED_BATCH_REMAINDER'].includes(s.planStatus)||
     typeof s.reviewRequired!=='boolean'||
     ![s.eligibleForLoyaltyTier,s.returnStartReview,s.remainingRoleAdditions,s.remainingRoleRemovals].every(count)||
     s.eligibleForLoyaltyTier+s.returnStartReview>register.registered||
     (s.planStatus==='MANAGEMENT_REVIEW_REQUIRED')!==s.reviewRequired)
    return 'Unavailable — current Driver totals and latest Loyalty role review are not reconciled.';
  const pending=s.reviewRequired||s.remainingRoleAdditions||s.remainingRoleRemovals||s.returnStartReview||register.missing;
  const checkedAt=Math.floor(Date.parse(register.sourceAt)/1000);
  return 'Eligible for a tier **'+s.eligibleForLoyaltyTier+'** · Return evidence review **'+s.returnStartReview+'**\n'+
    'Remaining role changes: +**'+s.remainingRoleAdditions+'** / −**'+s.remainingRoleRemovals+'**'+
    (pending?' · Review required.':' · No pending changes in this observation.')+'\n'+
    'Latest '+(s.mode==='dry-run'?'read-only plan':'authorized run')+' <t:'+checkedAt+':R>. Details in the restricted Loyalty review; no role changes here.';
}
function renderDriverAward(catalog,now){
  if(!catalog)return 'Unavailable — award catalog not verified.';
  try{
    const review=monthlyAwardsReview(previousClosedUtcMonth(new Date(now)),catalog);
    const driver=review.awards.find(row=>row.id==='driver-of-the-month');
    if(driver?.name!=='Driver of the Month'||driver.status!=='HUMAN_REVIEW_PENDING')throw Error('Driver award unverified');
    return '**Driver of the Month** · '+review.month+' UTC\nVerified contributions and engagement; manual nominations, evidence review and CEO approval. No mileage requirement or automatic winner.';
  }catch{return 'Unavailable — award catalog not verified.';}
}
function buildDiscordDriver(data,now){
  return {title:'🚛 Kings Driver Leadership Dashboard',
    description:'Discord membership and original registration only. No platform or inactivity monitoring.',
    color:KINGS_BLUE,fields:[
      field('🔵 Current Drivers',discordManagementOverview(data,now)),
      field('🎯 Register Review',consolidatedRegistration(data.driver?.registrationComparison,discordManagementView(data,now))||'Unavailable — current verified register comparison missing or stale. HR / Management review required; no joining date inferred.'),
      field('📅 Original Membership Duration',originalMembershipDuration(data,now)),
      field('🏅 Loyalty — Role Review',driverLoyaltyOverview(data,now)),
      field('👑 Driver Awards — Manual Review',renderDriverAward(data.awardsCatalog,now)),
      field('📋 Member Updates & Support','Member changes: <#1494095653096128604>. Support and personnel decisions: HR / GalaxyBot tickets.')
    ],footer:{text:'Kings Logistics • Driver Leadership • Advisory only'},timestamp:nowISO()};
}
function buildDiscordHr(data,now,recruiting){
  const view=discordManagementView(data,now);
  const register=view?{status:view.missing?'incomplete':'complete',registered:view.registered,activeDrivers:view.drivers,missing:view.missing,sourceAt:new Date(view.at).toISOString()}:{status:'unavailable'};
  return {title:'👥 Kings HR Leadership Dashboard',
    description:'Discord-only membership. GalaxyBot HR tickets and authorized human decisions; no reply, reaction or command is required here.',
    color:KINGS_BLUE,fields:[
      field('🔵 Discord Driver & HR Overview',discordManagementOverview(data,now)),
      field('🗂️ Kings Driver Registration — HR Review',driverRegisterOverview(register)+
        ' Original Kings dates and rejoin decisions require human Management confirmation.'),
      field('🟣 Last Completed Week — HR evidence',renderPrivateRecruitingWeek(recruiting,now)),
      field('📋 Confirmed Recruiting — HR Only',renderPrivateRecruiting(recruiting))
    ],footer:{text:'Kings Logistics • HR Leadership • Information only'},timestamp:nowISO()};
}
function buildDriver(data, now = Date.now()) {
  if(hasDiscordDriverSource(data))return buildDiscordDriver(data,now);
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
  const register = assessHrDriverRegistration(data.driverLoyaltySummary,now);
  const t = s.tenure || {};
  const activity = s.activity || {};
  const safeActivityCount = key => Number.isSafeInteger(activity[key]) &&
    activity[key] >= 0 ? activity[key] : 'Unavailable';
  const live =
    `VTC Drivers **${s.currentDrivers ?? current.length}** • Online **${verifiedLiveOnline(s, now)}** • Grace **${s.activity?.grace ?? 0}** • LOA **${s.activity?.approvedLeave ?? 0}**\n` +
    `Activity: Active **${s.activity?.active ?? 0}** • Info **${s.activity?.info7Days ?? 0}** • Attention **${s.activity?.attention14Days ?? 0}** • HR Review **${s.activity?.hrReview30Days ?? 0}**\n` +
    `Activity data are advisory and use the last verified observations.\n` + driverRegisterOverview(register);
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
    description: 'One fixed Driver dashboard. Driver totals cover the full TruckersMP VTC roster; verified Discord Kings Driver registration is a separate count. Live online status is shown only when verified.',
    color: KINGS_BLUE,
    fields: [
      field('🔵 Live Overview',live),
      field('🎯 Next Driver Review',
        'Attention **'+safeActivityCount('attention14Days')+'** • HR review **'+
        safeActivityCount('hrReview30Days')+'** • Approved LOA **'+
        safeActivityCount('approvedLeave')+'**. Review only current trusted private Driver records; no automated decisions.'),
      field('🟢 Last 24 Hours',daily),
      field('🟣 Last Completed Week — VTC Archive',historicalVtcPeriod(w,weekly)),
      field('👑 Last Completed Month — VTC Archive',historicalVtcPeriod(m,monthly))
    ],
    footer: { text: 'Kings Logistics • Driver Leadership • Advisory only' },
    timestamp: nowISO()
  };
}

// The attribution projection is in-memory only, never included in the shared
// dashboard data or Management/Driver/Staff/Event embeds.
function validatedRecruitingEntries(period){
  if(period?.authority!=='confirmed-records-only'||!(period.byRecruiter instanceof Map))
    throw Error('Unverified recruiting projection');
  for(const key of ['firstAdmissions','returns','conflictingTickets','conflictingFirstIdentities',
    'unattributedFirst','unverifiedFirstMembership','unverifiedReturnMembership','conflictingReturns'])
    if(!Number.isSafeInteger(period[key])||period[key]<0)throw Error('Invalid recruiting evidence count');
  const entries=[...period.byRecruiter].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
  for(const [id,count] of entries)
    if(!/^\d{17,20}$/.test(id)||!Number.isSafeInteger(count)||count<1)throw Error('Invalid recruiter attribution');
  if(entries.reduce((sum,[,count])=>sum+count,0)!==period.firstAdmissions)
    throw Error('Recruitment totals do not reconcile');
  return entries;
}
// The weekly view is an aggregate of the same protected, reconciled HR evidence;
// never an award leaderboard, role-derived admission count, or separate post.
function renderPrivateRecruitingWeek(recruiting,now){
  if(!recruiting?.week)return 'Unavailable — confirmed private HR weekly source not verified.';
  const checkedAt=new Date(recruiting.checkedAt||'');
  if(!Number.isFinite(checkedAt.getTime())||!Number.isFinite(now)||
    checkedAt.getTime()>now+5*60000||now-checkedAt.getTime()>30*60000)
    return 'Unavailable — private HR weekly source is stale or unverified.';
  const week=recruiting.week,window=lastCompletedUtcRecruitingWeek(checkedAt);
  if(week.period!==window.from)throw Error('Private HR weekly period does not reconcile');
  validatedRecruitingEntries(week);
  const pendingFirst=week.unattributedFirst+week.unverifiedFirstMembership;
  const pendingReturns=week.unverifiedReturnMembership+week.conflictingReturns;
  return '**'+window.from+' – '+window.lastDay+' UTC** — Confirmed first admissions **'+week.firstAdmissions+
    '** · Confirmed returns (separate) **'+week.returns+'**\n'+
    'Pending evidence review: first **'+pendingFirst+'** / returns **'+pendingReturns+'**.\n'+
    'Source-wide conflicts: **'+week.conflictingTickets+'** tickets / **'+week.conflictingFirstIdentities+'** first identities.\n'+
    'Confirmed HR records + original register only; historical coverage not guaranteed. No automatic decision or award.';
}
function renderPrivateRecruiting(recruiting){
  if(!recruiting)return 'Unavailable — confirmed private HR source has not been verified.';
  const lines=[];
  let closedEntries=[];
  for(const period of [recruiting.current,recruiting.closed]){
    const entries=validatedRecruitingEntries(period);
    if(period===recruiting.closed)closedEntries=entries;
    const rows=entries.slice(0,6).map(([id,count])=>'<@'+id+'> **'+count+'**');
    lines.push('**'+period.period+' UTC** — First admissions **'+period.firstAdmissions+
      '** · Returns (separate) **'+period.returns+'**'+
      (rows.length?'\n'+rows.join(' · '):'\nNo confirmed recruiter attribution.')+
      (entries.length>rows.length?' · +'+(entries.length-rows.length)+' other recruiters':''));
    const pending=period.unverifiedFirstMembership+period.unattributedFirst+
      period.unverifiedReturnMembership+period.conflictingReturns;
    if(pending)lines.push('Pending evidence review: first '+(period.unverifiedFirstMembership+period.unattributedFirst)+
      ' / returns '+(period.unverifiedReturnMembership+period.conflictingReturns)+'.');
  }
  const closed=recruiting.closed;
  const leaders=closedEntries.filter(([,count])=>count===closedEntries[0]?.[1]);
  const blocked=closed.conflictingTickets||closed.conflictingFirstIdentities||
    closed.unverifiedFirstMembership||closed.unattributedFirst;
  lines.push('**Recruiter of the Month (closed)** — '+(blocked?'Evidence conflict / missing proof; review required.':
    leaders.length===0?'No confirmed candidate.':leaders.length>1?'Tie: '+leaders.length+' leading recruiters; CEO review.':
    'One leading candidate; CEO review required.'));
  lines.push('Source conflicts: '+closed.conflictingTickets+' tickets / '+closed.conflictingFirstIdentities+
    ' first identities. HR evidence + original register; historic coverage not guaranteed. Returns excluded; no automatic award.');
  const result=lines.join('\n');
  if(result.length>1024)throw Error('Recruitment embed field budget exceeded');
  return result;
}

function buildHr(data, now = Date.now(), recruiting=null) {
  if(hasDiscordDriverSource(data))return buildDiscordHr(data,now,recruiting);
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
  const registerStatus = driverRegisterOverview(register) + ((register.status==='complete'||register.status==='incomplete')
    ? ' Original Kings dates and rejoin decisions require human Management confirmation.'
    : ' Do not infer a joining date or treat missing data as zero. Consult the private Driver Leadership register queue.');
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
      field('📋 Confirmed Recruiting — HR Only', renderPrivateRecruiting(recruiting)),
      field('🟢 Last 24 Hours', `New HR Reviews **${hrStarted24.length}** • LOA approved **${loa24.length}**`),
      field('🟣 Last Completed Week — VTC Archive', historicalVtcPeriod(w,w ? `${fmtKey(w.key)} • Drivers **${w.currentDrivers}** • Joined **${w.joined}** • Left **${w.left}** • Net **${signed(w.netGrowth)}** • HR Reviews **${w.hrReviews30d ?? 0}**` : '')),
      field('👑 Last Completed Month — VTC Archive', historicalVtcPeriod(m,m ? `${fmtKey(m.key)} • Start **${m.startDrivers}** → End **${m.endDrivers}** • Joined **${m.joined}** • Left **${m.left}** • Retention **${pct(m.retention)}**` : ''))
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
  return buildEventEmbed(data.eventReports,DRIVER_STATE_KEY,now,data.eventLivePlanning);
}

function buildManagement(data, driverEmbed, hrEmbed, staffEmbed, eventEmbed, now = Date.now()) {
  const dw = latest(data.managementWeekly.publishedWeeks);
  const mm = latest(data.managementMonthly.monthlyReports);
  const ds = data.driverSummary;
  const ss = data.staffSummary;
  const staffProjection=coordinatedStaffProjection(data.staffLiveOverview,data.staffDiscordSummary,now);
  const discordStaff=staffProjection.current;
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
  const discordOnly=hasDiscordDriverSource(data);
  const discordDriver=discordOnly?discordManagementView(data,now):null;
  const staffStats=staffProjection.statistics;
  const driverPeriods=discordOnly?driverObservedPeriods(data.driverHistory,now):null;
  const eventPeriods=discordOnly?eventPeriodDashboard(data.eventReports,now):null;
  const attention = (discordOnly?0:ds.activity?.attention14Days || 0) + (discordOnly?0:ds.activity?.hrReview30Days || 0) + eventNeeds + eventReady;
  return {
    title: '👑 Kings Management Leadership Dashboard',
    description: discordOnly?'Driver membership uses Discord only; Staff and Event sources remain separately labelled. Staff uses verified Discord role observations. Review details in the responsible department.':`One fixed Management dashboard. Drivers count the full TruckersMP VTC roster; Staff history uses VTC Staff classification. Discord role-member counts are separate. Current attention indicators: **${attention}** (Event attention excluded if source unavailable).`,
    color: KINGS_BLUE,
    fields: [
      field('🎯 Management — Next Review',
        discordOnly?'Driver registration review: '+(discordDriver?discordDriver.missing:'Unavailable')+' • Event action flags: '+(eventSource?eventReady+eventNeeds:'Unavailable')+'. Human decisions only.': 'Driver attention **'+(ds.activity?.attention14Days ?? 'Unavailable')+
        '** • HR activity review **'+(ds.activity?.hrReview30Days ?? 'Unavailable')+'** • Event action flags **'+
        (eventSource ? eventReady+eventNeeds : 'Unavailable')+'**. '+
        'Event counts require source reconciliation; no automatic personnel decisions or Event approvals.'),
      discordOnly?field('🚛 Discord Drivers — Live',discordManagementOverview(data,now)):field('🚛 VTC Drivers — Live', `VTC Drivers **${ds.currentDrivers ?? 0}** • Online **${verifiedLiveOnline(ds)}** • Info **${ds.activity?.info7Days ?? 0}** • Attention **${ds.activity?.attention14Days ?? 0}** • HR Review **${ds.activity?.hrReview30Days ?? 0}**`),
      field('👥 HR — Live', discordOnly?'Probation handling: HR tickets only. Confirmed recruiting and closed-month evidence: private HR Leadership only. No HR admissions inferred from role observations.':`Probation handling: HR tickets only • Active LOA **${(data.loa.leaves || []).filter(l=>leaveStatus(l)==='active').length}**`),
      field('🛡️ Discord Staff — Current Roles', discordStaff?'Discord hierarchy Staff **'+discordStaff.count+'** · '+(staffProjection.matched?'Statistics source <t:'+Math.floor(Date.parse(staffProjection.observation.observedAt)/1000)+':R>.':'separate verified snapshot <t:'+Math.floor(Date.parse(discordStaff.observedAt)/1000)+':R>; matching refresh pending.'):'Unavailable — Discord role source not fresh and verified.'),
      discordOnly?field('🛡️ Discord Staff — Observed Changes (UTC Today)',renderStaffPeriod(staffStats?.periods.today)):field('🛡️ VTC Staff Classification', `VTC-classified Staff **${ss.currentStaff ?? 0}** • 30d joined **${ss.changesLast30Days?.joinedStaff ?? 0}** • role changes **${ss.changesLast30Days?.roleChanges ?? 0}** • left **${ss.changesLast30Days?.leftStaff ?? 0}**`),
      ...(!discordOnly?[
      field('🧾 Event History — Evidence Gaps', eventSource
        ? `Historical outcomes unclear **${eventSource.historyPastCenterOutcomeUnresolved}** · frozen Legacy claims needing original records **${eventSource.historyLegacyEvidencePending}** · future Legacy dated holds to review **${eventSource.historyFutureLegacyHoldReview}**. Priority month: ${historyAgendaSummary}. No original Staff decisions independently verified.`
        : 'Unavailable — missing fresh original Event source evidence. Never infer capacity release.'),
      field('📊 Event Capacity — Source Review', eventSource
        ? `3 total/day · Partner 30/month · External 30/month · Kings uncapped monthly. Source conflicts: days >3 **${eventSource.futureDaysOverDailyLimit}** · Partner months >30 **${eventSource.futurePartnerMonthsOver30}** · External months >30 **${eventSource.futureExternalMonthsOver30}** · UTC days <2h apart **${eventSource.futureDaysWithShortDepartureGap}**. Review only, no free slots certified.`
        : 'Unavailable — no verified fresh 12-month capacity review; free capacity cannot be inferred.'),
      ]:[]),
      field('📅 Events — Live', eventSource ? `Reconciled source: Tracked **${eventSource.tracked}** • Source Scheduled **${eventSource.scheduled}** • Ready **${eventReady}** • Needs Info **${eventNeeds}** (advisory, not approval)` : 'Unavailable — no recent reconciled Event source; historical state is not a verified zero.'),
      ...(discordOnly?[field('📌 Event follow-up',eventSource?'History checks, capacity warnings and invitations: see Event Leadership. Authorized review in Event Operations.':'Event source unavailable; see Event Leadership before decisions.')]:[
      field('✉️ Event Invitations — Source Review', invitationSource ? `Documented unique VTC invitations **${invitationSource.invitedVtcs}** • convoy threads **${invitationSource.convoyThreads}** • duplicate replies **${invitationSource.duplicateVtcReplies}** • malformed replies **${invitationSource.malformedReplies}** • Forum lifecycle tags **${invitationSource.tagSchemaVerified?'schema matched':'UNVERIFIED'}** (recorded claims, NOT confirmed attendance)` : 'Unavailable — no verified recent read-only Invitation Tracker scan.'),
      field('🛠️ Event Operations — Staff Review', `Convoy/Calendar source: **${operations.eventSource}** · Invitation source: **${operations.invitationSource}**. Suggested next Staff review: **${nextOperationsReview?.priority||'NONE'}** · ${nextOperationsReview?WORK_LABELS[nextOperationsReview.code]:'No current source-review items'}. Manual checks recorded: **${manualProgress.valid?manualProgress.staffChecksRecorded:'Unavailable'}**; source conflicts remain advisory. Open private Event Leadership dashboard; no auto invitations, approvals or rebookings.`),
      ]),
      ...(discordOnly?[
      field('🟣 Last Completed Week — Driver role observations',driverPeriods.week),
      field('👑 Last Completed Month — Driver role observations',driverPeriods.month),
      field('🟣 Last Completed Week — Event source',eventPeriods?.week||'Unavailable — current durable Event period evidence missing or stale.'),
      field('👑 Last Completed Month — Event source',eventPeriods?.month||'Unavailable — current durable Event period evidence missing or stale.')
      ]:[]),
      discordOnly?field('🟣 Last Completed Week — Discord Staff',renderStaffPeriod(staffStats?.periods.week)):field('🟣 Last Completed Week', dw ? `${fmtKey(dw.key)} • Drivers **${dw.members}** • Joined **${dw.joined}** • Left **${dw.left}** • Net **${signed(dw.netGrowth)}** • VTC-classified Staff **${dw.currentStaff ?? 'Unavailable'}** • Active Event Threads **${dw.activeEventThreads ?? 0}** • Weekly Peak **${dw.weeklyPeak ?? 0}**` : 'No completed Management weekly report yet.'),
      discordOnly?field('👑 Last Completed Month — Discord Staff',renderStaffPeriod(staffStats?.periods.month)):field('👑 Last Completed Month', mm ? `${fmtKey(mm.key)} • Drivers **${mm.drivers}** • Driver Net **${signed(mm.driverNetGrowth)}** • VTC-classified Staff **${mm.staff}** • VTC Staff Net **${signed(mm.staffNetGrowth)}** • Open Reviews **${mm.openReviews}** • Event Issues **${mm.eventIssues}**` : 'No completed Management monthly report yet.')
    ],
    footer: { text: 'Kings Logistics • Management Control • One-message dashboard' },
    timestamp: nowISO()
  };
}

const {createDiscordGet}=require('./kings-discord-read');
let leadershipGet;
async function discord(pathname, options = {}) {
  if(!options.method||options.method==='GET'){
    leadershipGet??=createDiscordGet({token:DISCORD_BOT_TOKEN,userAgent:'Kings Consolidated Leadership Dashboard/1.0'});
    return leadershipGet(pathname);
  }
  let lastError;
  const attempts=options.method==='POST'?1:3;
  for (let attempt = 1; attempt <= attempts; attempt++) {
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
      if (attempt < attempts) await new Promise((r) => setTimeout(r, attempt * 1200));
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
        'Check original records and report findings through the established Event workflow. Only authorized reviewers use the separate protected review overview.'),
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
// CEO-authorized exact retirement of the redundant static Quick Guide. The
// stored pointer is retained as historical evidence: no discovery, recreation
// or other message cleanup. One deletion at most; ambiguous response is GET-checked.
async function eventGuideRetirementRequest(method,route){
  const response=await fetch(API+route,{method,headers:{Authorization:'Bot '+DISCORD_BOT_TOKEN},signal:AbortSignal.timeout(15000)});
  let body=null;try{body=await response.json();}catch{}
  return {status:response.status,body};
}
async function retireEventGuide(state,botId,combined,request=eventGuideRetirementRequest){
  const channelId=CHANNELS.event,id=state.eventGuideMessageId,current=state.messageIds.event;
  if(![id,current,botId].every(value=>/^\d{17,22}$/.test(String(value||'')))||
    Object.values(state.messageIds).some(value=>String(value)===String(id)))
    throw Error('Event guide pointer unverified');
  const route=mid=>'/channels/'+channelId+'/messages/'+mid;
  const verifyCurrent=async()=>{
    const r=await request('GET',route(current)),m=r.body;
    if(r.status!==200||m?.id!==current||m.channel_id!==channelId||m.author?.id!==botId||m.webhook_id||m.embeds?.length!==1||
       !eventGuideMatches(m,combined)||Date.parse(m.embeds[0].timestamp)!==Date.parse(combined.timestamp))
      throw Error('Combined Event dashboard readback unverified; guide kept.');
  };
  await verifyCurrent();
  const gone=r=>r?.status===404&&r.body?.code===10008;
  const old=await request('GET',route(id));
  if(gone(old))return 'already-absent';
  if(old.status!==200||old.body?.id!==id||!isOwnedEventGuide(old.body,botId,channelId)||old.body.webhook_id||
     old.body.attachments?.length||old.body.components?.length||String(old.body.content||'').trim()||!eventGuideMatches(old.body,buildEventGuide()))
    throw Error('Event guide identity or content unverified; guide kept.');
  try{await request('DELETE',route(id));}catch{}
  if(!gone(await request('GET',route(id))))throw Error('Event guide retirement not confirmed; no second DELETE.');
  await verifyCurrent();
  return 'removed';
}

// Driver, HR, Staff, Event and Management each own one existing message. Never create a replacement
// or delete messages when the saved message identity cannot be verified.
async function syncFixedLeadershipDashboard(state,botId,embed,key){
  if(!['driver','staff','management','event','hr'].includes(key))throw Error('Fixed Leadership scope unverified');
  const id=state.messageIds[key],channel=CHANNELS[key];
  if(!/^\d{17,22}$/.test(String(id||'')))throw Error('Fixed Leadership dashboard pointer unavailable');
  const route='/channels/'+channel+'/messages/'+id;
  const owned=m=>String(m?.id)===String(id)&&String(m.channel_id)===String(channel)&&
    String(m.author?.id)===String(botId)&&!m.webhook_id&&m.embeds?.length===1&&m.embeds[0].title===embed.title;
  if(!owned(await discord(route)))throw Error('Fixed Leadership dashboard identity unverified');
  await discord(route,{method:'PATCH',body:{embeds:[embed],allowed_mentions:{parse:[]}}});
  const actual=await discord(route);
  if(!owned(actual)||!eventGuideMatches(actual,embed)||
    Date.parse(actual.embeds[0].timestamp)!==Date.parse(embed.timestamp))
    throw Error('Fixed Leadership dashboard delivery unverified');
  return id;
}
async function syncFixedStaffDashboard(state,botId,embed){
  return syncFixedLeadershipDashboard(state,botId,embed,'staff');
}

// Keep independent permission boundaries independent: an operational-channel
// denial must not freeze the already-authorized restricted review message.
// Both publishers must prove their own access and exact owner-message delivery.
function eventTeamAccessDiagnostic(access){
  const statuses=new Set(['review','unavailable','ambiguous-role','matches-observed-policy','missing-channel','ambiguous-channel']);
  const status=statuses.has(access?.status)?access.status:'unavailable';
  const names=['explicitOtherGrants','unexpectedHumanViewers','unexpectedBotViewers','eligibleWithoutAccess','adminBypassHuman'];
  return 'status='+status+names.map(key=>' '+key+'='+
    (Number.isSafeInteger(access?.[key])&&access[key]>=0?access[key]:'unknown')).join('')+' '+renderEventViewRepair(access);
}
async function publishScopedEvent({inspectTeam,publishTeam,publishPrivate,log=console.log}){
  let eventPublished=false,privateReviewPublished=false;
  let access;
  try{access=await inspectTeam();}catch{access=null;}
  if(eventLeadershipPublicationAllowed(access)){
    try{
      await publishTeam();
      eventPublished=true;
      log('Event team dashboard updated; no private review codes in team projection.');
    }catch{log('EVENT_TEAM_READBACK_UNVERIFIED; no replacement or cleanup.');}
  }else{
    log('EVENT_TEAM_PUBLICATION_BLOCKED: channel access not verified; no Event team message writes. '+eventTeamAccessDiagnostic(access));
  }
  try{
    privateReviewPublished=(await publishPrivate())===true;
    log(privateReviewPublished?'EVENT_PRIVATE_REVIEW_STORED_READBACK_VERIFIED':'EVENT_PRIVATE_REVIEW_ACCESS_BLOCKED');
  }catch{log('EVENT_PRIVATE_REVIEW_UNVERIFIED; private details withheld.');}
  return {eventPublished,privateReviewPublished};
}

// The exact destination must be the same strict HR source. No replacement,
 // cleanup or cross-channel delivery is permitted, even on source failure.
async function publishPrivateHr({channelId,botId,audit=auditHrDecisions,publish,log=console.log}){
  if(!channelId||channelId!==CHANNELS.hr){
    log('HR_RECRUITING_PUBLICATION_BLOCKED: source configuration unavailable or mismatched.');
    return false;
  }
  try{
    let delivered=false;
    const result=await audit({channelId,privateRecruitingSink:async projection=>{
      if(projection.sourceChannelId!==channelId||projection.botId!==botId)
        throw Error('Private HR destination or owner mismatch');
      await publish(projection);
      delivered=true;
    }});
    if(!delivered||result.status==='not-configured')throw Error('Missing private HR projection');
    log('HR_RECRUITING_READBACK_VERIFIED: existing private HR message updated.');
    return true;
  }catch{
    log('HR_RECRUITING_PUBLICATION_BLOCKED: source or exact message delivery unverified.');
    return false;
  }
}

// Only the trusted Staff overview completion can select the personnel refresh.
// Existing fixed Driver/HR/Management messages are edited; Event messages, the
// old Staff pointer, and all historical messages are left untouched.
async function publishPersonnelRefresh({data,state,botId,now=Date.now(),publish=syncFixedLeadershipDashboard,
  publishHr=publishPrivateHr,log=console.log}){
  const projection=coordinatedStaffProjection(data.staffLiveOverview,data.staffDiscordSummary,now);
  const results={driver:false,hr:false,management:false,staffCoordinated:projection.matched,driverSource:!!discordManagementView(data,now)};
  try{
    await publish(state,botId,buildDriver(data,now),'driver');
    results.driver=true;
    if(consolidatedRegistration(data.driver?.registrationComparison,discordManagementView(data,now)))log('DRIVER_CONSOLIDATED_REGISTRATION_READBACK_VERIFIED');
  }catch{log('PERSONNEL_DRIVER_READBACK_UNVERIFIED');}
  try{
    results.hr=await publishHr({channelId:process.env.KINGS_HR_DECISIONS_CHANNEL_ID,botId,
      publish:recruiting=>publish(state,botId,buildHr(data,now,recruiting),'hr')})===true;
  }catch{log('PERSONNEL_HR_READBACK_UNVERIFIED');}
  try{
    await publish(state,botId,buildManagement(data,null,null,null,null,now),'management');
    results.management=true;
  }catch{log('PERSONNEL_MANAGEMENT_READBACK_UNVERIFIED');}
  log('Personnel refresh: Driver='+results.driver+' HR='+results.hr+' Management='+results.management+' StaffGeneration='+results.staffCoordinated+' DriverSource='+results.driverSource);
  return results;
}
function requireFreshStaffOverviewRun(data,startedAt,now=Date.now()){
  const start=Date.parse(startedAt||''),overviewAt=Date.parse(data.staffLiveOverview?.updatedAt||'');
  if(!Number.isFinite(start)||start>now||!Number.isFinite(overviewAt)||overviewAt<start||overviewAt>now||now-overviewAt>45*60000)
    throw Error('Trusted upstream Staff overview execution was not confirmed in persisted state.');
}

// A successful live Convoy run refreshes ONLY the fixed operational Event
// message. The same workflow concurrency serializes this with full refreshes.
async function publishEventLive({state,botId,live,runId,now=Date.now(),readReports=readPrivateEventReports,
  inspect=inspectEventLeadershipAccess,publish=syncFixedLeadershipDashboard}){
  if(!trustedLivePlanning(live,now)||live.runId!==runId)throw Error('Event live planning generation unavailable or superseded');
  const access=await inspect({get:discord,guildId:DISCORD_GUILD_ID,botId,channelId:CHANNELS.event,diagnoseEventTeam:true});
  if(!eventLeadershipPublicationAllowed(access))throw Error('Event live operational access not verified');
  if(!trustedLivePlanning(live,now))throw Error('Event live planning generation stale');
  const embed=buildEventEmbed(readReports(),DRIVER_STATE_KEY,now,live);
  // No replacement message, private review write, guide sync, or pointer write.
  await publish(state,botId,embed,'event');
  console.log('EVENT_LIVE_PLANNING_STORED_READBACK_VERIFIED: shared Convoy generation; fixed operational message only.');
  if(live.version===3)console.log(live.invitation?(live.invitation.observation.tagSchemaVerified?
    'EVENT_LIVE_INVITATION_STORED_READBACK_VERIFIED':'EVENT_LIVE_INVITATION_TAGS_UNVERIFIED_READBACK'):
    'EVENT_LIVE_INVITATION_UNAVAILABLE_READBACK_VERIFIED');
}
async function main() {
  const scope=process.env.KINGS_LEADERSHIP_REFRESH_SCOPE||'full';
  if(!['full','personnel','event-live'].includes(scope))throw Error('Leadership refresh scope invalid');
  if(scope==='event-live'){
    const self=await discord('/users/@me');
    if(!/^\d{17,22}$/.test(String(self?.id||''))||self.bot!==true)throw Error('Event live bot identity unverified');
    await publishEventLive({state:dashboardState(),botId:self.id,live:readLive(DRIVER_STATE_KEY),
      runId:process.env.KINGS_CONVOY_LIVE_RUN_ID});
    return;
  }
  const data = loadAll();
  if(!hasDiscordDriverSource(data))throw Error('Discord Driver membership source not established; legacy personnel views remain retired.');
  if(scope==='personnel')requireFreshStaffOverviewRun(data,process.env.KINGS_STAFF_OVERVIEW_RUN_STARTED_AT);
  const state = dashboardState();
  const originalIds = JSON.stringify([state.messageIds,state.eventGuideMessageId,state.eventOperationsPointer]);
  const self = await discord('/users/@me');
  if (!self?.id) throw new Error('Cannot verify Kings Bot identity; refusing cleanup.');
  if(scope==='personnel'){
    const results=await publishPersonnelRefresh({data,state,botId:self.id});
    if(!Object.values(results).every(Boolean))throw Error('Personnel refresh incomplete; no coordinated success claimed.');
    return;
  }

  const dashboards = {
    driver: buildDriver(data),
    hr: buildHr(data),
    event: buildEvent(data)
  };
  dashboards.management = buildManagement(data, dashboards.driver, dashboards.hr, null, dashboards.event);
  // The separately verified fixed Staff Live Role Overview now owns all Staff
  // projection delivery. Preserve the old pointer solely for historical review.
  console.log('Staff dashboard publication owned by Staff Leadership Live Overview; legacy Staff message not updated.');

  let eventPublished=false,privateReviewPublished=false,hrPublished=false;
  for (const key of ['driver','hr','event','management']) {
    if(key==='hr'){
      hrPublished=await publishPrivateHr({channelId:process.env.KINGS_HR_DECISIONS_CHANNEL_ID,botId:self.id,
        publish:projection=>syncFixedLeadershipDashboard(state,self.id,buildHr(data,Date.now(),projection),'hr')});
      continue;
    }
    if(key==='event'){
      ({eventPublished,privateReviewPublished}=await publishScopedEvent({
        inspectTeam:()=>inspectEventLeadershipAccess({get:discord,guildId:DISCORD_GUILD_ID,botId:self.id,channelId:CHANNELS.event,diagnoseEventTeam:true}),
        publishTeam:async()=>{
          await syncFixedLeadershipDashboard(state,self.id,dashboards.event,'event');
          const retirement=await retireEventGuide(state,self.id,dashboards.event);
          console.log('EVENT_QUICK_GUIDE_RETIREMENT_VERIFIED: '+retirement+'; combined existing dashboard verified; no other message touched.');
        },
        publishPrivate:async()=>{
          const result=await syncPrivateReview({get:discord,guildId:DISCORD_GUILD_ID,botId:self.id,
            channelId:process.env.KINGS_EVENT_REVIEW_DISCORD_CHANNEL_ID,
            roleSecret:process.env.KINGS_EVENT_REVIEW_DISCORD_ROLE_IDS,
            token:DISCORD_BOT_TOKEN,secret:DRIVER_STATE_KEY,pointer:state.eventOperationsPointer,
            embed:buildEventPrivateReviewEmbed(data.eventReports,DRIVER_STATE_KEY)});
          if(result.status!=='verified')return false;
          state.eventOperationsPointer=result.pointer;
          return true;
        }
      }));
      continue;
    }
    // Driver and Management use the same fixed-message delivery in full
    // and personnel-only runs. Never recreate or sweep historical messages.
    await syncFixedLeadershipDashboard(state,self.id,dashboards[key],key);
    if(key==='driver'&&consolidatedRegistration(data.driver?.registrationComparison,discordManagementView(data,Date.now())))console.log('DRIVER_CONSOLIDATED_REGISTRATION_READBACK_VERIFIED');
    console.log(key+': updated existing owned message; exact Discord embed readback verified; no replacement or cleanup.');
  }

  // Persist stable message IDs only when they change. Updating a heartbeat on
  // every run causes harmless simultaneous dashboard refreshes to conflict.
  if (JSON.stringify([state.messageIds,state.eventGuideMessageId,state.eventOperationsPointer]) !== originalIds) {
    state.updatedAt = nowISO();
    writeJson(FILES.dashboardState, state);
  }
  if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,
    'event_access='+(eventPublished?'verified':'blocked')+'\nprivate_review_access='+(privateReviewPublished?'verified':'blocked')+'\nhr_access='+(hrPublished?'verified':'blocked')+'\n');
  else if(!eventPublished||!privateReviewPublished||!hrPublished)process.exitCode=1;
  console.log('Leadership scoped publications finished; pending access is not a successful delivery.');
}

main().catch((error) => {
  console.error('Kings consolidated Leadership dashboard failed:', error.message);
  process.exit(1);
});

