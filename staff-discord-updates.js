require('./kings-branding').installDiscordBranding();

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {resolveStaffHierarchyRoles,classifyStaffRole,cleanRoleDisplay,staffRoleDetails,departmentsOf,positionsOf,externalStaffRoleId,internalStaffRoleDetails}=require('./kings-staff-role-source');
const {readCompleteGuildMembers}=require('./kings-discord-member-pagination');
const {recordStaffStatistics,validateStatistics,projectStaffStatistics}=require('./kings-staff-statistics-source');
const POSITION_SCHEMA='discord-staff-positions-v2';

const DISCORD_BOT_TOKEN = process.env.DISCORD_BOT_TOKEN || null;
const DISCORD_GUILD_ID = process.env.DISCORD_GUILD_ID || '1114967437788577792';
const STATE_KEY = process.env.STAFF_STATE_KEY || process.env.DRIVER_STATE_KEY;
const PUBLIC_CHANNEL_ID = process.env.STAFF_PUBLIC_UPDATES_CHANNEL_ID || '1494095653096128604';
const MODE = String(process.env.STAFF_PUBLIC_UPDATES_MODE || 'dry-run').trim().toLowerCase();
// One official Kings banner for every public Driver / Staff update embed.
const KINGS_UPDATES_BANNER_URL = 'https://i.postimg.cc/9M1hrDM5/Kings-Logistics-Banner-1920px-1080px.png';

const STATE_FILE = path.join(__dirname, 'data', 'staff-discord-updates.json');
const SUMMARY_FILE = path.join(__dirname, 'data', 'staff-discord-updates-summary.json');
const STAFF_MANAGEMENT_FILE = path.join(__dirname, 'data', 'staff-management.json');
const LOYALTY_MAPPING_FILE = path.join(__dirname, 'data', 'driver-loyalty-roles.json');
const STATE_DOMAIN = 'kings-staff-discord-updates-v1';
const STAFF_MANAGEMENT_DOMAIN = 'kings-staff-management-v1';
const LOYALTY_MAPPING_DOMAIN = 'kings-driver-loyalty-roles-v1';
const DISCORD_API = 'https://discord.com/api/v10';
const TMP_API = 'https://api.truckersmp.com/v2';


if (!['dry-run', 'live'].includes(MODE)) {
  console.error('STAFF_PUBLIC_UPDATES_MODE must be dry-run or live.');
  process.exit(1);
}
if (!DISCORD_BOT_TOKEN) {
  console.error('DISCORD_BOT_TOKEN is missing.');
  process.exit(1);
}
if (!STATE_KEY || String(STATE_KEY).length < 32) {
  console.error('STAFF_STATE_KEY / DRIVER_STATE_KEY is missing or too short.');
  process.exit(1);
}

function nowISO() {
  return new Date().toISOString();
}

function readJson(file, fallback = null) {
  if (!fs.existsSync(file)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    // A corrupted published-event dedupe journal must never be mistaken
    // for first activation. Silently resetting it may suppress or duplicate
    // real Staff joins, promotions and departures.
    throw new Error('Kings public Staff Updates stored JSON invalid; refusing to reset existing publication history.');
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function deriveKey(domain = STATE_DOMAIN) {
  return crypto
    .createHash('sha256')
    .update(`${domain}\0`)
    .update(String(STATE_KEY))
    .digest();
}

function encrypt(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(STATE_DOMAIN), iv);
  const plaintext = Buffer.from(JSON.stringify(value), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);

  return {
    version: 1,
    encrypted: true,
    algorithm: 'aes-256-gcm',
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64')
  };
}

function decryptDomain(container, domain, label) {
  if (!container?.encrypted || container.algorithm !== 'aes-256-gcm') {
    throw new Error(`${label} is not in the expected encrypted format.`);
  }

  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    deriveKey(domain),
    Buffer.from(container.iv, 'base64')
  );
  decipher.setAuthTag(Buffer.from(container.authTag, 'base64'));

  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(container.ciphertext, 'base64')),
    decipher.final()
  ]);

  return JSON.parse(plaintext.toString('utf8'));
}

function decrypt(container) {
  return decryptDomain(container, STATE_DOMAIN, 'Staff Discord Updates state');
}

function loadState() {
  // Only a genuinely absent state permits bootstrap. Existing corrupted
  // encrypted journals fail closed before any public Staff announcement.
  if(!fs.existsSync(STATE_FILE))return null;
  const container=readJson(STATE_FILE,null);
  if(!container||container.encrypted!==true||
      container.algorithm!=='aes-256-gcm')
    throw new Error('Kings public Staff Updates encrypted history invalid; refusing to reset.');
  const state=decrypt(container);
  if(!state||Array.isArray(state)||state.version!==1||
      !Array.isArray(state.members)||!Array.isArray(state.delivered)||
      state.delivered.some(key=>typeof key!=='string'||!key||key.length>256))
    throw new Error('Kings public Staff Updates history schema invalid; refusing to reset.');
  if(state.positionSchema===POSITION_SCHEMA&&(!Number.isFinite(Date.parse(state.baselineAt))||
      state.members.some(member=>!Array.isArray(member.staffRoleDetails)||!Array.isArray(member.departments))||
      (state.reviewQueue!==undefined&&!Array.isArray(state.reviewQueue))))throw new Error('Kings public Staff Updates position history schema invalid; refusing to reset.');
  if(state.statistics!==undefined)validateStatistics(state.statistics);
  return state;
}

function loadStaffManagementState() {
  const container = readJson(STAFF_MANAGEMENT_FILE, null);
  if (!container) throw new Error('TruckersMP Staff Management state is missing.');
  return decryptDomain(container, STAFF_MANAGEMENT_DOMAIN, 'TruckersMP Staff Management state');
}

function loadLoyaltyMappings() {
  const container = readJson(LOYALTY_MAPPING_FILE, null);
  if (!container) return [];
  const state = decryptDomain(container, LOYALTY_MAPPING_DOMAIN, 'Driver Loyalty mapping state');
  return Array.isArray(state.mappings) ? state.mappings : [];
}

function normalize(value = '') {
  return String(value)
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

async function discord(pathname, options = {}) {
  const method = String(options.method || 'GET').toUpperCase();

  if (MODE !== 'live' && method !== 'GET') {
    throw new Error(`Dry-run safety guard blocked Discord write: ${method} ${pathname}`);
  }

  const headers = {
    Authorization: `Bot ${DISCORD_BOT_TOKEN}`,
    'User-Agent': 'Kings Logistics Staff Public Updates/1.0'
  };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetch(`${DISCORD_API}${pathname}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(15000)
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Discord API ${response.status} during ${method} request (details withheld from public CI logs).`);
  }

  if (!text) return null;
  try { return JSON.parse(text); } catch { return text; }
}

async function listGuildMembers() {
  return (await readCompleteGuildMembers(discord, DISCORD_GUILD_ID)).filter(member=>!member.user.bot);
}

function memberIdentityValues(member) {
  return [
    member?.nick,
    member?.user?.global_name,
    member?.user?.username
  ]
    .map(normalize)
    .filter(Boolean);
}

function buildDiscordIdentityIndex(members) {
  const index = new Map();

  for (const member of members || []) {
    if (!member?.user?.id || member.user.bot) continue;
    for (const identity of new Set(memberIdentityValues(member))) {
      const ids = index.get(identity) || new Set();
      ids.add(String(member.user.id));
      index.set(identity, ids);
    }
  }

  return index;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function truckersMpDiscordSnowflake(tmpId) {
  let lastError = null;

  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const response = await fetch(`${TMP_API}/player/${encodeURIComponent(tmpId)}`, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'Kings Logistics Staff Public Updates/1.1'
        },
        signal: AbortSignal.timeout(12000)
      });

      const text = await response.text();

      if (response.status === 429) {
        const retryAfter = Number.parseFloat(response.headers.get('retry-after') || '');
        const seconds = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 15;
        const waitMs = Math.ceil(Math.min(Math.max(seconds, 1), 60) * 1000);
        console.warn(
          `TruckersMP player API rate limited; retrying after ${Math.ceil(waitMs / 1000)}s.`
        );
        await sleep(waitMs);
        continue;
      }

      if (!response.ok) {
        throw new Error(`TruckersMP player API returned HTTP ${response.status}.`);
      }

      const payload = text ? JSON.parse(text) : null;
      const snowflake = String(payload?.response?.discordSnowflake || '').trim();
      return /^\d{15,22}$/.test(snowflake) ? snowflake : null;
    } catch (error) {
      lastError = error;
      if (attempt < 4) await sleep(500 * attempt);
    }
  }

  throw lastError || new Error(`TruckersMP player lookup failed for TMP ${tmpId}.`);
}

async function buildTruckersMpCrossCheck(staffState, loyaltyMappings, guildMembers) {
  const currentTmpStaff = (Array.isArray(staffState?.staff) ? staffState.staff : [])
    .filter((person) => person.currentStaff && Number.isFinite(Number(person.tmpId)));

  const currentTmpIds = new Set(currentTmpStaff.map((person) => Number(person.tmpId)));
  const guildMemberIds = new Set(
    (guildMembers || []).map((member) => String(member?.user?.id || '')).filter(Boolean)
  );
  const identityIndex = buildDiscordIdentityIndex(guildMembers);

  const verifiedDiscordByTmp = new Map();
  for (const mapping of loyaltyMappings || []) {
    const tmpId = Number(mapping?.tmpId);
    const discordUserId = String(mapping?.discordUserId || '');
    if (!Number.isFinite(tmpId) || !/^\d{15,22}$/.test(discordUserId)) continue;
    if (!guildMemberIds.has(discordUserId)) continue;
    verifiedDiscordByTmp.set(tmpId, discordUserId);
  }

  const byDiscord = new Map();
  const unresolved = [];
  const sourceCounts = {
    truckersmpDiscordSnowflake: 0,
    verifiedDriverMapping: 0,
    uniqueExactNameMatch: 0
  };

  for (const person of currentTmpStaff) {
    const tmpId = Number(person.tmpId);
    let discordUserId = verifiedDiscordByTmp.get(tmpId) || null;
    let source = discordUserId ? 'verified-driver-mapping' : null;

    if (discordUserId) {
      sourceCounts.verifiedDriverMapping += 1;
    }

    if (!discordUserId) {
      try {
        const snowflake = await truckersMpDiscordSnowflake(tmpId);
        if (snowflake && guildMemberIds.has(snowflake)) {
          discordUserId = snowflake;
          source = 'truckersmp-discordSnowflake';
          sourceCounts.truckersmpDiscordSnowflake += 1;
        } else if (snowflake && !guildMemberIds.has(snowflake)) {
          unresolved.push({
            tmpId,
            username: String(person.username || ''),
            reason: 'truckersmp-linked-discord-not-on-kings-server'
          });
          await sleep(1100);
          continue;
        }

        await sleep(1100);
      } catch (error) {
        console.warn(
          `TruckersMP Discord verification unavailable for a Staff candidate (${error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'timeout' : 'request failed'}).`
        );
      }
    }

    if (!discordUserId) {
      const candidates = [...(identityIndex.get(normalize(person.username)) || [])];
      if (candidates.length === 1) {
        discordUserId = String(candidates[0]);
        source = 'unique-exact-name-match';
        sourceCounts.uniqueExactNameMatch += 1;
      } else {
        unresolved.push({
          tmpId,
          username: String(person.username || ''),
          reason: candidates.length > 1 ? 'ambiguous-discord-name' : 'no-discord-match'
        });
        continue;
      }
    }

    if (byDiscord.has(discordUserId)) {
      unresolved.push({
        tmpId,
        username: String(person.username || ''),
        reason: 'discord-account-already-linked-to-current-tmp-staff'
      });
      continue;
    }

    byDiscord.set(discordUserId, {
      tmpId,
      truckersmpUsername: String(person.username || ''),
      truckersmpRoles: Array.isArray(person.roleNames) ? person.roleNames : [],
      source
    });
  }

  return {
    currentTmpStaff,
    currentTmpIds,
    byDiscord,
    unresolved,
    sourceCounts
  };
}

function enrichDiscordStaffWithTruckersMp(currentStaff, crossCheck) {
  return currentStaff.map((person) => {
    const match = crossCheck.byDiscord.get(String(person.discordUserId)) || null;
    return {
      ...person,
      tmpId: match && match.source !== 'unique-exact-name-match' ? match.tmpId : (person.tmpId ?? null),
      // A matching display name is a candidate, not verified account ownership.
      truckersmpVerified: Boolean(match && match.source !== 'unique-exact-name-match'),
      truckersmpUsername: match?.truckersmpUsername || person.truckersmpUsername || null,
      truckersmpRoles: match?.truckersmpRoles || person.truckersmpRoles || [],
      truckersmpMatchSource: match?.source || person.truckersmpMatchSource || null
    };
  });
}

function resolveHierarchyRoles(roles, members) {
  const {selected}=resolveStaffHierarchyRoles(members,roles);
  return new Map(selected.map((entry,i)=>[entry.id,{
    key:normalize(entry.label),label:entry.label,level:selected.length-i,
    role:roles.find(role=>String(role.id)===entry.id)
  }]));
}

function displayStaffPosition(member){
  const positions=positionsOf(member.staffRoleDetails);
  return positions.length?positions.join(' / ')+' ('+member.hierarchyLabel+')':member.hierarchyLabel;
}
function comparableRoleDetails(member){
  return internalStaffRoleDetails(member?.staffRoleDetails).map(({id,label,department,kind})=>({id,label,department,kind}));
}
function roleChange(old,current){
  const before=comparableRoleDetails(old),after=comparableRoleDetails(current);
  const previous=new Map(before.map(role=>[role.id,role]));
  const beforeNames=new Map((old.roleIds||[]).map((id,i)=>[id,(old.roleNames||[])[i]]));
  const afterNames=new Map((current.roleIds||[]).map((id,i)=>[id,(current.roleNames||[])[i]]));
  const involved=new Set([...before,...after].map(role=>role.id));
  const renamed=[...involved].some(id=>beforeNames.has(id)&&afterNames.has(id)&&beforeNames.get(id)!==afterNames.get(id))||
    after.some(role=>previous.has(role.id)&&JSON.stringify(previous.get(role.id))!==JSON.stringify(role));
  const signature=rows=>JSON.stringify(rows.map(({label,department,kind})=>({label,department,kind})).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))));
  const differentIds=JSON.stringify(before.map(r=>r.id))!==JSON.stringify(after.map(r=>r.id));
  const sameMeaning=signature(before)===signature(after);
  const newUnknown=[...afterNames].some(([id,name])=>!beforeNames.has(id)&&!involved.has(id)&&!externalStaffRoleId(id)&&
    /\b(recruiter|support agent|moderator|manager|management|coordinator|planner|designer|developer|director|lead|head|specialist|team)\b/.test(normalize(name))&&
    !/\b(access|award|loyalty|notification|streamer|trial|supporter)\b|of the month/.test(normalize(name))&&
    !['staff','team lead','director','management','leadership'].includes(normalize(name)));
  if(renamed||(differentIds&&sameMeaning)||newUnknown)return 'review';
  if(differentIds&&!sameMeaning)return 'changed';
  return 'unchanged';
}

function memberStaffSnapshot(member, hierarchyRoles, roleById) {
  const hierarchy = (member.roles || [])
    .map(String)
    .map((roleId) => hierarchyRoles.get(roleId))
    .filter(Boolean)
    .sort((a, b) => b.level - a.level);

  if (!hierarchy.length) return null;

  const highest = hierarchy[0];
  const allRoles = (member.roles || [])
    .map((roleId) => roleById.get(String(roleId)))
    .sort((a, b) => Number(b?.position || 0) - Number(a?.position || 0));
  if(allRoles.some(role=>!role))throw new Error('Staff member references an unknown Discord role; refusing incomplete snapshot.');
  const staffRoleDetailsForMember=staffRoleDetails(allRoles);
  const primaryRole=displayStaffPosition({staffRoleDetails:staffRoleDetailsForMember,hierarchyLabel:highest.label});

  return {
    discordUserId: String(member.user.id),
    username: String(member.user.global_name || member.user.username || member.user.id),
    hierarchyKey: highest.key,
    hierarchyLabel: highest.label,
    hierarchyLevel: highest.level,
    hierarchyRoleId: String(highest.role.id),
    hierarchyRoleIds: hierarchy.map((entry) => String(entry.role.id)),
    primaryRole,
    staffRoleDetails:staffRoleDetailsForMember,
    departments:departmentsOf(staffRoleDetailsForMember),
    roleIds: allRoles.map((role) => String(role.id)),
    roleNames: allRoles.map((role) => String(role.name || '')),
    currentStaff: true
  };
}

function eventKey(event,baselineAt) {
  return crypto.createHmac('sha256',deriveKey(STATE_DOMAIN))
    .update(JSON.stringify([POSITION_SCHEMA,baselineAt,event.type,event.discordUserId,
      event.oldHierarchyKey,event.newHierarchyKey,event.oldRole,event.newRole,
      event.oldDepartments,event.newDepartments])).digest('hex');
}

function detectChanges(previous, currentStaff, currentTmpIds) {
  // null means Discord-only authority; no platform comparison is applicable.
  const crossCheckEnabled=currentTmpIds!==null;
  const previousMembers = new Map(
    (previous?.members || []).map((member) => {
      const details=internalStaffRoleDetails(member.staffRoleDetails);
      const old=details.length===(member.staffRoleDetails||[]).length?member:
        {...member,staffRoleDetails:details,departments:departmentsOf(details),primaryRole:displayStaffPosition({...member,staffRoleDetails:details})};
      return [String(member.discordUserId),old];
    })
  );
  const currentMembers = new Map(
    currentStaff.map((member) => [String(member.discordUserId), member])
  );
  const changes = [];
  const mismatches = [];
  const reviews=[];

  for (const current of currentStaff) {
    const id = String(current.discordUserId);
    const old = previousMembers.get(id);

    if (!old || old.currentStaff === false) {
      if (crossCheckEnabled && !current.truckersmpVerified) {
        mismatches.push({
          type: 'staff_joined',
          discordUserId: id,
          username: current.username,
          reason: 'discord-authoritative-join-not-confirmed-by-truckersmp'
        });
      }

      changes.push({
        type: 'staff_joined',
        discordUserId: id,
        username: current.username,
        tmpId: current.tmpId ?? null,
        oldHierarchyKey: null,
        oldRole: null,
        newHierarchyKey: current.hierarchyKey,
        newRole: current.primaryRole || current.hierarchyLabel,
        newDepartments:current.departments||[]
      });
      continue;
    }

    const change=roleChange(old,current);
    const hierarchyChanged=Number(current.hierarchyLevel)!==Number(old.hierarchyLevel);
    const hierarchyReplaced=!hierarchyChanged&&old.hierarchyRoleId!==current.hierarchyRoleId;
    if(change==='review'||hierarchyReplaced||Number(current.hierarchyLevel)<Number(old.hierarchyLevel)){
      reviews.push({discordUserId:id,reason:change==='review'?'role-renamed-or-replaced':hierarchyReplaced?'hierarchy-role-replaced':'observed-lower-hierarchy',before:old,after:current});
      continue;
    }
    if (Number(current.hierarchyLevel || 0) > Number(old.hierarchyLevel || 0)) {
      if (crossCheckEnabled && !current.truckersmpVerified) {
        mismatches.push({
          type: 'staff_promoted',
          discordUserId: id,
          username: current.username,
          reason: 'discord-authoritative-promotion-not-confirmed-by-truckersmp'
        });
      }

      changes.push({
        type: 'staff_promoted',
        discordUserId: id,
        username: current.username,
        tmpId: current.tmpId ?? old.tmpId ?? null,
        oldHierarchyKey: old.hierarchyKey || null,
        oldRole: old.primaryRole || old.hierarchyLabel || 'Staff',
        oldDepartments:old.departments||[],
        newHierarchyKey: current.hierarchyKey,
        newRole: current.primaryRole || current.hierarchyLabel,
        newDepartments:current.departments||[]
      });
      continue;
    }

    if(change==='changed') {
      // A neutral observed position/department change, not an HR decision.
      changes.push({type:'staff_position_changed',discordUserId:id,username:current.username,
        oldHierarchyKey:old.hierarchyKey,newHierarchyKey:current.hierarchyKey,
        oldRole:old.primaryRole||old.hierarchyLabel,newRole:current.primaryRole||current.hierarchyLabel,
        oldDepartments:old.departments||[],newDepartments:current.departments||[]});
    }

    if (crossCheckEnabled && !current.truckersmpVerified) {
      mismatches.push({
        type: 'staff_present',
        discordUserId: id,
        username: current.username,
        reason: 'discord-authoritative-staff-not-confirmed-by-truckersmp'
      });
    }
  }

  for (const old of previousMembers.values()) {
    const id = String(old.discordUserId);
    if (old.currentStaff === false || currentMembers.has(id)) continue;

    const tmpId = Number(old.tmpId);
    if (crossCheckEnabled && !Number.isFinite(tmpId)) {
      mismatches.push({
        type: 'staff_left',
        discordUserId: id,
        username: old.username,
        reason: 'discord-authoritative-leave-without-truckersmp-link'
      });
    } else if (crossCheckEnabled && currentTmpIds.has(tmpId)) {
      mismatches.push({
        type: 'staff_left',
        discordUserId: id,
        username: old.username,
        tmpId,
        reason: 'discord-authoritative-leave-while-truckersmp-still-shows-current-staff'
      });
    }

    changes.push({
      type: 'staff_left',
      discordUserId: id,
      username: old.username,
      tmpId: Number.isFinite(tmpId) ? tmpId : null,
      oldHierarchyKey: old.hierarchyKey || null,
      oldRole: old.primaryRole || old.hierarchyLabel || 'Staff',
      oldDepartments:old.departments||[],
      newHierarchyKey: null,
      newRole: null
    });
  }

  return {
    changes,
    mismatches,
    reviews,
    nextMembers: currentStaff
      .map((member) => ({ ...member, currentStaff: true }))
      .sort((a, b) => String(a.username || '').localeCompare(String(b.username || '')))
  };
}

function buildPublicMessage(event) {
  const mention = `<@${event.discordUserId}>`;
  const formatDepartments=(departments)=>departments?.length?departments.join(', '):'Not specified';
  const departmentLine=(event.oldDepartments?.length||event.newDepartments?.length)
    ? 'Department: '+(event.type==='staff_joined'?formatDepartments(event.newDepartments):formatDepartments(event.oldDepartments)+' → '+formatDepartments(event.newDepartments)) : '';
  if(event.type==='staff_position_changed'){
    return [
      `${mention} has an updated position or department within **Kings Staff**.`,
      `Previous position: **${event.oldRole}**`,
      `Current position: **${event.newRole}**`,
      departmentLine,
      '',
      'Thank you for your continued support of Kings Logistics! :kings_heart:'
    ].filter((line)=>line!==null).join('\n');
  }

  if (event.type === 'staff_joined') {
    return [
      `Please welcome ${mention} to the <:Kings_Logistics_Logo:1545254529648431124> **Kings Staff** as **${event.newRole}**!`,
      departmentLine,
      '',
      'We’re happy to have you on the team. Thank you for your interest, motivation, and willingness to support Kings Logistics.',
      '',
      'Welcome to the **Kings Staff**! :kings_heart:'
    ].join('\n');
  }

  if (event.type === 'staff_promoted') {
    const highResponsibility = ['team lead', 'director', 'management', 'leadership']
      .includes(String(event.newHierarchyKey || ''));

    if (highResponsibility) {
      return [
        `🎉 **Big promotion!** ${mention} has been promoted from **${event.oldRole}** to **${event.newRole}**!`,
        departmentLine,
        '',
        'This is a role with responsibility — and we trust you fully.',
        'Thank you for your work, reliability, and commitment.',
        '',
        'Welcome to the next chapter in the <:Kings_Logistics_Logo:1545254529648431124> **Kings Staff**! :kings_heart:'
      ].join('\n');
    }

    return [
      `🎉 ${mention} has been promoted from **${event.oldRole}** to **${event.newRole}**!`,
      departmentLine,
      '',
      'Well deserved — thank you for your work, reliability, and commitment.',
      '',
      'Welcome to the next level of the <:Kings_Logistics_Logo:1545254529648431124> **Kings Staff**! :kings_heart:'
    ].join('\n');
  }

  if (event.type === 'staff_left') {
    if (event.remainsKingsDriver) {
      return [
        `Please note that ${mention} is no longer part of the <:Kings_Logistics_Logo:1545254529648431124> **Kings Staff**.`,
        '',
        ...(event.oldRole?[`Previous position: **${event.oldRole}**`]:[]),
        ...(event.oldDepartments?.length?[`Department: ${formatDepartments(event.oldDepartments)}`]:[]),
        'They remain part of **Kings Logistics** as a **Kings Driver**.',
        'Thank you for the time, effort, and support you contributed as part of the Staff Team. :kings_heart:'
      ].join('\n');
    }

    return [
      `Please note that ${mention} is no longer part of the <:Kings_Logistics_Logo:1545254529648431124> **Kings Staff**.`,
      '',
      ...(event.oldRole?[`Previous position: **${event.oldRole}**`]:[]),
      ...(event.oldDepartments?.length?[`Department: ${formatDepartments(event.oldDepartments)}`]:[]),
      'Thank you for your time, effort, and support as part of the staff.',
      'We truly appreciate what you have done for Kings Logistics and wish you all the best going forward. :kings_heart:'
    ].join('\n');
  }

  throw new Error(`Unsupported public Staff update type: ${event.type}`);
}

const PUBLIC_STAFF_EMBED_TITLES = Object.freeze({
  staff_joined: '👑 Welcome to the Kings Staff!',
  staff_promoted: '🎉 Kings Staff Promotion',
  staff_position_changed: '🛡️ Kings Staff Position Update',
  staff_left: '🛡️ Kings Staff Update'
});

function buildPublicEmbed(event) {
  const title = PUBLIC_STAFF_EMBED_TITLES[event.type];
  if (!title) throw new Error('Unsupported public Staff update type.');

  // The approved Kings Heart uses the real Discord custom emoji ID in embeds.
  const description = buildPublicMessage(event)
    .replace(/<:Kings_Logistics_Logo:\d+>/g, '👑')
    .replace(/:kings_heart:/g, '<:kings_heart:1500949819110326352>');
  if (description.length > 4096) throw new Error('Public Staff embed exceeds Discord description limit.');

  const embed = {
    title,
    description,
    color: 0x182DFF,
    footer: { text: 'Kings Logistics • Staff Update'+(event.reference?' • Ref '+event.reference:'') },
    timestamp: nowISO()
  };
  if (KINGS_UPDATES_BANNER_URL) {
    const banner = new URL(KINGS_UPDATES_BANNER_URL);
    if (banner.protocol !== 'https:') throw new Error('Kings Updates banner must use HTTPS.');
    embed.image = { url: banner.href };
  }
  return embed;
}

async function findExistingPublicPost(channelId, botId, event) {
  const messages = await discord(`/channels/${channelId}/messages?limit=100`);
  if(!Array.isArray(messages))throw new Error('Staff post history unavailable.');
  if(event.reference){
    const matches=message=>String(message.author?.id||'')===String(botId)&&
      (message.embeds||[]).some(embed=>embed.title===PUBLIC_STAFF_EMBED_TITLES[event.type]&&
        embed.footer?.text==='Kings Logistics • Staff Update • Ref '+event.reference&&
        embed.description===buildPublicEmbed(event).description);
    let page=messages;
    for(let i=0;i<20;i++){
      const existing=page.find(matches);
      if(existing)return existing;
      if(page.length<100)return null;
      const last=page[page.length-1];
      if(!last?.id||!Number.isFinite(Date.parse(last.timestamp)))throw new Error('Staff post history cursor unavailable.');
      if(Date.parse(last.timestamp)<Date.parse(event.baselineAt))return null;
      page=await discord(`/channels/${channelId}/messages?limit=100&before=${last.id}`);
      if(!Array.isArray(page))throw new Error('Staff post history unavailable.');
    }
    throw new Error('Staff post history review limit reached; refusing uncertain duplicate delivery.');
  }
  const mention = `<@${event.discordUserId}>`;

  return (messages || []).find((message) => {
    if (String(message.author?.id || '') !== String(botId)) return false;
    const embedded = (message.embeds || []).some((embed) => {
      if (embed.title !== PUBLIC_STAFF_EMBED_TITLES[event.type]) return false;
      if (String(embed.footer?.text || '') !== 'Kings Logistics • Staff Update') return false;
      const description = String(embed.description || '');
      if (!description.includes(mention)) return false;
      if (event.type === 'staff_joined') return description.includes(String(event.newRole || ''));
      if (event.type === 'staff_promoted') {
        return description.includes(String(event.oldRole || '')) &&
          description.includes(String(event.newRole || ''));
      }
      return event.type === 'staff_left';
    });
    if (embedded) return true;

    const content = String(message.content || '');
    if (!content.includes(mention)) return false;

    if (event.type === 'staff_joined') {
      return content.includes('Please welcome') && content.includes('Kings Staff');
    }
    if (event.type === 'staff_promoted') {
      return content.includes('has been promoted from') &&
        content.includes(`**${event.oldRole}**`) &&
        content.includes(`**${event.newRole}**`);
    }
    if (event.type === 'staff_left') {
      return content.includes('is no longer part of') && content.includes('Kings Staff');
    }
    return false;
  }) || null;
}

async function publishEvent(channel, botId, event) {
  const embed = buildPublicEmbed(event);

  const existing = await findExistingPublicPost(channel.id, botId, event);
  if (existing) {
    console.log(
      `Staff event ${event.type}: duplicate suppressed using an existing bot-owned message.`
    );
    return { action: 'already-published', messageId: existing.id };
  }

  if (MODE !== 'live') {
    console.log(
      `Staff event ${event.type}: DRY-RUN would publish in configured Staff channel.`
    );
    return { action: 'dry-run', messageId: null };
  }

  const sent = await discord(`/channels/${channel.id}/messages`, {
    method: 'POST',
    body: {
      embeds: [embed],
      allowed_mentions: { parse: [] },
      ...(event.reference?{nonce:event.reference.slice(0,24),enforce_nonce:true}:{})
    }
  });

  if(event.reference&&(!sent?.id||String(sent.author?.id)!==String(botId)||
      !(sent.embeds||[]).some(item=>item.footer?.text===embed.footer.text&&item.title===embed.title&&item.description===embed.description))){
    throw new Error('Staff publication response does not prove exact bot-authored event; will recheck history on retry.');
  }
  console.log(
    `Staff event ${event.type}: published to configured Staff channel; message evidence ${sent?.id ? 'present' : 'missing'}.`
  );
  return { action: 'published', messageId: sent?.id || null };
}

// The old platform snapshot remains encrypted for authorized historical
// review. It is not a dependency, current identity source, or event baseline.
function applyDiscordOnlyAuthority(state, now=nowISO()){
  if(state.sourceAuthority==='discord-only')return state;
  return {...state,sourceAuthority:'discord-only',
    legacyTmpStaffCrossCheck:state.legacyTmpStaffCrossCheck||{archivedAt:now,members:state.members||[]}};
}
function crossCheckSummary(currentStaff,crossCheck,additional=0){
  return crossCheck?{
    truckersmpCurrentStaff:crossCheck.currentTmpStaff.length,
    crossConfirmedStaff:currentStaff.filter(person=>person.truckersmpVerified).length,
    sourceMismatches:additional+crossCheck.unresolved.length,
    truckersmpCrossCheckMode:'advisory-only',crossCheckSources:crossCheck.sourceCounts
  }:{
    truckersmpCurrentStaff:null,crossConfirmedStaff:null,sourceMismatches:null,
    truckersmpCrossCheckMode:'not-applicable-discord-only',crossCheckSources:null
  };
}
async function main() {
  const discordOnly=process.env.KINGS_MEMBER_UPDATES_MODE==='unified';
  console.log('=====================================');
  console.log('Kings Public Staff Updates');
  console.log('=====================================');
  console.log(`Mode: ${MODE}`);

  const [roles, members, channel, bot] = await Promise.all([
    discord(`/guilds/${DISCORD_GUILD_ID}/roles`),
    listGuildMembers(),
    discord(`/channels/${PUBLIC_CHANNEL_ID}`),
    discord('/users/@me')
  ]);

  if (String(channel.guild_id || '') !== String(DISCORD_GUILD_ID)) {
    throw new Error('Configured public Staff Updates channel does not belong to Kings Logistics.');
  }

  const hierarchyRoles = resolveHierarchyRoles(roles, members);
  const roleById = new Map((roles || []).map((role) => [String(role.id), role]));
  const discordStaff = members
    .filter(member=>member?.user?.bot!==true)
    .map((member) => memberStaffSnapshot(member, hierarchyRoles, roleById))
    .filter(Boolean)
    .sort((a, b) => a.username.localeCompare(b.username));
  let state = loadState();
  const firstRun = !state;
  if(!discordOnly&&MODE==='live'&&state?.sourceAuthority==='discord-only')throw Error('Legacy Staff writer disabled after Discord-only migration.');
  if(discordOnly&&state){
    const botIds=new Set(members.filter(member=>member?.user?.bot===true).map(member=>String(member.user.id)));
    if(state.members.some(member=>member.currentStaff!==false&&botIds.has(String(member.discordUserId))))
      throw Error('Legacy Staff baseline contains a bot; manual history review required instead of a false departure.');
    state=applyDiscordOnlyAuthority(state);
  }
  const crossCheck = discordOnly?null:await buildTruckersMpCrossCheck(loadStaffManagementState(),loadLoyaltyMappings(),members);
  const currentStaff = discordOnly?discordStaff:enrichDiscordStaffWithTruckersMp(discordStaff,crossCheck);

  console.log(`Discord members inspected: ${members.length}`);
  console.log(
    'Staff hierarchy roles found: ' +
    [...hierarchyRoles.values()]
      .sort((a, b) => a.level - b.level)
      .map((entry) => `${entry.label} (${entry.role.id})`)
      .join(', ')
  );
  console.log(`Current Staff detected from Discord roles: ${currentStaff.length}`);
  if(crossCheck){
    console.log(`Current Staff confirmed by TruckersMP: ${crossCheck.currentTmpStaff.length}`);
    console.log(`Discord Staff cross-confirmed with TruckersMP: ${currentStaff.filter((person) => person.truckersmpVerified).length}/${currentStaff.length}`);
    console.log(
      `Cross-check sources: TruckersMP Discord link ${crossCheck.sourceCounts.truckersmpDiscordSnowflake} | ` +
      `verified Driver mapping ${crossCheck.sourceCounts.verifiedDriverMapping} | ` +
      `exact-name fallback ${crossCheck.sourceCounts.uniqueExactNameMatch}`
    );
    if (crossCheck.unresolved.length) console.log(`TruckersMP Staff without a safe Discord match: ${crossCheck.unresolved.length}`);
  }else console.log('Staff authority: Discord-only; no external identity lookup.');
  // Staff identities and complete role memberships stay in the encrypted state,
  // never in public GitHub job logs.
  console.log(`Public Staff Updates channel: #${channel.name} (${channel.id})`);

  const hierarchySignature=[...hierarchyRoles.keys()].sort().join(',');

  if (!state || state.positionSchema!==POSITION_SCHEMA) {
    const prior=state;
    const migrated=!firstRun;
    state = {
      ...prior,
      version: 1,
      initializedAt: prior?.initializedAt||nowISO(),
      updatedAt: nowISO(),
      baselineAt:nowISO(),
      positionSchema:POSITION_SCHEMA,
      hierarchySignature,
      members: currentStaff,
      delivered: prior?.delivered||[],
      // Preserve old role evidence for authorized manual review; never announce a schema migration as a staff change.
      migrationReview:prior?.members||[]
    };

    if(discordOnly)state.sourceAuthority='discord-only';
    if(MODE==='live'){
      state.statistics=recordStaffStatistics(null,{at:state.baselineAt,previousStaff:currentStaff.length,currentStaff:currentStaff.length,
        counts:{joined:0,left:0,promotions:0,positionChanges:0,reviewRequired:0}});
      writeJson(STATE_FILE, encrypt(state));
    }
    writeJson(SUMMARY_FILE, {
      version: 1,
      mode: MODE,
      updatedAt: state.updatedAt,
      currentStaff: currentStaff.length,
      staffWithConcretePosition:currentStaff.filter(member=>positionsOf(member.staffRoleDetails).length>0).length,
      staffWithKnownDepartment:currentStaff.filter(member=>member.departments.length>0).length,
      authority: 'discord',
      ...crossCheckSummary(currentStaff,crossCheck),
      joined: 0,
      promotions: 0,
      left: 0,
      positionChanges:0,
      reviewRequired:0,
      positionSchema:POSITION_SCHEMA,
      baselineCreated: firstRun,
      positionBaselineMigrated:migrated,
      discordStatistics:MODE==='live'?projectStaffStatistics(state.statistics):null,
      publicChannelId: String(channel.id),
      hierarchyRoles: [...hierarchyRoles.values()]
        .sort((a, b) => a.level - b.level)
        .map((entry) => ({ key: entry.key, label: entry.label, roleId: String(entry.role.id) }))
    });

    console.log(
      'Discord Staff position baseline prepared. Existing Staff were NOT announced retroactively.'
    );
    return;
  }

  if(state.hierarchySignature!==hierarchySignature)throw new Error('Staff hierarchy IDs changed; authorized review required before public updates.');
  const detection = detectChanges(state, currentStaff, crossCheck?.currentTmpIds??null);
  const changes = detection.changes;
  const sourceMismatches = detection.mismatches;

  const guildMemberById = new Map(
    members.map((member) => [String(member?.user?.id || ''), member]).filter(([id]) => id)
  );
  for (const event of changes) {
    if (event.type !== 'staff_left') continue;
    const guildMember = guildMemberById.get(String(event.discordUserId));
    const roleNames = (guildMember?.roles || [])
      .map((roleId) => roleById.get(String(roleId))?.name || '')
      .map(normalize)
      .filter(Boolean);
    event.remainsKingsDriver = roleNames.includes('kings driver') || roleNames.includes('kings drivers');
  }
  const delivered = new Set(Array.isArray(state.delivered) ? state.delivered.map(String) : []);
  let published = 0;
  let duplicate = 0;
  let dryRun = 0;

  for (const event of process.env.KINGS_MEMBER_UPDATES_MODE==='unified'?[]:changes) {
    const key = eventKey(event,state.baselineAt);
    event.reference=key.slice(0,32);
    event.baselineAt=state.baselineAt;
    if (delivered.has(key)) {
      duplicate += 1;
      continue;
    }

    const result = await publishEvent(channel, bot.id, event);
    if (result.action === 'published') published += 1;
    if (result.action === 'already-published') duplicate += 1;
    if (result.action === 'dry-run') dryRun += 1;

    if (MODE === 'live' && ['published', 'already-published'].includes(result.action)) {
      delivered.add(key);
      state.delivered = [...delivered].slice(-500);
      state.updatedAt = nowISO();
      writeJson(STATE_FILE, encrypt(state));
    }
  }

  if (sourceMismatches.length) {
    console.warn(`Staff cross-source advisory mismatches: ${sourceMismatches.length} (identity details withheld).`);
  }

  const counts = {
    joined: changes.filter((event) => event.type === 'staff_joined').length,
    promotions: changes.filter((event) => event.type === 'staff_promoted').length,
    positionChanges:changes.filter(event=>event.type==='staff_position_changed').length,
    reviewRequired:detection.reviews.length,
    left: changes.filter((event) => event.type === 'staff_left').length
  };

  if (MODE === 'live') {
    const nextAt=nowISO();
    // Commit the observation exactly once with the advanced membership baseline.
    state.statistics=recordStaffStatistics(state.statistics||null,{at:nextAt,priorAt:state.baselineAt,
      previousStaff:state.members.filter(member=>member.currentStaff!==false).length,currentStaff:currentStaff.length,counts});
    state.members = detection.nextMembers;
    state.baselineAt=nextAt;
    state.reviewQueue=[...(state.reviewQueue||[]),...detection.reviews.map(review=>({...review,observedAt:state.baselineAt}))];
    state.updatedAt = nowISO();
    state.delivered = [...delivered].slice(-500);
    writeJson(STATE_FILE, encrypt(state));
  }

  writeJson(SUMMARY_FILE, {
    version: 1,
    mode: MODE,
    updatedAt: nowISO(),
    currentStaff: currentStaff.length,
    staffWithConcretePosition:currentStaff.filter(member=>positionsOf(member.staffRoleDetails).length>0).length,
    staffWithKnownDepartment:currentStaff.filter(member=>member.departments.length>0).length,
    authority: 'discord',
    ...crossCheckSummary(currentStaff,crossCheck,sourceMismatches.length),
    // Do not serialize per-person mismatch details in the public aggregate summary.
    ...counts,
    published,
    duplicatesSuppressed: duplicate,
    dryRunPosts: dryRun,
    baselineCreated: false,
    positionSchema:POSITION_SCHEMA,
    positionBaselineMigrated:false,
    discordStatistics:MODE==='live'?projectStaffStatistics(state.statistics):null,
    pendingManualReviews:state.reviewQueue?.length||0,
    publicChannelId: String(channel.id),
    hierarchyRoles: [...hierarchyRoles.values()]
      .sort((a, b) => a.level - b.level)
      .map((entry) => ({ key: entry.key, label: entry.label, roleId: String(entry.role.id) }))
  });

  console.log(
    `Changes: joined ${counts.joined}, promotions ${counts.promotions}, left ${counts.left}.`
  );
  if(crossCheck){
    console.log(
      `Staff authority: Discord. TruckersMP is advisory-only. Discord ${currentStaff.length} Staff | ` +
      `TruckersMP ${crossCheck.currentTmpStaff.length} Staff | cross-confirmed ` +
      `${currentStaff.filter((person) => person.truckersmpVerified).length}.`
    );
    console.log(`Advisory TruckersMP mismatches: ${sourceMismatches.length + crossCheck.unresolved.length}.`);
  }else console.log('Staff authority: Discord-only; '+currentStaff.length+' observed Staff.');
  console.log(
    `Published: ${published}. Duplicate-suppressed: ${duplicate}. Dry-run posts: ${dryRun}.`
  );
  console.log(
    MODE === 'live'
      ? 'Public Staff Updates synchronization completed.'
      : 'DRY-RUN ONLY — no public Staff update messages were sent.'
  );
}

main().catch((error) => {
  console.error('Kings Public Staff Updates failed:', error.message);
  process.exit(1);
});

