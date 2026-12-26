const fs = require('fs');
const path = require('path');
const { resilientFetchJson } = require('./api-resilience');
const { verifiedUtcInstant }=require('./convoy-time-utils');
const { assertTruckersMpIdentity,readLabeledField }=require('./convoy-center-source');
const {buildPublicNoticeEmbeds,isPublicNoticeLayout,matchesNoticeEmbeds}=require('./convoy-status-embed');
const {scanHistory,uniqueMatches,readStored,sourceEventId,publicCancelled}=require('./convoy-announcement-delivery');

const TOKEN = process.env.DISCORD_BOT_TOKEN;
const GUILD_ID = process.env.DISCORD_GUILD_ID || '1114967437788577792';
const SOURCE_FORUM_ID = process.env.DISCORD_KINGS_CONVOY_SOURCE_FORUM_ID || '1506133821693755502';
const ANNOUNCEMENT_CHANNEL_ID = process.env.DISCORD_KINGS_CONVOY_ANNOUNCEMENT_CHANNEL_ID || '1351613882791366838';
const TMP_API_BASE = process.env.TRUCKERSMP_API_BASE || 'https://api.truckersmp.com/v2';
const OUTPUT_FILE = path.join(__dirname, 'output', 'kings-convoy-announcement-verification.json');

const PUBLIC_LABEL = 'Kings Convoy Announcement';
// Recovery announcements are real production posts and are verified by Event ID + bot identity.
const WINDOW_2H = 2 * 60 * 60;
const DISCORD_API = 'https://discord.com/api/v10';

if (!TOKEN) {
  console.error('Missing DISCORD_BOT_TOKEN.');
  process.exit(1);
}

function nowISO() {
  return new Date().toISOString();
}

function writeReport(report) {
  fs.mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true });
  fs.writeFileSync(OUTPUT_FILE, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}

async function discordGet(pathname) {
  const response = await fetch(`${DISCORD_API}${pathname}`, {
    method: 'GET',
    headers: {
      Authorization: `Bot ${TOKEN}`,
      'User-Agent': 'Kings Logistics Convoy Announcement Verifier/1.0'
    },
    signal: AbortSignal.timeout(15000)
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error('Discord announcement verification source unavailable.');
  }
  if (!text) return null;
  try { return JSON.parse(text); } catch { return text; }
}

function eventIdFromText(text = '') {
  const value = String(text);
  const urlMatch = value.match(/https?:\/\/(?:www\.)?truckersmp\.com\/events\/(\d+)/i);
  if (urlMatch) return urlMatch[1];
  const labeledMatch = value.match(/\b(?:TruckersMP\s+)?Event\s+ID\s*(?::|#|-)\s*(\d+)\b/i);
  return labeledMatch ? labeledMatch[1] : null;
}

function latestEventId(messages, threadName = '') {
  return sourceEventId(messages,threadName);
}

function unwrapEventPayload(payload) {
  if (!payload || typeof payload !== 'object') return null;
  let current = payload;
  for (let depth = 0; depth < 5; depth += 1) {
    if (!current || typeof current !== 'object') break;
    if (current.id && (current.start_at || current.meetup_at || current.departure || current.arrive)) return current;
    if (current.response && typeof current.response === 'object') { current = current.response; continue; }
    if (current.data && typeof current.data === 'object') { current = current.data; continue; }
    if (current.event && typeof current.event === 'object') { current = current.event; continue; }
    break;
  }
  return current && typeof current === 'object' ? current : null;
}

async function fetchTruckersMpEvent(eventId) {
  const payload = await resilientFetchJson(`${TMP_API_BASE}/events/${encodeURIComponent(eventId)}`, {
    label: 'truckersmp-kings-convoy-announcement-verifier',
    retries: 3,
    timeoutMs: 12000,
    fetchOptions: {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Kings Logistics Convoy Announcement Verifier/1.0'
      }
    },
    validateJson: (data) => Boolean(data && data.error !== true)
  });

  const event = unwrapEventPayload(payload);
  assertTruckersMpIdentity(event,String(eventId));
  if (!event.meetup_at) throw new Error(`TruckersMP Event ${eventId} has no authoritative meetup_at.`);
  return event;
}

async function listSourceEntries(sourceChannel) {
  if ([15, 16].includes(sourceChannel.type)) {
    const active = await discordGet(`/guilds/${GUILD_ID}/threads/active`);
    if(!Array.isArray(active?.threads))throw Error('SOURCE_UNVERIFIED');
    const entries = [];
    for (const thread of active.threads) {
      if (thread.parent_id !== SOURCE_FORUM_ID) continue;
      if (thread.thread_metadata?.archived || thread.thread_metadata?.locked) continue;
      if (/^\s*\[?test\]?(?:\s|[-_:])/i.test(thread.name || '') || /\btemplate\b/i.test(thread.name || '')) continue;
      const messages=await scanHistory(discordGet,thread.id);
      entries.push({
        id: thread.id,
        name: thread.name || `Kings Convoy ${thread.id}`,
        messages: Array.isArray(messages) ? messages : []
      });
    }
    return entries;
  }

  if ([0, 5].includes(sourceChannel.type)) {
    const messages=await scanHistory(discordGet,SOURCE_FORUM_ID);
    return (Array.isArray(messages) ? messages : [])
      .filter((message) => message.author && !message.author.bot && !message.webhook_id && !/^\s*\[?test\]?(?:\s|[-_:])/i.test(message.content || ''))
      .map((message) => ({
        id: message.id,
        name: `Kings Convoy ${eventIdFromText(message.content || '') || message.id}`,
        messages: [message],
        eventId: latestEventId([message])
      }))
      .filter((entry) => entry.eventId);
  }

  throw new Error(`Unsupported Kings convoy source channel type ${sourceChannel.type}.`);
}

function eventIdMarker(eventId) {
  return `🔗 **Event ID:** \`${eventId}\``;
}

// One exhaustive, bounded GET-only history scan per run. Previously each
// convoy requested the same Discord channel history independently, which can
// create rate-limit pressure; reuse the exact same snapshot for every Event.
// A history beyond the bound is not evidence of exactly-once publication.
let announcementHistoryPromise = null;
function loadAnnouncementHistory() {
  if (announcementHistoryPromise) return announcementHistoryPromise;
  announcementHistoryPromise = (async () => {
    const history = [];
    let before = null;
    for (let page = 0; page < 10; page += 1) {
      const query = new URLSearchParams({ limit: '100' });
      if (before) query.set('before', before);
      const messages = await discordGet(`/channels/${ANNOUNCEMENT_CHANNEL_ID}/messages?${query.toString()}`);
      if (!Array.isArray(messages) || messages.length > 100) {
        throw new Error('Announcement history pagination is unverified.');
      }
      if (!messages.length) return history;
      let prior = before;
      for (const message of messages) {
        const id = String(message?.id || '');
        if (String(message.channel_id)!==ANNOUNCEMENT_CHANNEL_ID || !/^\d{17,22}$/.test(id) ||
            (prior !== null && BigInt(id) >= BigInt(prior))) {
          throw new Error('Announcement history is unsorted or overlapping.');
        }
        prior = id;
        history.push(message);
      }
      if (messages.length < 100) return history;
      before = prior;
    }
    throw new Error('Announcement history inspection bound reached; exactly-once status unverified.');
  })();
  return announcementHistoryPromise;
}
async function findAnnouncements(eventId, botId) {
  const lookup = eventIdMarker(eventId);
  const history = await loadAnnouncementHistory();
  return uniqueMatches(history,ANNOUNCEMENT_CHANNEL_ID,botId,message=>
    (message.content||'').includes(lookup)&&(message.content||'').includes(PUBLIC_LABEL));
}

async function main() {
  const checkedAt = nowISO();
  const nowUnix = Math.floor(Date.now() / 1000);
  const bot = await discordGet('/users/@me');
  const sourceChannel = await discordGet(`/channels/${SOURCE_FORUM_ID}`);
  const targetChannel = await discordGet(`/channels/${ANNOUNCEMENT_CHANNEL_ID}`);

  if(!bot?.id||bot.bot!==true||sourceChannel?.id!==SOURCE_FORUM_ID||
     sourceChannel.guild_id!==GUILD_ID||targetChannel?.id!==ANNOUNCEMENT_CHANNEL_ID||
     targetChannel.guild_id!==GUILD_ID||![0,5].includes(targetChannel.type))
    throw Error('SOURCE_UNVERIFIED');

  const sourceEntries = await listSourceEntries(sourceChannel);
  const results = [];
  const counts=new Map();
  for(const entry of sourceEntries){const id=entry.eventId||latestEventId(entry.messages,entry.name);if(id)counts.set(id,(counts.get(id)||0)+1);}

  for (const entry of sourceEntries) {
    const result = {
      sourceId: entry.id,
      name: entry.name,
      eventId: null,
      meetingAt: null,
      windowOpensAt: null,
      secondsUntilMeeting: null,
      state: 'unknown',
      announcementFound: false,
      announcementMatches: null,
      announcementMessageId: null,
      verified: false,
      reason: null
    };

    try {
      const eventId = entry.eventId || latestEventId(entry.messages, entry.name);
      result.eventId = eventId;
      if (!eventId) {
        result.state = 'skipped';
        result.reason = 'no-event-id';
        results.push(result);
        continue;
      }

      if(counts.get(eventId)>1)throw Error('DUPLICATE_EVENT_SOURCE');
      const event=await fetchTruckersMpEvent(eventId);
      const latestStatus=[...(entry.messages||[])].filter(m=>m.author&&!m.author.bot&&!m.webhook_id)
        .sort((a,b)=>BigInt(a.id)>BigInt(b.id)?-1:BigInt(a.id)<BigInt(b.id)?1:0)
        .map(m=>readLabeledField(String(m.content||''),['Status','Event Status'])).find(Boolean);
      if(publicCancelled(event)||/^(cancelled|canceled|completed)$/i.test(latestStatus?.value||'')){
        result.state='skipped';result.reason='cancelled-or-completed';results.push(result);continue;
      }
      const meetingMs=verifiedUtcInstant(event.meetup_at),departureMs=verifiedUtcInstant(event.start_at);
      if(meetingMs===null||departureMs===null||departureMs<meetingMs)throw Error('SOURCE_UNVERIFIED');
      const meetingUnix=Math.floor(meetingMs/1000);

      const secondsUntilMeeting = meetingUnix - nowUnix;
      result.meetingAt = new Date(meetingUnix * 1000).toISOString();
      result.windowOpensAt = new Date((meetingUnix - WINDOW_2H) * 1000).toISOString();
      result.secondsUntilMeeting = secondsUntilMeeting;

      const announcements = await findAnnouncements(eventId, bot.id);
      result.announcementMatches = announcements.length;
      if (announcements.length > 0) {
        result.announcementFound = true;
        // No single authoritative message when duplicates exist.
        result.announcementMessageId = announcements.length === 1 ? announcements[0].id : null;
      }
      if (announcements.length > 1) {
        result.state = 'duplicate';
        result.verified = false;
        result.reason = 'duplicate-announcements';
        results.push(result);
        continue;
      }
      const announcement=announcements[0]||null;
      let verified=false;
      if(announcement){
        const stored=await readStored(discordGet,ANNOUNCEMENT_CHANNEL_ID,bot.id,announcement.id);
        const created=verifiedUtcInstant(stored.timestamp);
        verified=stored.content===announcement.content&&
          stored.content.includes(eventIdMarker(eventId))&&
          stored.content.includes(`https://truckersmp.com/events/${eventId}`)&&
          stored.content.includes(`<t:${meetingUnix}:t>`)&&
          (!isPublicNoticeLayout(stored)||matchesNoticeEmbeds(stored,buildPublicNoticeEmbeds(eventId,event)))&&
          created!==null&&created>=meetingMs-WINDOW_2H*1000&&
          created<=meetingMs+WINDOW_2H*1000&&created<departureMs;
        if(!verified&&secondsUntilMeeting<=WINDOW_2H&&secondsUntilMeeting>=-WINDOW_2H&&nowUnix*1000<departureMs)throw Error('ANNOUNCEMENT_DELIVERY_UNVERIFIED');
      }
      const due=secondsUntilMeeting<=WINDOW_2H&&secondsUntilMeeting>=-WINDOW_2H&&nowUnix*1000<departureMs;
      if(due){
        result.state='in-window';
        result.verified=verified;
        result.reason=verified?'required-announcement-present':'required-announcement-missing';
      }else if(secondsUntilMeeting>WINDOW_2H){
        result.state='upcoming';result.verified=!announcement;
        result.reason=announcement?'announcement-already-present-before-window':'not-yet-due';
      }else{
        result.state='past';result.verified=verified;
        result.reason=verified?'historical-announcement-found':'event-past';
      }
    } catch (error) {
      result.state = 'error';
      result.reason = 'source-unverified';
    }

    results.push(result);
  }

  const summary = {
    entries: results.length,
    upcoming: results.filter((item) => item.state === 'upcoming').length,
    inWindow: results.filter((item) => item.state === 'in-window').length,
    past: results.filter((item) => item.state === 'past').length,
    skipped: results.filter((item) => item.state === 'skipped').length,
    errors: results.filter((item) => item.state === 'error').length,
    duplicates: results.filter((item) => item.state === 'duplicate').length,
    premature: results.filter((item) => item.state === 'upcoming' && item.announcementFound).length,
    announcementsFound: results.filter((item) => item.announcementFound).length,
    verifiedInWindow: results.filter((item) => item.state === 'in-window' && item.verified).length,
    missingInWindow: results.filter((item) => item.state === 'in-window' && !item.verified).length
  };

  const report = {
    version: 1,
    checkedAt,
    mode: 'read-only-verification',
    sourceChannel: { id: SOURCE_FORUM_ID, name: sourceChannel.name || null },
    announcementChannel: { id: ANNOUNCEMENT_CHANNEL_ID, name: targetChannel.name || null },
    bot: { id: bot.id, username: bot.username || null },
    announcementWindowSeconds: WINDOW_2H,
    summary,
    entries: results
  };

  writeReport(report);

  console.log(`Kings public convoy announcement verification: ${summary.entries} source entries.`);
  // Keep source thread names, Event IDs, message IDs and dates out of public CI logs.
  console.log(`Verified in-window: ${summary.verifiedInWindow}. Missing in-window: ${summary.missingInWindow}. Duplicates: ${summary.duplicates}. Premature: ${summary.premature}. Errors: ${summary.errors}.`);

  if (summary.missingInWindow > 0 || summary.duplicates > 0 || summary.premature > 0 || summary.errors > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  const report = {
    version: 1,
    checkedAt: nowISO(),
    mode: 'read-only-verification',
    fatalError: 'SOURCE_UNVERIFIED'
  };
  writeReport(report);
  console.error('Kings public convoy announcement verification failed: SOURCE_UNVERIFIED');
  process.exit(1);
});

