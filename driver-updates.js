require('./kings-branding').installDiscordBranding();
const { resilientFetchJson } = require('./api-resilience');
const {validateOfficialRoster}=require('./official-driver-roster');
const {readCompleteGuildMembers}=require('./kings-discord-member-pagination');
const {currentDrivers,resolveDriverMembershipRoles}=require('./driver-welcome-register-review');
const {SOURCE:ROLE_OBSERVATION_SOURCE}=require('./driver-role-period-observations');
const {HIERARCHY}=require('./kings-staff-role-source');
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const {resolvePublisher,publishDriverBatch}=require('./driver-publication-proof');
const {loadRegister}=require('./driver-loyalty-register');
const {privateDriverIdentity}=require('./kings-data-sources');

// ======================================================
// KINGS LOGISTICS — DRIVER UPDATES
// Public-safe history + encrypted current member baseline.
// ======================================================

const KINGS_VTC_ID = 64284;
const HISTORY_RETENTION_DAYS = 730;

const MEMBERS_URL =
  `https://api.truckersmp.com/v2/vtc/${KINGS_VTC_ID}/members`;

const DISCORD_WEBHOOK_URL =
  process.env.DRIVER_UPDATES_WEBHOOK_URL;
// One official Kings banner for every public Driver / Staff update embed.
const KINGS_UPDATES_BANNER_URL = 'https://i.postimg.cc/9M1hrDM5/Kings-Logistics-Banner-1920px-1080px.png';

const DISCORD_BOT_TOKEN =
  process.env.DISCORD_BOT_TOKEN || null;

const DISCORD_GUILD_ID =
  process.env.DISCORD_GUILD_ID || '1114967437788577792';

const DISCORD_API =
  'https://discord.com/api/v10';

const DRIVER_STATE_KEY =
  process.env.DRIVER_STATE_KEY;

const STATE_FILE =
  path.join(__dirname, "data", "driver-members.json");

const HISTORY_FILE =
  path.join(__dirname, "data", "driver-history.json");

const SUMMARY_FILE =
  path.join(__dirname, "data", "driver-updates-summary.json");

const CHANGE_GUARD_FILE =
  path.join(__dirname, "data", "driver-change-guard.json");

const LOYALTY_MAPPING_FILE =
  path.join(__dirname, "data", "driver-loyalty-roles.json");

const DRIVER_AUTHORITY =
  'discord-driver-and-trial-role-v2';

function nowISO() {
  return new Date().toISOString();
}

function normalizeDate(value) {
  if (!value) return null;

  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? null
    : date.toISOString();
}

function escapeMarkdown(text = "") {
  return String(text)
    .replace(/\\/g, "\\\\")
    .replace(/\*/g, "\\*")
    .replace(/_/g, "\\_")
    .replace(/~/g, "\\~")
    .replace(/`/g, "\\`")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]");
}

function readJson(file, fallback) {
  if (!fs.existsSync(file)) {
    return fallback;
  }

  try {
    return JSON.parse(
      fs.readFileSync(file, "utf8")
    );
  } catch (error) {
    console.warn(
      `Could not read ${path.basename(file)}.`
    );

    return fallback;
  }
}

function writeJson(file, data) {
  fs.mkdirSync(
    path.dirname(file),
    { recursive: true }
  );

  fs.writeFileSync(
    file,
    JSON.stringify(data, null, 2) + "\n",
    "utf8"
  );
}

// ======================================================
// ENCRYPTED DRIVER MEMBER STATE
// ======================================================

function getEncryptionKey() {
  if (
    !DRIVER_STATE_KEY ||
    String(DRIVER_STATE_KEY).length < 32
  ) {
    throw new Error(
      "DRIVER_STATE_KEY is missing or too short. Use at least 32 characters."
    );
  }

  return crypto
    .createHash("sha256")
    .update("kings-driver-state-v1\0")
    .update(String(DRIVER_STATE_KEY))
    .digest();
}

function encryptState(state) {
  const iv =
    crypto.randomBytes(12);

  const cipher =
    crypto.createCipheriv(
      "aes-256-gcm",
      getEncryptionKey(),
      iv
    );

  const plaintext =
    Buffer.from(
      JSON.stringify(state),
      "utf8"
    );

  const ciphertext =
    Buffer.concat([
      cipher.update(plaintext),
      cipher.final()
    ]);

  const authTag =
    cipher.getAuthTag();

  return {
    version: 2,
    encrypted: true,
    algorithm: "aes-256-gcm",
    keyDerivation: "sha256-domain-separated-v1",
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
    ciphertext: ciphertext.toString("base64")
  };
}

function decryptState(container) {
  if (
    !container ||
    container.encrypted !== true ||
    container.algorithm !== "aes-256-gcm" ||
    !container.iv ||
    !container.authTag ||
    !container.ciphertext
  ) {
    return null;
  }

  try {
    const decipher =
      crypto.createDecipheriv(
        "aes-256-gcm",
        getEncryptionKey(),
        Buffer.from(
          container.iv,
          "base64"
        )
      );

    decipher.setAuthTag(
      Buffer.from(
        container.authTag,
        "base64"
      )
    );

    const plaintext =
      Buffer.concat([
        decipher.update(
          Buffer.from(
            container.ciphertext,
            "base64"
          )
        ),
        decipher.final()
      ]);

    const state =
      JSON.parse(
        plaintext.toString("utf8")
      );

    if (
      !state ||
      !Array.isArray(state.members)
    ) {
      throw new Error(
        "Decrypted Driver state is invalid."
      );
    }

    return state;
  } catch (error) {
    throw new Error(
      "Could not decrypt Driver member state. Check DRIVER_STATE_KEY."
    );
  }
}


function getDomainEncryptionKey(domain) {
  if (
    !DRIVER_STATE_KEY ||
    String(DRIVER_STATE_KEY).length < 32
  ) {
    throw new Error(
      "DRIVER_STATE_KEY is missing or too short. Use at least 32 characters."
    );
  }

  return crypto
    .createHash("sha256")
    .update(`${domain}\0`)
    .update(String(DRIVER_STATE_KEY))
    .digest();
}

function decryptDomainState(container, domain) {
  if (
    !container ||
    container.encrypted !== true ||
    container.algorithm !== "aes-256-gcm" ||
    !container.iv ||
    !container.authTag ||
    !container.ciphertext
  ) {
    return null;
  }

  const decipher =
    crypto.createDecipheriv(
      "aes-256-gcm",
      getDomainEncryptionKey(domain),
      Buffer.from(container.iv, "base64")
    );

  decipher.setAuthTag(
    Buffer.from(container.authTag, "base64")
  );

  const plaintext =
    Buffer.concat([
      decipher.update(
        Buffer.from(container.ciphertext, "base64")
      ),
      decipher.final()
    ]);

  return JSON.parse(
    plaintext.toString("utf8")
  );
}

function loadLoyaltyMappings() {
  const raw =
    readJson(
      LOYALTY_MAPPING_FILE,
      null
    );

  if (!raw) return [];

  try {
    const state =
      decryptDomainState(
        raw,
        'kings-driver-loyalty-roles-v1'
      );

    return Array.isArray(state?.mappings)
      ? state.mappings
      : [];
  } catch (error) {
    console.warn(
      `Could not read verified Driver Loyalty mappings: ${error.message}`
    );

    return [];
  }
}

function loadState() {
  const exists=fs.existsSync(STATE_FILE);
  const raw=readJson(STATE_FILE,null);
  if(exists&&(!raw||typeof raw!=='object'||Array.isArray(raw)))
    throw Error('Existing encrypted Driver baseline invalid; refusing reinitialization.');

  if (!raw) {
    return {
      state: null,
      needsMigration: false
    };
  }

  if (
    raw.encrypted === true &&
    raw.ciphertext
  ) {
    return {
      state: (()=>{const state=decryptState(raw);
        if(!state)throw Error('Existing encrypted Driver baseline invalid; refusing reinitialization.');
        return state;
      })(),
      needsMigration: false
    };
  }

  /*
    Backward-compatible private migration path.
    If an older plaintext state exists while the
    repository is still private, load it once and
    rewrite it encrypted after this run.
  */

  if (
    Array.isArray(raw.members)
  ) {
    return {
      state: raw,
      needsMigration: true
    };
  }

  /*
    Public-safe uninitialized placeholder.
    The first real run creates an encrypted baseline
    without sending Join / Leave messages.
  */

  if(raw.encrypted!==false||raw.totalMembers!==0)
    throw Error('Unrecognized Driver baseline; manual recovery required.');
  return {
    state: null,
    needsMigration: false
  };
}

function saveState(members, pendingDepartures = [], publicationReceipts = []) {
  const state = {
    version: 3,
    authority: DRIVER_AUTHORITY,
    truckersmpCrossCheckMode: 'advisory-only',
    updatedAt: nowISO(),
    totalMembers: members.length,
    members,
    // Former Driver/Trial members remain encrypted here while another Kings
    // role is still present. Never count these in active Driver statistics.
    pendingDepartures,
    // Private readback receipts travel only inside this encrypted baseline.
    publicationReceipts:publicationReceipts.slice(-256)
  };

  writeJson(
    STATE_FILE,
    encryptState(state)
  );

  console.log(
    "Encrypted Driver member state saved."
  );
}

// ======================================================
// LOAD CURRENT KINGS MEMBERS
// ======================================================

async function getCurrentMembers() {
  console.log(
    "Loading Kings Logistics VTC members with API resilience..."
  );

  const data = await resilientFetchJson(
    MEMBERS_URL,
    {
      label: 'truckersmp-vtc-members',
      retries: 3,
      timeoutMs: 15000,
      fetchOptions: {
        headers: {
          Accept: "application/json",
          "User-Agent":
            "Kings Logistics Driver Automation"
        }
      },
      validateJson: (payload) =>
        Boolean(
          payload &&
          payload.response &&
          Array.isArray(payload.response.members)
        )
    }
  );

  const members =
    validateOfficialRoster(data,{details:true})
      .map(member => ({
        tmpId:
          Number(member.user_id),

        vtcMemberId:
          Number(member.id),

        username:
          String(
            member.username || ""
          ).trim(),

        joinDate:
          normalizeDate(
            member.joinDate
          )
      }))
      .sort(
        (a, b) =>
          a.tmpId - b.tmpId
      );

  if (members.length === 0) {
    throw new Error(
      "Safety stop: TruckersMP returned an empty Kings member list."
    );
  }

  console.log(
    `Current Kings members: ${members.length}`
  );

  return members;
}

// ======================================================
// PUBLIC-SAFE DRIVER HISTORY
// ======================================================

function loadHistory(currentDrivers) {
  const history =
    readJson(
      HISTORY_FILE,
      null
    );

  if (
    history &&
    history.version === 2 &&
    Array.isArray(
      history.events
    )
  ) {
    history.members = [];
    history.currentDrivers =
      currentDrivers;

    return history;
  }

  if(fs.existsSync(HISTORY_FILE))throw Error('Existing Driver history invalid; refusing reinitialization.');
  const createdAt =
    nowISO();

  return {
    version: 2,
    initializedAt: createdAt,
    updatedAt: createdAt,
    currentDrivers,
    members: [],
    events: []
  };
}

function saveHistory(
  history,
  currentDrivers
) {
  const cutoff =
    Date.now() -
    HISTORY_RETENTION_DAYS *
      24 *
      60 *
      60 *
      1000;

  history.events =
    history.events.filter(
      event => {
        const time =
          new Date(
            event.occurredAt
          ).getTime();

        return (
          Number.isFinite(time) &&
          time >= cutoff
        );
      }
    );

  history.members = [];
  history.currentDrivers =
    currentDrivers;
  history.updatedAt =
    nowISO();

  writeJson(
    HISTORY_FILE,
    history
  );

  console.log(
    "Public-safe Driver History saved."
  );
}

function saveDriverUpdatesSummary(currentMembers, tmpMembers, driverRole, identitySourceStatus='unavailable', discordOnly=false) {
  const available=Array.isArray(tmpMembers);
  const core = {
    version: 1,
    authority: DRIVER_AUTHORITY,
    currentDrivers: currentMembers.length, // compatibility: total Driver + Trial memberships
    currentFullDrivers: currentMembers.filter((member) => member.membershipRole === 'driver').length,
    currentTrialDrivers: currentMembers.filter((member) => member.membershipRole === 'trial').length,
    discordDriverRoleId: String(driverRole?.id || ''),
    discordDriverRoleName: String(driverRole?.name || ''),
    truckersmpAdvisoryDrivers: available?tmpMembers.length:null,
    truckersmpAdvisoryStatus:discordOnly?'not-applicable-discord-only':available?'available':'unavailable',
    safelyMatchedToTruckersmp: available&&identitySourceStatus==='verified-register'?currentMembers.filter((member) => member.truckersmpVerified).length:null,
    identitySourceStatus
  };

  const previous = readJson(SUMMARY_FILE, null);
  const previousCore = previous && typeof previous === 'object'
    ? {
        version: previous.version,
        authority: previous.authority,
        currentDrivers: previous.currentDrivers,
        currentFullDrivers: previous.currentFullDrivers,
        currentTrialDrivers: previous.currentTrialDrivers,
        discordDriverRoleId: previous.discordDriverRoleId,
        discordDriverRoleName: previous.discordDriverRoleName,
        truckersmpAdvisoryDrivers: previous.truckersmpAdvisoryDrivers,
        truckersmpAdvisoryStatus: previous.truckersmpAdvisoryStatus,
        safelyMatchedToTruckersmp: previous.safelyMatchedToTruckersmp,
        identitySourceStatus: previous.identitySourceStatus
      }
    : null;

  // Current Discord observation is refreshed at most hourly when unchanged,
  // and immediately on any real change. An old matching count is not fresh proof.
  const previousAt=Date.parse(previous?.updatedAt||'');
  const heartbeatDue=discordOnly&&(!Number.isFinite(previousAt)||previousAt>Date.now()||Date.now()-previousAt>=60*60000);
  if (!heartbeatDue && previousCore && JSON.stringify(previousCore) === JSON.stringify(core)) {
    return false;
  }

  writeJson(SUMMARY_FILE, {
    ...core,
    updatedAt: nowISO(),
    note: discordOnly?'Discord-only Driver and Trial role membership; combined and separate counts, no external platform lookup.': 'Discord Kings Driver and Kings Trial roles are authoritative. currentDrivers is the combined total; TruckersMP roster is advisory only; null means unavailable, not zero.'
  });

  console.log(
    `Driver Updates summary saved: Discord ${core.currentDrivers}; TruckersMP advisory ${core.truckersmpAdvisoryDrivers??'unavailable'}; matched ${core.safelyMatchedToTruckersmp??'unavailable'}.`
  );

  return true;
}

function appendAnonymousEvents(
  history,
  type,
  count,
  occurredAt,
  discordOnly=false
) {
  for (
    let i = 0;
    i < count;
    i++
  ) {
    history.events.push({
      type,
      occurredAt,
      ...(discordOnly?{source:ROLE_OBSERVATION_SOURCE}:{})
    });
  }
}


function memberSnapshotFingerprint(currentMembers) {
  const stable = currentMembers
    .map((member) =>
      member.discordUserId
        ? `discord:${member.discordUserId}:${member.membershipRole||'unknown'}`
        : Number.isFinite(Number(member.tmpId))
          ? `tmp:${Number(member.tmpId)}`
          : null
    )
    .filter(Boolean)
    .sort()
    .join(',');

  return crypto
    .createHash('sha256')
    .update(`kings-driver-change-guard-v1\0${stable}`)
    .digest('hex');
}

function clearChangeGuard() {
  if (!fs.existsSync(CHANGE_GUARD_FILE)) return;

  try {
    fs.unlinkSync(CHANGE_GUARD_FILE);
  } catch (error) {
    console.warn(`Could not clear Driver change guard: ${error.message}`);
  }
}

function destructiveChangeConfirmed(oldMembers, currentMembers, changes) {
  const oldCount = oldMembers.length;
  const currentCount = currentMembers.length;
  const leftCount = changes.left.length;
  // Even a single removed membership must be observed twice before
  // committing the change or considering a public departure message.
  const significant = leftCount > 0;

  if (!significant) {
    clearChangeGuard();
    return true;
  }

  const fingerprint = memberSnapshotFingerprint(currentMembers);
  const previous = readJson(CHANGE_GUARD_FILE, null);
  const now = Date.now();
  const previousObserved = previous?.observedAt
    ? new Date(previous.observedAt).getTime()
    : 0;
  const stillFresh =
    Number.isFinite(previousObserved) &&
    previousObserved > 0 &&
    now - previousObserved <= 2 * 60 * 60 * 1000;

  if (
    previous?.fingerprint === fingerprint &&
    previous?.oldCount === oldCount &&
    previous?.currentCount === currentCount &&
    stillFresh
  ) {
    console.warn(
      `Driver destructive-change guard confirmed the same ${leftCount}-leave snapshot on a second poll.`
    );
    clearChangeGuard();
    return true;
  }

  writeJson(
    CHANGE_GUARD_FILE,
    {
      version: 1,
      observedAt: nowISO(),
      oldCount,
      currentCount,
      leftCount,
      fingerprint
    }
  );

  console.warn(
    `Safety hold: ${leftCount} Driver membership loss(es) detected (${oldCount} -> ${currentCount}). ` +
    'No departure notices or permanent state changes until a second matching poll.'
  );

  return false;
}

// ======================================================
// DISCORD DRIVER AUTHORITY
// ======================================================

function normalizeIdentity(value = "") {
  return String(value)
    .normalize("NFKC")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

function normalizeRoleName(value = "") {
  return String(value)
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

async function discordGet(pathname) {
  if (!DISCORD_BOT_TOKEN) {
    throw new Error(
      "DISCORD_BOT_TOKEN is missing for Discord-authoritative Driver Updates."
    );
  }

  const response =
    await fetch(
      `${DISCORD_API}${pathname}`,
      {
        method: "GET",
        headers: {
          Authorization:
            `Bot ${DISCORD_BOT_TOKEN}`,
          "User-Agent":
            "Kings Logistics Driver Updates/3.0"
        },
        signal:
          AbortSignal.timeout(15000)
      }
    );

  const text =
    await response.text();

  if (!response.ok) {
    throw new Error(
      `Driver Updates Discord read failed: HTTP ${response.status} (source and payload withheld).`
    );
  }

  if (!text) return null;

  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function listDiscordMembers() {
  const members = await readCompleteGuildMembers(discordGet, DISCORD_GUILD_ID);
  return members.filter(member => !member.user.bot);
}

function memberIdentityValues(
  member
) {
  return [
    member?.nick,
    member?.user?.global_name,
    member?.user?.username
  ]
    .map(
      normalizeIdentity
    )
    .filter(Boolean);
}

function buildTmpEnrichment(
  tmpMembers,
  loyaltyMappings,
  discordMembers
) {
  const byDiscord =
    new Map();

  const tmpById =
    new Map(
      tmpMembers.map(
        member => [
          Number(member.tmpId),
          member
        ]
      )
    );

  for (
    const mapping
    of loyaltyMappings
  ) {
    const tmpId =
      Number(
        mapping?.tmpId
      );

    const discordUserId =
      String(
        mapping?.discordUserId || ""
      );

    if (
      !Number.isFinite(tmpId) ||
      !/^\d{15,22}$/.test(
        discordUserId
      ) ||
      !tmpById.has(tmpId)
    ) {
      continue;
    }

    byDiscord.set(
      discordUserId,
      {
        ...tmpById.get(tmpId),
        matchSource:
          "verified-driver-mapping"
      }
    );
  }

  const identityIndex =
    new Map();

  for (
    const member
    of discordMembers
  ) {
    for (
      const identity
      of new Set(
        memberIdentityValues(
          member
        )
      )
    ) {
      const ids =
        identityIndex.get(
          identity
        ) ||
        new Set();

      ids.add(
        String(
          member.user.id
        )
      );

      identityIndex.set(
        identity,
        ids
      );
    }
  }

  for (
    const tmp
    of tmpMembers
  ) {
    if (
      [...byDiscord.values()]
        .some(
          entry =>
            Number(entry.tmpId) ===
            Number(tmp.tmpId)
        )
    ) {
      continue;
    }

    const matches =
      [
        ...(
          identityIndex.get(
            normalizeIdentity(
              tmp.username
            )
          ) ||
          []
        )
      ];

    if (
      matches.length === 1 &&
      !byDiscord.has(
        String(
          matches[0]
        )
      )
    ) {
      byDiscord.set(
        String(
          matches[0]
        ),
        {
          ...tmp,
          matchSource:
            "unique-exact-name-match"
        }
      );
    }
  }

  return byDiscord;
}

// Read-only exact joins between the private Management identity register and
// the current official VTC roster. No names, guesses or writes are involved.
function buildRegisterTmpEnrichment(tmpMembers,register,discordMembers){
  const byTmp=new Map(),byDiscord=new Map();
  for(const member of tmpMembers){
    const id=String(member?.tmpId||'');
    if(!/^[1-9]\d{0,17}$/.test(id)||byTmp.has(id))
      throw Error('Invalid or ambiguous official VTC identity source.');
    byTmp.set(id,member);
  }
  for(const member of discordMembers){
    const id=String(member?.user?.id||'');
    const identity=privateDriverIdentity(register,id);
    const tmp=identity?.platformIds?.truckersmp;
    if(tmp&&byTmp.has(tmp))byDiscord.set(id,{...byTmp.get(tmp),matchSource:'management-private-register'});
  }
  return byDiscord;
}

async function getDiscordAuthoritativeDrivers(
  tmpMembers,{discordOnly=false}={}
) {
  const [
    roles,
    discordMembers
  ] =
    await Promise.all([
      discordGet(
        `/guilds/${DISCORD_GUILD_ID}/roles`
      ),
      listDiscordMembers()
    ]);

  const {driverRole,trialRole}=resolveDriverMembershipRoles(roles,{requireTrial:true});
  const authoritativeRoster=currentDrivers(roles,discordMembers);
  const byDiscordId=new Map(discordMembers.map(member=>[String(member.user.id),member]));
  const membershipById=new Map(authoritativeRoster.map(row=>[row.discordId,row.role]));
  const selectedMembers=authoritativeRoster.map(row=>byDiscordId.get(row.discordId));

  // Only the permission-validated Management register can assert a link.
  // The old loyalty cache and exact nickname matching are not identity proof.
  // An unavailable register must not stop Discord role-based membership updates.
  let enrichment=new Map(),identitySourceStatus=discordOnly?'not-applicable-discord-only':'unavailable';
  if(!discordOnly)try{
    const bot=await discordGet('/users/@me');
    if(!/^\d{17,20}$/.test(String(bot?.id||'')))throw Error('Driver identity reader unavailable.');
    const register=await loadRegister(discordGet,DISCORD_GUILD_ID,roles,discordMembers,bot.id,{
      channelId:process.env.DRIVER_LOYALTY_REGISTER_CHANNEL_ID||'1572736232969084948'
    });
    if(register.enabled){
      if(Array.isArray(tmpMembers))enrichment=buildRegisterTmpEnrichment(tmpMembers,register,discordMembers);
      identitySourceStatus='verified-register';
    }
  }catch{
    console.warn('Private Driver identity register unavailable; no unverified platform links used.');
  }

  const drivers =
    selectedMembers
      .map(member => {
        const discordUserId =
          String(
            member.user.id
          );

        const tmp =
          enrichment.get(
            discordUserId
          ) ||
          null;

        return {
          discordUserId,
          membershipRole: membershipById.get(discordUserId)==='Driver'?'driver':'trial',
          username:
            String(
              member.nick ||
              member.user.global_name ||
              member.user.username ||
              discordUserId
            ).trim(),
          tmpId:
            Number.isFinite(
              Number(
                tmp?.tmpId
              )
            )
              ? Number(
                  tmp.tmpId
                )
              : null,
          vtcMemberId:
            Number.isFinite(
              Number(
                tmp?.vtcMemberId
              )
            )
              ? Number(
                  tmp.vtcMemberId
                )
              : null,
          joinDate:
            tmp?.joinDate ||
            null,
          truckersmpUsername:
            tmp?.username ||
            null,
          truckersmpVerified:
            Boolean(tmp),
          truckersmpMatchSource:
            tmp?.matchSource ||
            null
        };
      })
      .sort(
        (a, b) =>
          a.discordUserId.localeCompare(
            b.discordUserId
          )
      );

  return {
    drivers,
    driverRole,
    trialRole,
    discordMembers,
    guildRoles: roles,
    enrichment,
    identitySourceStatus
  };
}

function compareDiscordDrivers(
  oldMembers,
  currentMembers
) {
  const oldMap =
    new Map(
      oldMembers
        .filter(
          member =>
            member.discordUserId
        )
        .map(
          member => [
            String(
              member.discordUserId
            ),
            member
          ]
        )
    );

  const currentMap =
    new Map(
      currentMembers.map(
        member => [
          String(
            member.discordUserId
          ),
          member
        ]
      )
    );

  const joined = [];
  const left = [];
  const renamed = [];
  const transitions = [];

  for (
    const [
      discordUserId,
      member
    ]
    of currentMap
  ) {
    if (
      !oldMap.has(
        discordUserId
      )
    ) {
      joined.push(
        member
      );
      continue;
    }

    const oldMember =
      oldMap.get(
        discordUserId
      );

    if (oldMember.membershipRole && oldMember.membershipRole !== member.membershipRole) {
      transitions.push({ ...member, oldMembershipRole: oldMember.membershipRole });
    }

    if (
      oldMember.username !==
      member.username
    ) {
      renamed.push({
        discordUserId,
        oldUsername:
          oldMember.username,
        newUsername:
          member.username
      });
    }
  }

  for (
    const [
      discordUserId,
      member
    ]
    of oldMap
  ) {
    if (
      !currentMap.has(
        discordUserId
      )
    ) {
      left.push(
        member
      );
    }
  }

  return {
    joined,
    left,
    renamed,
    transitions
  };
}

function logTruckersMpAdvisories(changes,tmpMembers) {
  if(!Array.isArray(tmpMembers)){
    console.warn('TruckersMP advisory roster unavailable; Discord membership remains authoritative.');
    return;
  }
  const currentTmpIds=new Set(tmpMembers.map(member=>Number(member.tmpId)).filter(Number.isFinite));
  const unmatchedJoins=changes.joined.filter(member=>!member.truckersmpVerified).length;
  const stillListed=changes.left.filter(member=>member.truckersmpMatchSource==='management-private-register'&&
    member.tmpId!==null&&currentTmpIds.has(Number(member.tmpId))).length;
  // Do not leak member names, Discord IDs or linked platform IDs in public CI.
  console.log('TruckersMP advisory mismatches (aggregates only): unmatched Discord joins '+unmatchedJoins+
    '; verified former Discord members still listed '+stillListed+'.');
}

// ======================================================
// MEMBER COMPARISON
// ======================================================

function compareMembers(
  oldMembers,
  currentMembers
) {
  const oldMap =
    new Map(
      oldMembers.map(
        member => [
          Number(member.tmpId),
          member
        ]
      )
    );

  const currentMap =
    new Map(
      currentMembers.map(
        member => [
          Number(member.tmpId),
          member
        ]
      )
    );

  const joined = [];
  const left = [];
  const renamed = [];

  for (
    const [tmpId, member]
    of currentMap
  ) {
    if (
      !oldMap.has(tmpId)
    ) {
      joined.push(member);
      continue;
    }

    const oldMember =
      oldMap.get(tmpId);

    if (
      oldMember.username !==
      member.username
    ) {
      renamed.push({
        tmpId,
        oldUsername:
          oldMember.username,
        newUsername:
          member.username
      });
    }
  }

  for (
    const [tmpId, member]
    of oldMap
  ) {
    if (
      !currentMap.has(tmpId)
    ) {
      left.push(member);
    }
  }

  return {
    joined,
    left,
    renamed
  };
}

function validateMemberChange(
  oldMembers,
  currentMembers
) {
  if (
    oldMembers.length >= 20 &&
    currentMembers.length <
      oldMembers.length * 0.5
  ) {
    throw new Error(
      `Safety stop: Member count suddenly changed from ` +
      `${oldMembers.length} to ${currentMembers.length}. ` +
      "This is treated as an untrusted API snapshot. No Driver Updates were processed."
    );
  }

  if (
    oldMembers.length >= 10 &&
    currentMembers.length === 0
  ) {
    throw new Error(
      "Safety stop: Discord returned zero Kings Driver or Trial members. No Driver Updates were processed."
    );
  }
}

// ======================================================
// DISCORD
// ======================================================

function getProfileUrl(tmpId) {
  return `https://truckersmp.com/user/${tmpId}`;
}

function validDiscordMentionId(member) {
  // Only genuine Discord snowflakes from the authoritative Driver roster
  // may create an actual user mention. Never interpolate arbitrary names.
  const id = String(member?.discordUserId || '').trim();
  return /^\d{17,20}$/.test(id) ? id : null;
}

function driverDisplay(member) {
  const discordId = validDiscordMentionId(member);
  const displayName = escapeMarkdown(
    member.truckersmpUsername ||
    member.username ||
    'Kings Driver'
  );
  const tmpId = Number(member.tmpId);
  const hasTmpProfile = Number.isSafeInteger(tmpId) && tmpId > 0;

  if (discordId) {
    // Keep the useful TMP profile as a secondary link, but always name the
    // actual Discord member first when the authoritative ID is available.
    return `<@${discordId}>${hasTmpProfile ? ` ([TruckersMP profile](${getProfileUrl(tmpId)}))` : ''}`;
  }

  if (hasTmpProfile) {
    return `**[${displayName}](${getProfileUrl(tmpId)})**`;
  }

  return `**${displayName}**`;
}

function buildJoinMessage(member) {
  return (
    `<:kings_arrow:1466617263699267694> ` +
    `Please welcome ${driverDisplay(member)} to the ` +
    `<:Kings_Logistics_Logo:1545254529648431124> ` +
    `**Kings Family** ` +
    `<:Kings_Logistics_Logo:1545254529648431124> ` +
    `as a **${member.membershipRole === 'trial' ? 'Trial Driver' : 'Driver'}**! ` +
    `We’re happy to have you with us — enjoy your time in the Kings Family! ` +
    `<:pepe_king:1465424883679891586>`
  );
}

// Kings membership is determined by Kings-affiliated Discord roles, not by
// TruckersMP presence and not by merely remaining on the Discord server.
// Some official Kings staff hierarchy roles do not contain "Kings" in the name.
const KINGS_TEAM_ROLES = new Set([
  ...HIERARCHY.map(normalizeRoleName),
  'ceo', 'founder ceo', 'ceo founder', 'coo', 'advisor', 'head management',
  'head staff', 'high staff', 'external staff', 'official streamer', 'staff trial',
  'human resources', 'hr', 'recruitment', 'recruiter',
  'driver operations', 'community support', 'event coordination',
  'events', 'development', 'media', 'creative design', 'add on', 'support community',
  ...['hr','human resources','events','event','media','add on','development','driver operations','support community']
    .flatMap(department=>['head of '+department,department+' manager',department+' director',department+' team lead'])
]);

function isKingsAffiliationRole(name) {
  const role = normalizeRoleName(name);
  return role === 'kings' ||
    role.startsWith('kings ') ||
    role.endsWith(' with kings') ||
    KINGS_TEAM_ROLES.has(role);
}

// true  = no remaining Kings affiliation (full departure)
// false = still has a Kings role
// null  = Discord role data is incomplete: never publish an exit
function isConfirmedKingsDeparture(member, discordMembers, guildRoles) {
  const id = String(member?.discordUserId || '');
  if (!id || !Array.isArray(discordMembers) ||
      !Array.isArray(guildRoles) || !guildRoles.length) return null;

  const guildMember = discordMembers.find(
    (item) => String(item?.user?.id || '') === id
  );
  if (!guildMember) return true; // left the Kings Discord entirely
  if (!Array.isArray(guildMember.roles)) return null;

  const rolesById = new Map(
    guildRoles.map((role) => [String(role.id), role])
  );

  for (const roleId of guildMember.roles) {
    const role = rolesById.get(String(roleId));
    // Unknown roles must not be guessed to be unrelated to Kings.
    if (!role) return null;
    if (isKingsAffiliationRole(role.name)) return false;
  }
  return true;
}

// Keep former Drivers in encrypted pending state when their Driver/Trial role
// disappears but other Kings roles remain. If their last Kings role disappears
// later, that must still be detected without a retroactive public backfill.
// Two separate valid Discord roster observations are required for an exit.
function planKingsDepartures(previousPending, newlyLeft, activeDrivers, discordMembers, guildRoles) {
  const activeIds = new Set(activeDrivers.map((item) => String(item.discordUserId)));
  const pendingById = new Map();

  for (const member of previousPending || []) {
    const id = String(member?.discordUserId || '');
    if (id && !activeIds.has(id)) pendingById.set(id, member);
  }
  for (const member of newlyLeft || []) {
    const id = String(member?.discordUserId || '');
    if (id && !activeIds.has(id) && !pendingById.has(id)) {
      pendingById.set(id, { ...member, noKingsRoleChecks: 0 });
    }
  }

  const pending = [];
  const departures = [];
  for (const member of pendingById.values()) {
    const absence = isConfirmedKingsDeparture(member, discordMembers, guildRoles);
    const noKingsRoleChecks = absence === true
      ? Math.min(2, (Number(member.noKingsRoleChecks) || 0) + 1)
      : 0;
    if (noKingsRoleChecks >= 2) departures.push(member);
    else pending.push({ ...member, noKingsRoleChecks });
  }
  return { pending, departures };
}

function buildDriverUpdateEmbed(type, member) {
  if (!['joined', 'promoted', 'departed'].includes(type)) {
    throw new Error('Unsupported public Driver update type.');
  }
  const joining = type === 'joined';
  const role = member.membershipRole === 'trial' ? 'Trial Driver' : 'Driver';
  const embed = {
    title: type === 'departed' ? '👑 Kings Logistics Member Update'
      : joining ? '👑 Welcome to the Kings Family!' : '🎉 Congratulations on Becoming a Kings Driver!',
    description: type === 'departed'
      ? `${driverDisplay(member)} is no longer part of **Kings Logistics**.\n\nThank you for your time in the **Kings Family**. We wish you all the best on the road ahead! <:kings_heart:1500949819110326352>`
      : joining
        ? `Please welcome ${driverDisplay(member)} to **Kings Logistics** as a **${role}**!\n\nWe're happy to have you with us. Enjoy your journeys and welcome to the **Kings Family**! <:kings_heart:1500949819110326352>`
        : `Congratulations to ${driverDisplay(member)} on becoming a **Kings Driver**!\n\nThank you for being part of our journey. We look forward to many more miles together! <:kings_heart:1500949819110326352>`,
    color: 0x182DFF,
    footer: { text: 'Kings Logistics • Driver Update' },
    timestamp: nowISO()
  };
  if (KINGS_UPDATES_BANNER_URL) {
    const banner = new URL(KINGS_UPDATES_BANNER_URL);
    if (banner.protocol !== 'https:') throw new Error('Kings Updates banner must use HTTPS.');
    embed.image = { url: banner.href };
  }
  return embed;
}

function buildDriverUpdatePayload(type, member) {
  const discordId = validDiscordMentionId(member);
  return {
    ...(discordId ? { content: `<@${discordId}>` } : {}),
    embeds: [buildDriverUpdateEmbed(type, member)],
    // Explicitly permit the one affected user only: never ping everyone,
    // here, roles, or an ID taken from a profile/name.
    allowed_mentions: { parse: [], users: discordId ? [discordId] : [] }
  };
}

async function sendDiscordMessage(
  payload, verifiedWebhookUrl=null
) {
  if (
    !DISCORD_WEBHOOK_URL
  ) {
    throw new Error(
      "DRIVER_UPDATES_WEBHOOK_URL is missing."
    );
  }

  const response =
    await fetch(
      verifiedWebhookUrl ? verifiedWebhookUrl+'?wait=true' : DISCORD_WEBHOOK_URL,
      {
        method:
          "POST",
        signal: AbortSignal.timeout(15000),
        redirect: 'error',

        headers: {
          "Content-Type":
            "application/json"
        },

        body:
          JSON.stringify({
            ...(typeof payload === 'string' ? { content: payload } : payload),
            // A mention is allowed only when content is *exactly* the one
            // validated Discord user token. The caller cannot pass broad pings.
            allowed_mentions: (() => {
              const body = typeof payload === 'string' ? { content: payload } : payload;
              const id = Array.isArray(body?.allowed_mentions?.users) &&
                body.allowed_mentions.users.length === 1
                ? String(body.allowed_mentions.users[0]) : null;
              return {
                parse: [],
                users: id && /^\d{17,20}$/.test(id) && body.content === `<@${id}>`
                  ? [id] : []
              };
            })()
          })
      }
    );

  if (!response.ok) {
    throw new Error(`Discord webhook failed: HTTP ${response.status} (payload withheld).`);
  }
  if(verifiedWebhookUrl){
    try{return await response.json();}catch{throw Error('Driver publication response invalid.');}
  }
}

// ======================================================
// MAIN
// ======================================================

async function checkDriverUpdates() {
  // TruckersMP enrichment is optional; a genuine outage must not delay
  // authoritative Discord membership synchronization or be reported as zero.
  const discordOnly=process.env.KINGS_MEMBER_UPDATES_MODE==='unified';
  let tmpMembers=null;
  // Unified Member Updates and HR/Driver membership have no platform dependency.
  if(!discordOnly)try{tmpMembers=await getCurrentMembers();}
  catch{console.warn('TruckersMP advisory roster unavailable; continuing with Discord.');}

  const discordAuthority =
    await getDiscordAuthoritativeDrivers(
      tmpMembers,{discordOnly}
    );

  const currentMembers =
    discordAuthority.drivers;

  console.log(
    "Driver authority: verified fixed Discord Driver and Trial roles."
  );

  console.log(
    `Current Discord-authoritative Kings Drivers: ${currentMembers.length}`
  );

  if(!discordOnly)console.log(
    `TruckersMP advisory roster: ${Array.isArray(tmpMembers)?tmpMembers.length:'unavailable'}`
  );

  if(!discordOnly)console.log(
    `Discord Drivers safely matched to TruckersMP: ${Array.isArray(tmpMembers)&&discordAuthority.identitySourceStatus==='verified-register'?currentMembers.filter(member=>member.truckersmpVerified).length:'unavailable'}/${currentMembers.length}`
  );

  const loadedState =
    loadState();

  const state =
    loadedState.state;

  const history =
    loadHistory(
      currentMembers.length
    );

  if (
    !state ||
    state.authority !==
      DRIVER_AUTHORITY ||
    !state.members.every(
      member =>
        member.discordUserId
    )
  ) {
    console.log(
      "Creating Discord-authoritative Driver Updates baseline."
    );

    saveDriverUpdatesSummary(currentMembers,tmpMembers,discordAuthority.driverRole,discordAuthority.identitySourceStatus,discordOnly);
    saveState(
      currentMembers
    );

    if (
      history.currentDrivers !==
      currentMembers.length
    ) {
      saveHistory(
        history,
        currentMembers.length
      );
    }

    console.log(
      "Authority migration completed. No public Join or Leave messages were posted."
    );

    return;
  }

  const oldMembers =
    state.members;

  validateMemberChange(
    oldMembers,
    currentMembers
  );

  const changes =
    compareDiscordDrivers(
      oldMembers,
      currentMembers
    );
  console.log(
    `Discord-authoritative Joined: ${changes.joined.length}`
  );

  console.log(
    `Discord-authoritative Left: ${changes.left.length}`
  );

  console.log(
    `Discord name changes: ${changes.renamed.length}`
  );

  if(!discordOnly)logTruckersMpAdvisories(
    changes,
    tmpMembers
  );

  const hasChanges =
    changes.joined.length > 0 ||
    changes.left.length > 0 ||
    changes.renamed.length > 0 ||
    changes.transitions.length > 0;

  if (
    !destructiveChangeConfirmed(
      oldMembers,
      currentMembers,
      changes
    )
  ) {
    return;
  }

  // Do not persist a misleading count from an unconfirmed destructive poll.
  saveDriverUpdatesSummary(currentMembers,tmpMembers,discordAuthority.driverRole,discordAuthority.identitySourceStatus,discordOnly);
  const previousPending = Array.isArray(state.pendingDepartures)
    ? state.pendingDepartures : [];
  const departurePlan = planKingsDepartures(
    previousPending, changes.left, currentMembers,
    discordAuthority.discordMembers, discordAuthority.guildRoles
  );
  const pendingChanged =
    JSON.stringify(previousPending) !== JSON.stringify(departurePlan.pending);

  if (!hasChanges && !pendingChanged && !departurePlan.departures.length) {
    if (history.currentDrivers !== currentMembers.length) {
      saveHistory(history, currentMembers.length);
    }
    // Refresh private enrichment without creating membership events. Never
    // retain a legacy nickname-based match as a verified platform identity.
    if(Array.isArray(tmpMembers)&&discordAuthority.identitySourceStatus==='verified-register'&&
       JSON.stringify(oldMembers)!==JSON.stringify(currentMembers))
      saveState(currentMembers,previousPending,state.publicationReceipts||[]);
    console.log("No new Driver changes or Kings departure confirmations.");
    return;
  }

  // Public updates: welcome, Trial -> Driver, confirmed full Kings exit.
  // Removing an individual Driver/Trial role is never an exit notification.
  const events=[];
  for(const member of changes.joined)events.push({type:'joined',memberId:member.discordUserId,payload:buildDriverUpdatePayload('joined', member)});
  for(const member of changes.transitions){
    if(member.oldMembershipRole==='trial'&&member.membershipRole==='driver')
      events.push({type:'promoted',memberId:member.discordUserId,payload:buildDriverUpdatePayload('promoted', member)});
  }
  for(const member of departurePlan.departures){
    // Historical cache may contain name-only matches; do not expose those
    // profile links in a real departure announcement.
    const safeMember=member.truckersmpMatchSource==='management-private-register'?member:{...member,tmpId:null,truckersmpVerified:false};
    events.push({type:'departed',memberId:member.discordUserId,payload:buildDriverUpdatePayload('departed', safeMember)});
  }
  const previousReceipts=state.publicationReceipts??[];
  if(!Array.isArray(previousReceipts))throw Error('Invalid encrypted Driver publication receipts.');
  let receipts=[];
  if(events.length && process.env.KINGS_MEMBER_UPDATES_MODE!=='unified'){
    const publisher=await resolvePublisher({url:DISCORD_WEBHOOK_URL,guildId:DISCORD_GUILD_ID,getDiscord:discordGet});
    receipts=await publishDriverBatch({events,key:DRIVER_STATE_KEY,baselineAt:state.updatedAt,publisher,
      getDiscord:discordGet,send:sendDiscordMessage});
    console.log('Verified Driver publication receipts: '+receipts.length+' (private encrypted evidence).');
  }

  const detectedAt =
    nowISO();

  // Anonymous Driver history stays tied to Driver/Trial roster changes,
  // not to a later farewell after the last other Kings role disappears.
  if (hasChanges) {
    appendAnonymousEvents(history, "join", changes.joined.length, detectedAt,discordOnly);
    appendAnonymousEvents(history, "leave", changes.left.length, detectedAt,discordOnly);
    appendAnonymousEvents(history, "name_change", changes.renamed.length, detectedAt,discordOnly);
    appendAnonymousEvents(history, "role_transition", changes.transitions.length, detectedAt,discordOnly);
    saveHistory(history, currentMembers.length);
  } else if (history.currentDrivers !== currentMembers.length) {
    saveHistory(history, currentMembers.length);
  }

  saveState(currentMembers, departurePlan.pending,[...previousReceipts,...receipts]);
}

async function start() {
  console.log(
    "=================================="
  );

  console.log(
    "Kings Logistics Driver Automation"
  );

  console.log(
    "=================================="
  );

  await checkDriverUpdates();

  console.log(
    "Kings Driver Automation completed successfully."
  );
}

start().catch(() => {
  console.error(
    "Kings Driver Automation failed:"
  );

  console.error("DRIVER_UPDATE_SOURCE_OR_DELIVERY_UNVERIFIED");
  process.exit(1);
});

