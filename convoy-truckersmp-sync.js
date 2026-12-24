require('./kings-branding').installDiscordBranding();
const { resilientFetchJson } = require('./api-resilience');
const fs = require('fs');
const {verifiedUtcInstant}=require('./convoy-time-utils');
const {eventBannerUrl,eventDlcs}=require('./convoy-status-embed');

const {threadMessages:readThreadMessages}=require('./event-original-source-pagination');
const {assertSameSource,assertTruckersMpIdentity}=require('./convoy-center-source');
const TOKEN = process.env.DISCORD_BOT_TOKEN;
const REPORT_PATH = 'output/convoy-check-results.json';
const TMP_API_BASE = process.env.TRUCKERSMP_API_BASE || 'https://api.truckersmp.com/v2';
const KINGS_VTC_NAME = process.env.KINGS_VTC_NAME || 'Kings Logistics';

if (!TOKEN) {
  console.error('Missing DISCORD_BOT_TOKEN.');
  process.exit(1);
}

if (!fs.existsSync(REPORT_PATH)) {
  console.error(`Missing ${REPORT_PATH}. Run convoy-checker.js first.`);
  process.exit(1);
}

const DISCORD_API = 'https://discord.com/api/v10';
const tmpEventCache = new Map();

async function discord(path, options = {}) {
  const method = options.method || 'GET';
  const headers = {
    Authorization: `Bot ${TOKEN}`,
    'User-Agent': 'Kings Logistics TruckersMP Convoy Sync/1.1'
  };

  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetch(`${DISCORD_API}${path}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error('Discord API '+response.status+' (Convoy source response withheld)');
  }

  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw Error('Convoy Discord response JSON invalid');
  }
}

function isTestThread(item) {
  if (typeof item.testThread === 'boolean') return item.testThread;
  return /^\s*\[?test\]?(?:\s|[-_:])/i.test(item.name || '');
}

function eventIdFromText(text = '') {
  const value = String(text);

  const urlMatch = value.match(/https?:\/\/(?:www\.)?truckersmp\.com\/events\/(\d+)/i);
  if (urlMatch) return urlMatch[1];

  const labeledMatch = value.match(/\b(?:TruckersMP\s+)?Event\s+ID\s*(?::|#|-)\s*(\d+)\b/i);
  return labeledMatch ? labeledMatch[1] : null;
}

function latestHumanEventId(messages, fallback = null) {
  const sorted = [...(messages || [])]
    .filter((message) => !message.author?.bot)
    .sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0));

  for (const message of sorted) {
    const eventId = eventIdFromText(message.content || '');
    if (eventId) return eventId;
  }

  return fallback || null;
}

function publicCancelled(event) {
  const raw = event?.status;
  const status = String(typeof raw === 'object' && raw ? (raw.name || raw.status || raw.key || '') : (raw || '')).trim();
  return event?.cancelled === true || event?.canceled === true || /^(cancelled|canceled)$/i.test(status);
}

function cleanText(value) {
  const text = String(value ?? '').trim();
  return text || null;
}

function locationLabel(location) {
  if (!location) return null;
  if (typeof location === 'string') return cleanText(location);
  if (typeof location !== 'object') return null;

  const city = cleanText(location.city);
  const place = cleanText(location.location || location.name);

  if (city && place && city.toLowerCase() !== place.toLowerCase()) {
    return `${city} — ${place}`;
  }

  return city || place || null;
}

// TruckersMP API v2 may return UTC timestamps as "YYYY-MM-DD HH:mm:ss"
// without a literal timezone suffix. Normalize them as UTC, never as the
// machine's local timezone. Other timestamp formats need an explicit offset.
function truckersMpUtcInstant(value) {
  const ms=verifiedUtcInstant(value);
  return ms===null?null:new Date(ms).toISOString();
}

function utcDate(value) {
  const timestamp = truckersMpUtcInstant(value);
  return timestamp ? timestamp.slice(0, 10) : null;
}

function utcTime(value) {
  const timestamp = truckersMpUtcInstant(value);
  return timestamp ? timestamp.slice(11, 16) + ' UTC' : null;
}

function internalEventType(event) {
  const hostVtc = cleanText(
    typeof event?.vtc === 'string'
      ? event.vtc
      : event?.vtc?.name || event?.vtc?.company_name || event?.host_vtc?.name
  );

  if (hostVtc && hostVtc.toLowerCase() === KINGS_VTC_NAME.toLowerCase()) {
    return 'Kings-hosted';
  }

  return 'External';
}

function unwrapEventPayload(payload) {
  if (!payload || typeof payload !== 'object') return null;

  let current = payload;
  for (let depth = 0; depth < 5; depth += 1) {
    if (!current || typeof current !== 'object') break;

    if (current.id && (current.start_at || current.meetup_at || current.departure || current.arrive)) {
      return current;
    }

    if (current.response && typeof current.response === 'object') {
      current = current.response;
      continue;
    }
    if (current.data && typeof current.data === 'object') {
      current = current.data;
      continue;
    }
    if (current.event && typeof current.event === 'object') {
      current = current.event;
      continue;
    }
    break;
  }

  return current && typeof current === 'object' ? current : null;
}

async function fetchTruckersMpEvent(eventId) {
  if (tmpEventCache.has(eventId)) return tmpEventCache.get(eventId);

  const promise = (async () => {
    const payload = await resilientFetchJson(
      `${TMP_API_BASE}/events/${encodeURIComponent(eventId)}`,
      {
        label: 'truckersmp-convoy-event-sync',
        retries: 3,
        timeoutMs: 12000,
        fetchOptions: {
          headers: {
            Accept: 'application/json',
            'User-Agent': 'Kings Logistics TruckersMP Convoy Sync/1.2'
          }
        },
        validateJson: (data) => Boolean(data && data.error !== true)
      }
    );

    const event = unwrapEventPayload(payload);
    assertTruckersMpIdentity(event,String(eventId));

    return event;
  })();

  // Cache only within this workflow run. A rejected request is removed again so
  // another entry with the same Event ID may retry later in the same run.
  tmpEventCache.set(eventId, promise);
  promise.catch(() => tmpEventCache.delete(eventId));
  return promise;
}

function setAuthoritative(parsed, key, value, applied) {
  if (value === null || value === undefined || String(value).trim() === '') return false;
  parsed[key] = value;
  applied.push(key);
  return true;
}

function buildAuthoritativeFields(event) {
  const departure = locationLabel(event.departure);
  const arrival = locationLabel(event.arrive);
  const route = departure && arrival
    ? `${departure} → ${arrival}`
    : departure || arrival || null;

  // Event date is based on meetup time where available. Meeting Time must never
  // silently fall back to start_at because reminders need the real meetup time.
  const eventDate = utcDate(event.meetup_at) || utcDate(event.start_at);
  const meetingTime = utcTime(event.meetup_at);

  return {
    hostCategory: internalEventType(event),
    eventDate,
    route,
    start: departure,
    destination: arrival,
    meetup: departure,
    meetupTime: meetingTime,
    departureTime: utcTime(event.start_at),
    departureAtUtc: truckersMpUtcInstant(event.start_at)
  };
}

function applyTruckersMpAuthoritative(item, event) {
  item.validation = item.validation || {};
  item.validation.parsed = item.validation.parsed || {};
  const parsed = item.validation.parsed;
  const applied = [];
  const authoritative = buildAuthoritativeFields(event);

  // Partner versus external classification is a Kings decision, never inferred from the hosting VTC.

  if (authoritative.eventDate) {
    parsed.eventDate = authoritative.eventDate;
    parsed.eventDateRaw = authoritative.eventDate;
    applied.push('eventDate');
  }

  setAuthoritative(parsed, 'route', authoritative.route, applied);
  setAuthoritative(parsed, 'start', authoritative.start, applied);
  setAuthoritative(parsed, 'destination', authoritative.destination, applied);
  setAuthoritative(parsed, 'meetup', authoritative.meetup, applied);
  setAuthoritative(parsed, 'meetupTime', authoritative.meetupTime, applied);
  // A fresh authoritative response with no valid departure cannot preserve a stale instant.
  if(authoritative.departureAtUtc===null){
    parsed.departureTime=null;
    parsed.departureAtUtc=null;
    item.departureAtUtc=null;
  }else{
    setAuthoritative(parsed, 'departureTime', authoritative.departureTime, applied);
    setAuthoritative(parsed, 'departureAtUtc', authoritative.departureAtUtc, applied);
    item.departureAtUtc=authoritative.departureAtUtc;
  }

  return { authoritative, applied };
}

async function main() {
  const report = JSON.parse(fs.readFileSync(REPORT_PATH, 'utf8'));
  if(report.sourceCompleteness?.status!=='ok')throw Error('Convoy original source completeness unavailable');
  let changed = false;
  let synced = 0;
  let skipped = 0;
  let unavailable = 0;
  let failed = 0;

  for (const item of report.threads || []) {
    if (item.ignored || item.error || isTestThread(item) || (item.archived && ['Cancelled', 'Completed'].includes(item.status))) {
      skipped += 1;
      continue;
    }

    try {
      const messages=await readThreadMessages(discord,item.threadId);
      const source=assertSameSource(item,messages);
      const eventId=source.eventId;

      if (!eventId) {
        item.truckersmpSync = {
          ok: false,
          authoritative: false,
          reason: source.identityStatus==='conflict'?'conflicting-event-identity':'missing-event-id',
          syncedAt: new Date().toISOString()
        };
        skipped += 1;
        continue;
      }

      const before = JSON.stringify({
        eventId: item.eventId || null,
        parsed: item.validation?.parsed || {},
        truckersmp: item.truckersmp || null
      });

      // Keep the Event ID even if the TruckersMP API is temporarily unavailable.
      item.eventId = String(eventId);
      const event = await fetchTruckersMpEvent(eventId);
      assertTruckersMpIdentity(event,String(eventId));
      item.eventId = String(eventId);
      const { authoritative, applied } = applyTruckersMpAuthoritative(item, event);

      const eventType = typeof event.event_type === 'string'
        ? cleanText(event.event_type)
        : cleanText(event.event_type?.name || event.event_type?.key);
      const server = typeof event.server === 'string'
        ? cleanText(event.server)
        : cleanText(event.server?.name);
      const game = typeof event.game === 'string'
        ? cleanText(event.game)
        : cleanText(event.game?.name || event.game?.short_name);
      const hostVtc = cleanText(
        typeof event.vtc === 'string'
          ? event.vtc
          : event.vtc?.name || event.vtc?.company_name || event.host_vtc?.name
      );

      item.truckersmp = {
        id: Number(eventId),
        name: cleanText(event.name || event.title),
        bannerUrl: eventBannerUrl(event.banner),
        dlcs: eventDlcs(event.dlcs),
        publicEventType: eventType,
        game,
        server,
        language: cleanText(typeof event.language === 'string' ? event.language : event.language?.name),
        departure: event.departure || null,
        arrive: event.arrive || null,
        meetupAtUtc: truckersMpUtcInstant(event.meetup_at),
        startAtUtc: truckersMpUtcInstant(event.start_at),
        hostVtc,
        publicCancelled: publicCancelled(event),
        url: cleanText(event.url) || `https://truckersmp.com/events/${eventId}`,
        updatedAtUtc: cleanText(event.updated_at),
        authoritative
      };

      item.truckersmpSync = {
        ok: true,
        authoritative: true,
        source: 'TruckersMP API v2',
        applied,
        meetingTimeSource: event.meetup_at ? 'meetup_at' : 'manual-required',
        syncedAt: new Date().toISOString()
      };

      const after = JSON.stringify({
        eventId: item.eventId || null,
        parsed: item.validation?.parsed || {},
        truckersmp: item.truckersmp || null
      });

      if (before !== after) changed = true;
      synced += 1;

    } catch (error) {
      const message = String(error?.message || error);
      const eventNotFound = /\bHTTP 404\b/i.test(message);
      const identityError=/CONVOY_(?:CENTER_SOURCE_CHANGED_OR_UNVERIFIED|TRUCKERSMP_IDENTITY_MISMATCH)/.test(message);
      const previousSync = item.truckersmpSync || null;

      item.truckersmpSync = {
        ok: false,
        authoritative: false,
        uncertain: !eventNotFound,
        reason: eventNotFound ? 'event-not-found' : identityError?'source-identity-unverified':'api-error',
        error: 'TruckersMP/Convoy source verification failed (details withheld)',
        lastKnownGoodAt: previousSync?.ok
          ? previousSync.syncedAt || null
          : previousSync?.lastKnownGoodAt || item.truckersmp?.updatedAtUtc || null,
        checkedAt: new Date().toISOString()
      };

      // A single Event ID returning 404 is a data-level condition, not a failure
      // of the Convoy automation itself. Keep last-known-good/manual values and
      // surface it in the report without turning the complete scheduler run red.
      if (eventNotFound) {
        unavailable += 1;
        console.warn('TruckersMP event returned 404; not treated as verified cancellation.');
      } else {
        failed += 1;
        if(identityError){item.error='Convoy source identity unverified';item.status='Error';}
        // Real API/network failures remain technical failures and must stay red.
        console.warn(identityError?'Convoy source identity changed or mismatched; synchronization blocked.':'TruckersMP source uncertain (details withheld).');
      }
    }
  }

  // Recalculate duplicate Event IDs after IDs from plain `Event ID:` messages have been resolved.
  const eventMap = new Map();
  for (const item of report.threads || []) {
    if (item.ignored || item.error || isTestThread(item) || !item.eventId) continue;
    const eventId = String(item.eventId);
    if (!eventMap.has(eventId)) eventMap.set(eventId, []);
    eventMap.get(eventId).push(item.threadId);
  }

  const duplicateEventIds = [...eventMap.entries()]
    .filter(([, threadIds]) => threadIds.length > 1)
    .map(([eventId, threadIds]) => ({ eventId, threadIds }));

  const duplicateThreadIds = new Set(duplicateEventIds.flatMap((entry) => entry.threadIds));
  for (const item of report.threads || []) {
    if (item.ignored || item.error || isTestThread(item)) continue;
    item.duplicateEventId = duplicateThreadIds.has(item.threadId);
  }

  report.duplicateEventIds = duplicateEventIds;
  report.summary = report.summary || {};
  report.summary.duplicateEventIds = duplicateEventIds.length;
  report.summary.truckersmpUnavailableEvents = unavailable;
  report.summary.errors=(report.threads||[]).filter(item=>!item.ignored&&item.error).length;
  report.centerSynchronization={version:1,complete:failed===0&&report.summary.errors===0,synced,skipped,unavailable,failed};

  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));

  console.log(
    `Kings TruckersMP Convoy Sync finished. Synced: ${synced}. Skipped: ${skipped}. Unavailable: ${unavailable}. Failed: ${failed}. Report changed: ${changed ? 'yes' : 'no'}.`
  );
  if (!report.centerSynchronization.complete) process.exitCode = 1;
}

main().catch((error) => {
  console.error('Kings TruckersMP Convoy Sync failed:', error.message);
  process.exit(1);
});
