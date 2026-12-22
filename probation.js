require('./kings-branding').installDiscordBranding();
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const {parseRoster}=require("./kings-vtc-register-contract");

// ======================================================
// KINGS LOGISTICS — DRIVER PROBATION TRACKER
// Public-safe state: no usernames or TMP IDs are persisted.
// ======================================================

const KINGS_VTC_ID = 64284;
const PROBATION_DAYS = 7;

const MEMBERS_URL =
  `https://api.truckersmp.com/v2/vtc/${KINGS_VTC_ID}/members`;

const DRIVER_STATE_KEY = process.env.DRIVER_STATE_KEY;
const DISCORD_BOT_TOKEN = process.env.DISCORD_BOT_TOKEN || null;
const DISCORD_GUILD_ID = process.env.DISCORD_GUILD_ID || "1114967437788577792";
const HR_LEADERSHIP_CHANNEL_ID = process.env.HR_LEADERSHIP_CHANNEL_ID || null;
const HR_LEADERSHIP_CHANNEL_NAME = process.env.HR_LEADERSHIP_CHANNEL_NAME || "hr-leadership";
const DISCORD_API = "https://discord.com/api/v10";

const STATE_FILE =
  path.join(__dirname, "data", "probation-state.json");

function nowISO() {
  return new Date().toISOString();
}

function normalizeDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function readJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`Invalid state ${path.basename(file)}; refusing to reset it: ${error.message}`);
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n", "utf8");
}

function getProbationKey() {
  if (!DRIVER_STATE_KEY || String(DRIVER_STATE_KEY).length < 32) {
    throw new Error("DRIVER_STATE_KEY is missing or too short. Use at least 32 characters.");
  }

  return crypto
    .createHash("sha256")
    .update("kings-probation-state-v1\\0")
    .update(String(DRIVER_STATE_KEY))
    .digest();
}

function trialEvidenceKey() {
  // Domain-separated from the existing public-safe legacy notification keys.
  return crypto.createHmac('sha256',getProbationKey()).update('kings-driver-trial-evidence-v1').digest();
}

function membershipKey(tmpId, joinedAt) {
  return crypto
    .createHmac("sha256", getProbationKey())
    .update(`${tmpId}:${joinedAt}`)
    .digest("hex");
}

function probationDue(joinedAt) {
  const time = new Date(joinedAt).getTime();
  if (!Number.isFinite(time)) return false;
  return Date.now() >= time + PROBATION_DAYS * 24 * 60 * 60 * 1000;
}

function toUnixTimestamp(dateString) {
  const time = new Date(dateString).getTime();
  return Number.isFinite(time) ? Math.floor(time / 1000) : null;
}

function getProfileUrl(tmpId) {
  return `https://truckersmp.com/user/${tmpId}`;
}

function escapeMarkdown(value = "") {
  return String(value).replace(/([\\`*_{}\[\]()#+\-.!|>])/g, "\\$1");
}

async function getCurrentMembers() {
  const response = await fetch(MEMBERS_URL, {
    headers: {
      Accept: "application/json",
      "User-Agent": "Kings Logistics Probation Tracker/2.0"
    },
    signal: AbortSignal.timeout(15000)
  });

  if (!response.ok) {
    throw new Error(`TruckersMP members request failed: HTTP ${response.status}`);
  }

  const data = await response.json();
  const members = parseRoster(data);
  if (members.some(member => !member.username)) {
    throw Error("Official Kings VTC roster has missing notification names.");
  }
  // Existing HMAC key uses the TMP membership ID and canonical UTC instant.
  // This is an advisory VTC clock only, not a Kings original/admission date.
  return members.map(member => ({
    tmpId: member.tmpId,
    username: member.username,
    joinedAt: member.joinedAt.toISOString()
  }));
}

function validateState(state) {
  if (!state || state.version !== 3 || !Array.isArray(state.notified)) {
    throw new Error("Invalid probation-state.json schema; refusing to reset it.");
  }

  const seen = new Set();
  for (const item of state.notified) {
    if (!item || typeof item.key !== "string" || !/^[a-f0-9]{64}$/.test(item.key) || seen.has(item.key)) {
      throw new Error("Invalid or duplicate probation-state.json notification key; refusing to reset it.");
    }
    seen.add(item.key);
    if (item.notifiedAt !== null && (typeof item.notifiedAt !== "string" || normalizeDate(item.notifiedAt) !== item.notifiedAt)) {
      throw new Error("Invalid probation-state.json notification timestamp; refusing to reset it.");
    }
  }

  if (state.initializedAt !== null && (typeof state.initializedAt !== "string" || normalizeDate(state.initializedAt) !== state.initializedAt)) {
    throw new Error("Invalid probation-state.json initializedAt; refusing to reset it.");
  }
  if (state.updatedAt !== null && (typeof state.updatedAt !== "string" || normalizeDate(state.updatedAt) !== state.updatedAt)) {
    throw new Error("Invalid probation-state.json updatedAt; refusing to reset it.");
  }

  return state;
}

function loadState() {
  const state = readJson(STATE_FILE, null);
  if (!state) {
    return {
      version: 3,
      initializedAt: null,
      updatedAt: null,
      notified: []
    };
  }
  validateState(state);
  if(Object.prototype.hasOwnProperty.call(state,'trialEvidence'))
    state.trialEvidence=require('./driver-trial-review').openTrialEvidence(state.trialEvidence,trialEvidenceKey());
  return state;
}

function saveState(state) {
  state.updatedAt = nowISO();
  const persisted={...state};
  if(Object.prototype.hasOwnProperty.call(state,'trialEvidence'))
    persisted.trialEvidence=require('./driver-trial-review').sealTrialEvidence(state.trialEvidence,trialEvidenceKey());
  writeJson(STATE_FILE, persisted);
  if(JSON.stringify(loadState())!==JSON.stringify(state))
    throw Error("Probation state readback unverified.");
  console.log("Public-safe probation state saved and readback verified.");
}

async function discord(pathname, options = {}) {
  if (!DISCORD_BOT_TOKEN) throw new Error("DISCORD_BOT_TOKEN is missing.");
  const method = String(options.method || "GET").toUpperCase();

  // HARD SAFETY GUARD: Probation automation may only read Discord data and
  // post an advisory reminder. It cannot modify members, roles, kicks, bans,
  // permissions, or any other personnel setting.
  if (method !== "GET") {
    const allowedWrite = /^\/channels\/\d+\/messages$/.test(pathname) && method === "POST";
    if (!allowedWrite) throw new Error(`Safety guard blocked Discord write: ${method} ${pathname}`);
  }

  const headers = {
    Authorization: `Bot ${DISCORD_BOT_TOKEN}`,
    "User-Agent": "Kings Logistics Probation Tracker/2.0"
  };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";

  const response = await fetch(`${DISCORD_API}${pathname}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(15000)
  });

  if (!response.ok) {
    throw new Error(`Probation Discord request failed (HTTP ${response.status}, ${method}).`);
  }

  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function normalizeChannelName(value = "") {
  return String(value)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-");
}

async function resolveHrChannel() {
  const validTextChannel = channel => channel && /^\d{17,20}$/.test(String(channel.id || "")) &&
    [0, 5].includes(channel.type);
  if (HR_LEADERSHIP_CHANNEL_ID) {
    const channel = await discord(`/channels/${HR_LEADERSHIP_CHANNEL_ID}`);
    if (!validTextChannel(channel) || channel.id !== HR_LEADERSHIP_CHANNEL_ID ||
        channel.guild_id !== DISCORD_GUILD_ID) {
      throw new Error("HR Leadership configured channel identity is invalid.");
    }
    return channel;
  }

  const channels = await discord(`/guilds/${DISCORD_GUILD_ID}/channels`);
  if (!Array.isArray(channels)) throw new Error("HR Leadership channel list is invalid.");
  const wanted = normalizeChannelName(HR_LEADERSHIP_CHANNEL_NAME).replace(/^-+|-+$/g, "");
  const exact = channels.filter(channel => validTextChannel(channel) &&
    (!channel.guild_id || channel.guild_id === DISCORD_GUILD_ID) &&
    normalizeChannelName(channel.name).replace(/^-+|-+$/g, "") === wanted);
  if (exact.length !== 1) throw new Error("HR Leadership channel is missing or ambiguous.");
  return exact[0];
}

async function sendProbationReminder(member) {
  const channel = await resolveHrChannel();
  const joinedUnix = toUnixTimestamp(member.joinedAt);
  const joinedText = joinedUnix
    ? `<t:${joinedUnix}:F> (<t:${joinedUnix}:R>)`
    : member.joinedAt;

  const content = [
    "👥 **Driver Probation — 7 Days Reached in TruckersMP VTC**",
    "",
    `**[${escapeMarkdown(member.username)}](${getProfileUrl(member.tmpId)})** has reached **${PROBATION_DAYS} days of current TruckersMP VTC membership**. HR must verify the actual Kings Driver probation period in the ticket.`,
    "",
    `**TruckersMP ID:** ${member.tmpId}`,
    `**Current TruckersMP VTC joined:** ${joinedText}`,
    "**Source status:** Current TruckersMP VTC member (Kings admission/probation not independently verified)",
    "",
    "ℹ️ **Information only.** No reply, reaction or command is required in this channel. All probation handling and decisions take place in the relevant HR ticket.",
    "",
    "🛡️ Reaching seven days does not confirm that probation was passed, extended or completed. Kings Systems makes no personnel decisions."
  ].join("\n");

  await discord(`/channels/${channel.id}/messages`, {
    method: "POST",
    body: {
      content,
      nonce: membershipKey(member.tmpId, member.joinedAt).slice(0, 25),
      enforce_nonce: true,
      allowed_mentions: { parse: [] }
    }
  });

  console.log("Probation information reminder sent.");
}

// Historical TMP advisory implementation retained only for offline regression
// and interpretation of legacy notification keys. Production uses Discord Trial.
async function checkProbations() {
  const members = await getCurrentMembers();
  const state = loadState();

  if (!state.initializedAt) {
    const baselineTime = nowISO();

    for (const member of members) {
      if (!probationDue(member.joinedAt)) continue;
      state.notified.push({
        key: membershipKey(member.tmpId, member.joinedAt),
        notifiedAt: null
      });
    }

    state.initializedAt = baselineTime;
    saveState(state);
    console.log("Probation baseline initialized without sending old reminders.");
    return;
  }

  const known = new Set(state.notified.map(item => String(item.key || "")));
  let remindersSent = 0;

  for (const member of members) {
    if (!probationDue(member.joinedAt)) continue;

    const key = membershipKey(member.tmpId, member.joinedAt);
    if (known.has(key)) continue;

    // Only persist the reminder as notified after Discord succeeds. Failed
    // reminders are retried on the next run.
    await sendProbationReminder(member);

    state.notified.push({
      key,
      notifiedAt: nowISO()
    });

    known.add(key);
    remindersSent++;
    saveState(state);
  }

  console.log(`Probation reminders sent: ${remindersSent}`);
}

async function start() {
  console.log("====================================");
  console.log("Kings Logistics Probation Tracker");
  console.log("====================================");

  const {runDriverTrialReview}=require('./driver-trial-review');
  const result=await runDriverTrialReview({token:DISCORD_BOT_TOKEN,
    mode:process.env.KINGS_TRIAL_MODE||'preview',state:loadState(),saveState,keyFor:membershipKey,
    onSourceSummary:summary=>console.log('Verified Discord Trial source (aggregates only): '+JSON.stringify(summary))});
  console.log('Private Discord Kings Trial review (aggregates only): '+JSON.stringify(result));

  console.log("Kings Probation Tracker completed successfully.");
  console.log("Safety: No automatic personnel actions are implemented.");
}

start().catch((error) => {
  // Public Actions logs must not contain source payloads, names or private IDs.
  const message=String(error?.message||'');
  const safe=/^HR Trial (?:destination|role|member|everyone|permission|bot|overlapping).*\.$/.test(message)||/^Trial review Discord (GET|POST) HTTP \d{3}\.$/.test(message)||message==='Authoritative Kings Trial role unavailable or ambiguous.';
  console.error(safe?message:"Kings Probation Tracker failed: PROBATION_SOURCE_OR_DELIVERY_UNVERIFIED");
  process.exit(1);
});
