// Kings Driver Loyalty — private Kings joining-date register + verified Kings Driver role.
// Never match by TruckersMP nickname or modify Kings membership/Staff roles.
require('./kings-branding').installDiscordBranding();
const fs = require('fs');
const path = require('path');
const { loadRegister } = require('./driver-loyalty-register');
const {readCompleteGuildMembers}=require('./kings-discord-member-pagination');
const { activeDriverSourceCoverage } = require('./kings-data-sources');
const { resolveDriverMembershipRoles } = require('./driver-welcome-register-review');
const { publishPrivateLoyaltyReview } = require('./driver-loyalty-review');
const { readReturnSnapshot }=require('./driver-loyalty-return-sync');

const DISCORD_BOT_TOKEN = process.env.DISCORD_BOT_TOKEN || null;
const DISCORD_GUILD_ID = process.env.DISCORD_GUILD_ID || '1114967437788577792';
const SYNC_MODE = String(process.env.DRIVER_LOYALTY_ROLE_MODE || 'dry-run').trim().toLowerCase();
const SUMMARY_FILE = path.join(__dirname, 'data', 'driver-loyalty-roles-summary.json');
const DISCORD_API = 'https://discord.com/api/v10';
const MANAGE_ROLES = 1n << 28n;
const ADMINISTRATOR = 1n << 3n;
const MAX_ROLE_REMOVALS_PER_RUN = 5;
const BATCH_REQUESTED = process.env.DRIVER_LOYALTY_BATCH_APPROVAL === 'confirmed';
const BATCH_PREFLIGHT = process.env.DRIVER_LOYALTY_BATCH_PREFLIGHT === 'confirmed';
const UMBRELLA_LABEL = 'Driver Loyalty';
const TIERS = [
  { id: '1m', label: '1 Month with Kings', months: 1 },
  { id: '3m', label: '3 Months with Kings', months: 3 },
  { id: '6m', label: '6 Months with Kings', months: 6 },
  { id: '1y', label: '1 Year with Kings', years: 1 },
  { id: '2y', label: '2 Years with Kings', years: 2 },
  { id: '3y', label: '3 Years with Kings', years: 3 },
  { id: '4y', label: '4 Years with Kings', years: 4 },
  { id: '5y', label: '5 Years with Kings', years: 5 }
];

if (!['dry-run', 'live'].includes(SYNC_MODE)) {
  console.error('Invalid DRIVER_LOYALTY_ROLE_MODE: dry-run or live required.');
  process.exit(1);
}
if (!DISCORD_BOT_TOKEN) {
  console.error('DISCORD_BOT_TOKEN is missing.');
  process.exit(1);
}

function nowISO() { return new Date().toISOString(); }
function normalizeRoleName(name = '') {
  return String(name).normalize('NFKD').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}
function addMonthsUTC(date, months) {
  const result = new Date(date.getTime());
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const last = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, last));
  return result;
}
function addYearsUTC(date, years) {
  const year = date.getUTCFullYear() + years;
  const month = date.getUTCMonth();
  const day = Math.min(date.getUTCDate(), new Date(Date.UTC(year, month + 1, 0)).getUTCDate());
  return new Date(Date.UTC(year, month, day, date.getUTCHours(), date.getUTCMinutes(),
    date.getUTCSeconds(), date.getUTCMilliseconds()));
}
function desiredTier(joinedAt, tiers, now = new Date()) {
  if (!joinedAt) return null;
  let selected = null;
  for (const tier of tiers) {
    const earned = tier.months ? addMonthsUTC(joinedAt, tier.months) : addYearsUTC(joinedAt, tier.years);
    if (earned <= now) selected = tier;
  }
  return selected;
}
function matchingRoles(roles, name) {
  const wanted = normalizeRoleName(name);
  return roles.filter((role) => normalizeRoleName(role.name) === wanted);
}
function uniqueRole(roles, name) {
  const candidates = matchingRoles(roles, name);
  if (candidates.length !== 1) throw new Error(
    'Expected exactly one Discord role for ' + name + ', found ' + candidates.length);
  return candidates[0];
}
function resolveManagedRoles(roles) {
  // Same authoritative role contract used by Register, Driver Updates and Trial.
  const {driverRole:driver}=resolveDriverMembershipRoles(roles);
  const umbrella = uniqueRole(roles, UMBRELLA_LABEL);
  const tiers = TIERS.map((def) => ({ ...def, role: uniqueRole(roles, def.label) }));
  const all = [umbrella, ...tiers.map((tier) => tier.role)];
  const ids = all.map((role) => String(role.id));
  if (new Set([...ids, String(driver.id)]).size !== ids.length + 1) {
    throw new Error('Managed Loyalty roles and Kings Driver role must have distinct IDs.');
  }
  // Loyalty roles are cosmetic. Never distribute roles with administrator / role-management rights.
  for (const role of all) {
    let permissions;
    try { permissions = BigInt(String(role.permissions || '0')); }
    catch { throw new Error('Unparseable permissions for Loyalty role ' + role.name); }
    if (permissions !== 0n) {
      throw new Error('Loyalty role has dangerous permissions: ' + role.name +
        ' (Loyalty roles must be cosmetic with zero server permissions).');
    }
  }
  return { driver, umbrella, tiers, all, ids };
}
function planDiscordLoyalty(members, managed, now = new Date(), register = {enabled:false, records:new Map()}, options = {}) {
  if (!register?.enabled || !(register.records instanceof Map)) {
    throw new Error('Loyalty plan blocked: the private original Kings joining-date register is unavailable.');
  }
  if (!Array.isArray(members) || !members.length) throw new Error('Discord member roster is missing or empty.');
  const returnPlan=options.returnPlan;
  if(returnPlan&&(!(returnPlan.ready instanceof Map)||!(returnPlan.pending instanceof Set)))
    throw Error('Verified Loyalty return plan invalid.');
  const ids = new Set();
  const managedIds = new Set(managed.ids);
  const driverId = String(managed.driver.id);
  const changes = [];
  const stats = {
    guildMembers: members.length, currentDrivers: 0, eligibleForLoyaltyTier: 0,
    missingJoinDate: 0, excludedNonDrivers: 0, nonDriverCleanupCandidates: 0,
    roleAdditions: 0, roleRemovals: 0, alreadyCorrect: 0,
    registeredKingsDates: 0, unregisteredDrivers: 0,
    verifiedReturnStarts:0,returnStartReview:0
  };
  for (const member of members) {
    if (!member?.user?.id || !Array.isArray(member.roles)) {
      throw new Error('Incomplete Discord guild member response. Aborting role synchronization.');
    }
    const id = String(member.user.id);
    if (ids.has(id)) throw new Error('Duplicate Discord member ID in roster: ' + id);
    ids.add(id);
    if (member.user.bot) continue;

    const current = new Set(member.roles.map(String));
    const isDriver = current.has(driverId);
    const currentManaged = [...managedIds].filter((roleId) => current.has(roleId));
    let tier = null;
    let desired = [];

    if (!isDriver) {
      stats.excludedNonDrivers++;
      if (!currentManaged.length) continue;
      stats.nonDriverCleanupCandidates++;
      // Explicitly remove only Loyalty roles, never Driver/Staff/other Kings roles.
    } else {
      stats.currentDrivers++;
      // Once the private register exists, only explicitly recorded Drivers
      // are updated. Unregistered Drivers keep their current Loyalty roles
      // until Management records their original Kings joining date.
      if (!register.records.has(id)) {
        stats.unregisteredDrivers++;
        continue;
      }
      stats.registeredKingsDates++;
      // A pending or conflicting readmission retains existing cosmetic roles.
      // Original date remains the identity authority, not the current tenure.
      if(returnPlan?.pending.has(id)){stats.returnStartReview++;continue;}
      const returnStart=returnPlan?.ready.get(id);
      if(returnStart)stats.verifiedReturnStarts++;
      const joinedAt = returnStart||register.records.get(id);
      if (!joinedAt) {
        stats.missingJoinDate++;
        continue; // Never remove awards because Discord omitted a join date.
      }
      tier = desiredTier(joinedAt, managed.tiers, now);
      if (tier) {
        stats.eligibleForLoyaltyTier++;
        desired = [String(managed.umbrella.id), String(tier.role.id)];
      }
    }

    const desiredSet = new Set(desired);
    const add = desired.filter((roleId) => !current.has(roleId));
    const remove = currentManaged.filter((roleId) => !desiredSet.has(roleId));
    stats.roleAdditions += add.length;
    stats.roleRemovals += remove.length;
    if (!add.length && !remove.length) stats.alreadyCorrect++;
    else changes.push({
      member, userId: id, tier: tier?.id || null, isDriver, add, remove,
      ...(isDriver&&returnPlan?.ready.has(id)?{returnBased:true}:{})
    });
  }
  if (!stats.currentDrivers) throw new Error('Zero Kings Driver members found; refusing role changes.');
  // A read-only diagnostic may record the blocked aggregate plan. All other
  // callers, including every live path, retain the original hard cap.
  const reviewRequired = stats.roleRemovals > MAX_ROLE_REMOVALS_PER_RUN;
  if (reviewRequired && !(options.recordBlockedPreview === true && SYNC_MODE === 'dry-run') &&
      !(options.collectAuthorizedBatch === true && BATCH_REQUESTED && SYNC_MODE === 'live')) {
    throw new Error('Unusually large Loyalty role-removal plan (' +
      stats.roleRemovals + ' > ' + MAX_ROLE_REMOVALS_PER_RUN + '); manual review required.');
  }
  return { changes, stats, reviewRequired };
}
// Select whole member changes; never split a tier transition across batches.
function selectBoundedBatch(fullPlan, maxAdditions, maxRemovals) {
  if (!Number.isSafeInteger(maxAdditions) || maxAdditions < 0 ||
      !Number.isSafeInteger(maxRemovals) || maxRemovals < 0 ||
      fullPlan.stats.roleAdditions > maxAdditions || fullPlan.stats.roleRemovals > maxRemovals) {
    throw new Error('Current Loyalty plan exceeds explicitly approved aggregate totals; review required.');
  }
  const changes = [];
  let additions = 0, removals = 0;
  for (const change of fullPlan.changes) {
    if (change.remove.length > MAX_ROLE_REMOVALS_PER_RUN)
      throw new Error('Individual Loyalty change exceeds removal cap; private review required.');
    if (removals + change.remove.length > MAX_ROLE_REMOVALS_PER_RUN) continue;
    changes.push(change);
    additions += change.add.length;
    removals += change.remove.length;
  }
  return { changes, stats: {...fullPlan.stats, roleAdditions:additions, roleRemovals:removals},
    reviewRequired:false, remainingRoleAdditions:fullPlan.stats.roleAdditions-additions,
    remainingRoleRemovals:fullPlan.stats.roleRemovals-removals };
}
function managedRoleSet(member, managed) {
  if (!Array.isArray(member?.roles)) throw new Error('Loyalty member role readback unavailable.');
  return member.roles.map(String).filter(id=>managed.ids.includes(id)).sort().join(',');
}
async function applyVerifiedRolePlan(change, managed) {
  const before = await getGuildMemberOrNull(change.userId);
  if (!before || String(before.user?.id) !== String(change.userId) || before.user?.bot ||
      before.roles?.map(String).includes(String(managed.driver.id)) !== change.isDriver ||
      managedRoleSet(before, managed) !== managedRoleSet(change.member, managed))
    throw new Error('Loyalty member state changed since plan; stopping for fresh review.');
  const expected = new Set(before.roles.map(String).filter(id=>managed.ids.includes(id)));
  for (const id of change.add) expected.add(id);
  for (const id of change.remove) expected.delete(id);
  await applyRolePlan(change);
  const after = await getGuildMemberOrNull(change.userId);
  if (!after || String(after.user?.id) !== String(change.userId) ||
      after.roles?.map(String).includes(String(managed.driver.id)) !== change.isDriver ||
      managedRoleSet(after, managed) !== [...expected].sort().join(','))
    throw new Error('Loyalty role readback mismatch; stopping without claiming completion.');
}
// A manual live run must never fall back to Discord guild joined_at: it is
// NOT the original Kings joining date. Destructive tier changes additionally
// require a second explicit operator confirmation.
function ensureLiveMutationAuthorized(plan, register, mode = SYNC_MODE,
  removalConfirmation = process.env.DRIVER_LOYALTY_ROLE_REMOVALS_CONFIRMATION) {
  if (mode !== 'live') return true;
  if (!register?.enabled || !(register.records instanceof Map)) {
    throw new Error('Live Loyalty sync blocked: the private original Kings joining-date register is unavailable.');
  }
  if(plan?.changes?.some(c=>c.returnBased)&&!BATCH_REQUESTED&&!BATCH_PREFLIGHT)
    throw Error('Return-based Loyalty changes require a separately reviewed bounded batch.');
  if (!Number.isInteger(plan?.stats?.roleRemovals) || plan.stats.roleRemovals < 0) {
    throw new Error('Live Loyalty sync blocked: invalid role-removal count.');
  }
  if (plan.stats.roleRemovals > MAX_ROLE_REMOVALS_PER_RUN) {
    throw new Error('Live Loyalty sync blocked: too many role removals; private management review required.');
  }
  if (plan.stats.roleRemovals > 0 && removalConfirmation !== 'confirmed') {
    throw new Error('Live Loyalty removals blocked: explicit separate removal confirmation required after private review.');
  }
  return true;
}

// Reuse the central Kings source contract in both safe preview and manually
// approved live plans. No IDs, dates, names, or role records are persisted here.
// Missing register data does NOT become Discord guild joined_at authority.
function verifyLoyaltyIdentityCoverage(members, managed, register, stats, at = new Date()) {
  if (!Array.isArray(members) || !managed?.driver?.id || !stats) {
    throw new Error('Incomplete Kings Loyalty identity coverage inputs.');
  }
  const driverRoleId=String(managed.driver.id);
  const activeIds=members
    .filter(member=>!member?.user?.bot && Array.isArray(member?.roles) &&
      member.roles.map(String).includes(driverRoleId))
    .map(member=>String(member?.user?.id || ''));
  const coverage=activeDriverSourceCoverage(register,activeIds,at);
  if (coverage.activeDrivers!==stats.currentDrivers) {
    throw new Error('Kings Loyalty Driver-role total differs from the authoritative current Discord role source.');
  }
  if (coverage.status==='complete' || coverage.status==='incomplete') {
    if (coverage.registered!==stats.registeredKingsDates ||
        coverage.missing!==stats.unregisteredDrivers) {
      throw new Error('Kings Loyalty registration totals differ from the authoritative private Kings identity source.');
    }
  } else if (coverage.status==='source-unavailable' && stats.registeredKingsDates!==0) {
    throw new Error('Kings Loyalty cannot claim private Driver registration without the private source.');
  }
  return coverage;
}

async function discord(pathname, options = {}) {
  const method = String(options.method || 'GET').toUpperCase();
  if (SYNC_MODE !== 'live' && method !== 'GET') {
    throw new Error('Dry-run cannot write Discord roles: ' + method);
  }
  const response = await fetch(DISCORD_API + pathname, {
    method,
    headers: { Authorization: 'Bot ' + DISCORD_BOT_TOKEN,
      'User-Agent': 'Kings Logistics Driver Loyalty Role Sync/2.0' },
    signal: AbortSignal.timeout(15000)
  });
  const body = await response.text();
  if (!response.ok) throw new Error('Discord Loyalty request failed: ' + method +
    ' HTTP ' + response.status + ' (member IDs and response body withheld).');
  return body ? JSON.parse(body) : null;
}
async function listGuildMembers() {
  return readCompleteGuildMembers(discord, DISCORD_GUILD_ID);
}
async function getGuildMemberOrNull(userId) {
  try {
    return await discord('/guilds/' + DISCORD_GUILD_ID + '/members/' + encodeURIComponent(userId));
  } catch (error) {
    if (/\bHTTP 404\b/.test(error.message)) return null;
    throw error;
  }
}
function botCanManageRoles(botMember, roles, managed) {
  const ownIds = new Set([String(DISCORD_GUILD_ID), ...(botMember.roles || []).map(String)]);
  let permissions = 0n;
  let highestPosition = 0;
  for (const role of roles) {
    if (!ownIds.has(String(role.id))) continue;
    permissions |= BigInt(String(role.permissions || '0'));
    highestPosition = Math.max(highestPosition, Number(role.position || 0));
  }
  return {
    hasManageRoles: Boolean(permissions & (MANAGE_ROLES | ADMINISTRATOR)),
    blocked: managed.all.filter((role) => Number(role.position || 0) >= highestPosition)
      .map((role) => role.name)
  };
}
async function applyRolePlan(plan) {
  for (const roleId of plan.add) {
    await discord('/guilds/' + DISCORD_GUILD_ID + '/members/' +
      plan.userId + '/roles/' + roleId, { method: 'PUT' });
  }
  for (const roleId of plan.remove) {
    await discord('/guilds/' + DISCORD_GUILD_ID + '/members/' +
      plan.userId + '/roles/' + roleId, { method: 'DELETE' });
  }
}
function writeSummary(summary) {
  fs.mkdirSync(path.dirname(SUMMARY_FILE), { recursive: true });
  fs.writeFileSync(SUMMARY_FILE, JSON.stringify(summary, null, 2) + '\n', 'utf8');
}
async function main() {
  console.log('Kings Driver Loyalty — private Kings dates + Kings Driver role');
  console.log('Mode: ' + SYNC_MODE);

  const [bot, roles, members] = await Promise.all([
    discord('/users/@me'),
    discord('/guilds/' + DISCORD_GUILD_ID + '/roles'),
    listGuildMembers()
  ]);
  if (!bot?.id || !Array.isArray(roles)) throw new Error('Discord bot or guild roles unavailable.');
  const botMember = await getGuildMemberOrNull(bot.id);
  if (!botMember) throw new Error('Kings Systems bot not found in Kings Discord.');
  const managed = resolveManagedRoles(roles);
  const register = await loadRegister(discord, DISCORD_GUILD_ID, roles, members, bot.id, {
    channelId: process.env.DRIVER_LOYALTY_REGISTER_CHANNEL_ID,
    channelName: process.env.DRIVER_LOYALTY_REGISTER_CHANNEL_NAME,
    includeLoyaltyReturns:true,includeMessageCount:true
  });
  if(!register.enabled)throw Error('Loyalty plan blocked: the private original Kings joining-date register is unavailable.');
  // Both protected register/HR sources and continuous membership proof must pass before any plan.
  const snapshot=await readReturnSnapshot({token:DISCORD_BOT_TOKEN,initial:{bot,roles,members,register}}).catch(()=>{throw Error('Verified private Loyalty return sources unavailable; no role plan.');});
  const fullPlan = planDiscordLoyalty(members, managed, new Date(), register, {
    recordBlockedPreview: SYNC_MODE === 'dry-run', collectAuthorizedBatch: BATCH_REQUESTED,returnPlan:snapshot.plan
  });
  if ((BATCH_REQUESTED || BATCH_PREFLIGHT) && process.env.DRIVER_LOYALTY_ROLE_REMOVALS_CONFIRMATION !== 'confirmed')
    throw new Error('Bounded batch requires separate removal confirmation.');
  const plan = (BATCH_REQUESTED || BATCH_PREFLIGHT) ? selectBoundedBatch(fullPlan,
    Number(process.env.DRIVER_LOYALTY_APPROVED_ADDITIONS || '-1'),
    Number(process.env.DRIVER_LOYALTY_APPROVED_REMOVALS || '-1')) : fullPlan;
  // Independently reconcile the current Driver-role denominator and original
  // Kings joining-date registration counts through the shared source.
  const identityCoverage=verifyLoyaltyIdentityCoverage(
    members, managed, register, plan.stats);
  // Fail before the first PUT/DELETE if the original Kings join-date register
  // is missing or a role removal has not been separately confirmed.
  ensureLiveMutationAuthorized(plan, register);
  if (BATCH_PREFLIGHT) ensureLiveMutationAuthorized(plan, register, 'live');
  const hierarchy = botCanManageRoles(botMember, roles, managed);

  if ((SYNC_MODE === 'live' || BATCH_PREFLIGHT) && (!hierarchy.hasManageRoles || hierarchy.blocked.length)) {
    throw new Error('Discord role writes blocked: missing Manage Roles or bot hierarchy too low: ' +
      hierarchy.blocked.join(', '));
  }

  console.log('Discord Members: ' + plan.stats.guildMembers);
  console.log('Kings Driver members: ' + plan.stats.currentDrivers);
  console.log('Eligible for tier: ' + plan.stats.eligibleForLoyaltyTier);
  console.log('Private Kings joining-date register: ' + (register.enabled ? 'active' : 'not yet configured'));
  console.log('Recorded Drivers: ' + plan.stats.registeredKingsDates + '; awaiting registration: ' + plan.stats.unregisteredDrivers);
  console.log('Shared private Kings identity source: ' + identityCoverage.status +
    '; platform IDs registered for ' + (identityCoverage.platformLinksPresent ?? 'unavailable') + ' active Driver(s).');
  console.log('Role changes: add ' + plan.stats.roleAdditions +
    ', remove ' + plan.stats.roleRemovals);
  console.log('Verified private membership history: '+(snapshot.plan.membershipHistoryVerified?'yes':'no')+
    '; history-dependent review cases: '+snapshot.plan.historyHeld.size);
  console.log('Verified current return starts: '+plan.stats.verifiedReturnStarts+
    '; active return cases held for source review: '+plan.stats.returnStartReview);
  console.log('Non-Driver cleanup candidates: ' + plan.stats.nonDriverCleanupCandidates);
  console.log('Members missing joined_at: ' + plan.stats.missingJoinDate);

  if (SYNC_MODE === 'live') {
    // Reconcile current private proof once more for every affected active
    // Driver, even if the original plan used the historical date.
    if(plan.changes.some(c=>c.isDriver)){
      const fresh=await readReturnSnapshot({token:DISCORD_BOT_TOKEN}).catch(()=>{throw Error('Verified private Loyalty return sources unavailable; no role write.');});
      for(const change of plan.changes.filter(c=>c.isDriver)){
        const id=change.userId;
        if(fresh.plan.pending.has(id)||fresh.plan.ready.get(id)?.getTime()!==snapshot.plan.ready.get(id)?.getTime()||
           fresh.register.records.get(id)?.getTime()!==register.records.get(id)?.getTime())
          throw Error('Loyalty source changed since role plan; fresh review required.');
      }
    }
    for (const change of plan.changes){
      if(change.returnBased){
        const fresh=await readReturnSnapshot({token:DISCORD_BOT_TOKEN}).catch(()=>{throw Error('Verified private Loyalty return sources unavailable; no role write.');});
        const expected=snapshot.plan.ready.get(change.userId);
        if(!expected||fresh.plan.ready.get(change.userId)?.getTime()!==expected.getTime()||
           fresh.plan.pending.has(change.userId))
          throw Error('Verified Loyalty return changed since plan; fresh review required.');
      }
      await applyVerifiedRolePlan(change, managed);
    }
  } else {
    console.log('DRY RUN — No Discord roles changed.');
  }

  const summary = {
    version: 4,
    mode: SYNC_MODE,
    planStatus: plan.reviewRequired ? 'MANAGEMENT_REVIEW_REQUIRED' :
      (plan.remainingRoleRemovals || plan.remainingRoleAdditions) ? 'BOUNDED_BATCH_REMAINDER' : 'WITHIN_REMOVAL_LIMIT',
    remainingRoleAdditions: SYNC_MODE === 'dry-run' ? fullPlan.stats.roleAdditions : (plan.remainingRoleAdditions ?? 0),
    remainingRoleRemovals: SYNC_MODE === 'dry-run' ? fullPlan.stats.roleRemovals : (plan.remainingRoleRemovals ?? 0),
    verifiedAppliedRoleAdditions: SYNC_MODE === 'live' ? plan.stats.roleAdditions : 0,
    verifiedAppliedRoleRemovals: SYNC_MODE === 'live' ? plan.stats.roleRemovals : 0,
    reviewRequired: plan.reviewRequired,
    source: 'management-private-kings-date-register',
    registrationChannelActive: register.enabled,
    eligibility: 'Kings Driver role only (not Trial, Staff-only, Partners or bots)',
    updatedAt: nowISO(),
    ...plan.stats,
    identitySourceCoverage: {
      status:identityCoverage.status,
      activeDrivers:identityCoverage.activeDrivers,
      registered:identityCoverage.registered,
      missing:identityCoverage.missing,
      platformLinksPresent:identityCoverage.platformLinksPresent,
      authority:identityCoverage.authority
    },
    matchedCurrentDrivers: plan.stats.currentDrivers,
    alreadyCorrect: plan.stats.alreadyCorrect,
    newMappings: 0, nameFallbackMappings: 0, noLinkedDiscord: 0,
    linkedDiscordNotOnGuild: 0, truckersmpProfileErrors: 0,
    fullDiscordMemberListAvailable: true,
    formerDriverMappingsCleaned: 0,
    umbrellaRole: { id: String(managed.umbrella.id), name: managed.umbrella.name },
    kingsDriverRoleId: String(managed.driver.id),
    tiers: managed.tiers.map((tier) => ({
      id: tier.id, label: tier.label, discordRoleId: String(tier.role.id),
      discordRoleName: tier.role.name
    })),
    safety: {
      fullDiscordRosterRequired: true,
      safeJoinDateRequired: true,
      authorizedManagementRecordsOnly: !register.automaticRecords,
      authorizedManagementOrVerifiedBotRecordsOnly: true,
      unregisteredDriversPreserved: true,
      verifiedKingsDriverRoleRequired: true,
      dangerousRolePermissionsBlocked: true,
      managedRoleRemovalsCapped: MAX_ROLE_REMOVALS_PER_RUN,
      historicalTmpMappings: 'retained unchanged for compatibility with Staff systems',
      roleWritesEnabled: SYNC_MODE === 'live'
    }
  };
  writeSummary(summary);
  // Only the existing dry-run workflow may maintain the explicitly approved
  // private review message; the role API remains read-only in dry-run.
  if (SYNC_MODE === 'dry-run' && !BATCH_PREFLIGHT && process.env.DRIVER_LOYALTY_REVIEW_PUBLISH === 'confirmed') {
    summary.privateReviewDelivery={status:'unverified'};
    writeSummary(summary);
    const delivery=await publishPrivateLoyaltyReview({token:DISCORD_BOT_TOKEN,plan:fullPlan,managed});
    if(!delivery.deliveryVerified)throw Error('Private Loyalty review delivery unverified.');
    summary.privateReviewDelivery={status:'verified',checkedAt:nowISO()};
    writeSummary(summary);
    console.log('Private Loyalty review message '+delivery.action+' and readback verified. No roles or records changed.');
  }
  // Keep the blocked run visibly failed after persisting aggregate evidence.
  // A fresh observation is not permission to change roles.
  if (plan.reviewRequired) {
    throw new Error('Unusually large Loyalty role-removal plan (' +
      plan.stats.roleRemovals + ' > ' + MAX_ROLE_REMOVALS_PER_RUN + '); manual review required. No roles changed.');
  }
  console.log(SYNC_MODE === 'live'
    ? ((plan.remainingRoleRemovals || plan.remainingRoleAdditions) ? 'LIVE BATCH VERIFIED — remaining changes require another manual run' : 'LIVE SYNC COMPLETE — only managed Loyalty roles changed')
    : 'DRY RUN COMPLETE — no role changes');
}
main().catch((error) => {
  console.error('Kings Driver Loyalty Role Sync failed:', error.message);
  process.exit(1);
});
