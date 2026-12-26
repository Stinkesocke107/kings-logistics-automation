require('./kings-branding').installDiscordBranding();
const { resilientFetch, resilientFetchJson } = require('./api-resilience');
const { verifiedUtcInstant } = require('./convoy-time-utils');
const { assertTruckersMpIdentity, readLabeledField } = require('./convoy-center-source');
const { scanHistory,uniqueMatches,nonceFor,readStored,verifyStored,sourceEventId,publicCancelled } = require('./convoy-announcement-delivery');
const {buildConvoyNoticeEmbeds,buildPublicNoticeEmbeds,isPublicNoticeLayout,matchesNoticeEmbeds,eventBannerUrl,eventDlcs,slotImageUrl}=require('./convoy-status-embed');
const DRY_RUN=String(process.env.CONVOY_DRY_RUN||'').toLowerCase()==='true';
const TOKEN = process.env.DISCORD_BOT_TOKEN;
const GUILD_ID = process.env.DISCORD_GUILD_ID || '1114967437788577792';
const SOURCE_FORUM_ID = process.env.DISCORD_KINGS_CONVOY_SOURCE_FORUM_ID || '1506133821693755502';
const ANNOUNCEMENT_CHANNEL_ID = process.env.DISCORD_KINGS_CONVOY_ANNOUNCEMENT_CHANNEL_ID || '1351613882791366838';
const INTERNAL_CHANNEL_ID = process.env.DISCORD_KINGS_CONVOY_INTERNAL_CHANNEL_ID || '1550997669596631200';
const DRIVER_ROLE_ID = process.env.DISCORD_DRIVER_ROLE_ID || '1476774746480709675';
const TMP_API_BASE = process.env.TRUCKERSMP_API_BASE || 'https://api.truckersmp.com/v2';

const MARKER_2H = '📣 **Kings Convoy Announcement — 2 Hours**';
const MARKER_NOW = '📣 **Kings Convoy Announcement — Starting Now**';
const MARKER_INTERNAL_2H = '🚛 **Kings Convoy Internal Announcement — 2 Hours**';
const MARKER_INTERNAL_NOW = '🚛 **Kings Convoy Internal Announcement — Starting Now**';
const WINDOW_2H = 2 * 60 * 60;
const RECOVERY_GRACE = 2 * 60 * 60;

if (!TOKEN) {
  console.error('Missing DISCORD_BOT_TOKEN.');
  process.exit(1);
}

const DISCORD_API = 'https://discord.com/api/v10';
const eventCache = new Map();

async function discord(path, options = {}) {
  const method = options.method || 'GET';
  const headers = {
    Authorization: `Bot ${TOKEN}`,
    'User-Agent': 'Kings Logistics Kings Convoy Announcements/1.1'
  };

  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetch(`${DISCORD_API}${path}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(15000)
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Discord API ${response.status} on ${method}`);
  }

  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function clean(value) {
  const text = String(value ?? '').replace(/@(?:everyone|here)/gi,'').replace(/\r?\n/g,' ').trim();
  return text || null;
}

function normalize(text = '') {
  return String(text).replace(/\r/g, '').trim();
}

function stripMarkdown(text = '') {
  return normalize(text).replace(/[*_`~]/g, '');
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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

function getFieldValue(messages, labels) {
  const sorted=[...(messages||[])].filter(m=>m.author&&!m.author.bot&&!m.webhook_id)
    .sort((a,b)=>BigInt(a.id)>BigInt(b.id)?-1:BigInt(a.id)<BigInt(b.id)?1:0);
  for(const m of sorted){
    const field=readLabeledField(String(m.content||''),labels);
    if(field)return clean(field.value); // latest explicit clear must not revive older data
  }
  return null;
}
function locationLabel(location) {
  if (!location) return null;
  if (typeof location === 'string') return clean(location);
  if (typeof location !== 'object') return null;

  const city = clean(location.city);
  const place = clean(location.location || location.name);
  if (city && place && city.toLowerCase() !== place.toLowerCase()) {
    return `${city} — ${place}`;
  }
  return city || place || null;
}

function eventServer(event) {
  if (!event) return null;
  if (typeof event.server === 'string') return clean(event.server);
  if (event.server && typeof event.server === 'object') {
    return clean(event.server.name || event.server.server || event.server.id);
  }
  return clean(event.event_server || event.game_server);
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
  if (eventCache.has(eventId)) return eventCache.get(eventId);

  const promise = (async () => {
    const payload = await resilientFetchJson(
      `${TMP_API_BASE}/events/${encodeURIComponent(eventId)}`,
      {
        label: 'truckersmp-kings-convoy-announcement',
        retries: 3,
        timeoutMs: 12000,
        fetchOptions: {
          headers: {
            Accept: 'application/json',
            'User-Agent': 'Kings Logistics Kings Convoy Announcements/1.2'
          }
        },
        validateJson: (data) => Boolean(data && data.error !== true)
      }
    );

    const event = unwrapEventPayload(payload);
    assertTruckersMpIdentity(event,String(eventId));

    // meetup_at is required for the public 2-hour timing. Never infer a meeting
    // time from start_at when TruckersMP data is incomplete.
    if (!event.meetup_at) {
      throw new Error(`TruckersMP Event ${eventId} has no authoritative meetup_at.`);
    }

    return event;
  })();

  eventCache.set(eventId, promise);
  promise.catch(() => eventCache.delete(eventId));
  return promise;
}

function unixFromDate(value) {
  const ms=verifiedUtcInstant(value);
  return ms===null?null:Math.floor(ms/1000);
}

function imageAttachment(message, attachment) {
  const filename = clean(attachment?.filename) || 'route.png';
  const contentType = clean(attachment?.content_type) || '';
  const url = clean(attachment?.url || attachment?.proxy_url);
  if (!url) return null;

  const imageByType = contentType.toLowerCase().startsWith('image/');
  const imageByName = /\.(?:png|jpe?g|webp|gif)$/i.test(filename);
  if (!imageByType && !imageByName) return null;

  const context = `${message?.content || ''} ${filename}`.toLowerCase();
  if(/(?:^|[^a-z0-9])(?:slot|booking|parking)(?:[^a-z0-9]|$)/i.test(filename)||
     (/\b(slot|booking|parking)\b/.test(context)&&!/route|map|strecke/i.test(filename)))return null;

  let score = 0;
  if (/\b(route|map|strecke|route map|route-map)\b/.test(context)) score += 10;
  if (/route|map|strecke/i.test(filename)) score += 5;

  return { url, filename, contentType, score, timestamp: message?.timestamp || '' };
}

function findRouteImage(messages) {
  const candidates = [];
  for (const message of messages || []) {
    if(!message.author||message.author.bot||message.webhook_id)continue;
    for (const attachment of message.attachments || []) {
      const candidate = imageAttachment(message, attachment);
      if (candidate) candidates.push(candidate);
    }
  }

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return new Date(b.timestamp || 0) - new Date(a.timestamp || 0);
  });

  const route = candidates.find((item) => item.score > 0);
  return route || null;
}

async function listForumEntries() {
  const active=await discord(`/guilds/${GUILD_ID}/threads/active`);
  if(!Array.isArray(active?.threads))throw Error('SOURCE_OR_DELIVERY_UNVERIFIED');
  const entries=[],seen=new Set();
  for(const thread of active.threads){
    if(thread.parent_id!==SOURCE_FORUM_ID)continue;
    if(seen.has(thread.id))throw Error('DUPLICATE_EVENT_SOURCE');
    seen.add(thread.id);
    if(thread.thread_metadata?.archived||thread.thread_metadata?.locked||
      /^\s*\[?test\]?(?:\s|[-_:])/i.test(thread.name||'')||/\btemplate\b/i.test(thread.name||''))continue;
    const messages=await scanHistory(discord,thread.id);
    entries.push({id:thread.id,name:thread.name||'Kings Convoy',messages});
  }
  return entries;
}

async function listTextChannelEntries() {
  const messages=await scanHistory(discord,SOURCE_FORUM_ID);
  const entries = [];
  for (const message of messages) {
    if (!message.author || message.author.bot || message.webhook_id || /^\s*\[?test\]?(?:\s|[-_:])/i.test(message.content || '')) continue;
    const eventId = latestEventId([message]);
    if (!eventId) continue;
    entries.push({
      id: message.id,
      name: getFieldValue([message], ['Title', 'Event', 'Convoy']) || `Kings Convoy ${eventId}`,
      messages: [message],
      eventId
    });
  }
  return entries;
}

async function listSourceEntries(sourceChannel) {
  if ([15, 16].includes(sourceChannel.type)) return listForumEntries();
  if ([0, 5].includes(sourceChannel.type)) return listTextChannelEntries();
  throw new Error(`Unsupported Kings convoy source channel type ${sourceChannel.type}.`);
}

function displayName(thread, event) {
  const raw = clean(event?.name || event?.title) || clean(thread?.name) || 'Kings Convoy';
  return raw
    .replace(/^\s*(?:👑\s*)?KINGS\s+LOGISTICS\s*[|:\-–—]\s*/i, '')
    .trim() || 'Kings Convoy';
}

function detailsFrom(event, messages) {
  const slot=getFieldValue(messages,['Kings Slot','Kings Parking','Our Slot']);
  const departure = locationLabel(event?.departure);
  const arrival = locationLabel(event?.arrive);
  const route = departure && arrival ? `${departure} → ${arrival}` : departure || arrival || null;

  return {
    meetingUnix: unixFromDate(event?.meetup_at),
    departureUnix: unixFromDate(event?.start_at),
    server: eventServer(event) || getFieldValue(messages, ['Server', 'Event Server']),
    meetingPoint: getFieldValue(messages, ['Meeting Point', 'Meetup', 'Meeting Location']) || departure,
    route: getFieldValue(messages, ['Route']) || route,
    kingsSlot: slot&&!/^(?:no|none|pending|waiting|unconfirmed|requested|unknown|tbd)(?:\s|$)|\bnot\s+confirmed\b/i.test(slot)?slot:null,
    routeLength: getFieldValue(messages, ['Route Length', 'Distance', 'Route Distance']),
    dlcs: getFieldValue(messages, ['Required DLCs', 'DLCs', 'Required DLC'])
  };
}

function eventIdMarker(eventId) {
  return `🔗 **Event ID:** \`${eventId}\``;
}

function eventMarker(marker, eventId) {
  return `${marker}\n${eventIdMarker(eventId)}`;
}

// Inspect the whole bounded Discord message history before a new post or
// an existing edit. The old first-match lookup tolerated duplicate posts.
async function findExistingMessage(channelId,eventId,botId,internal=false){
  const lookup=eventIdMarker(eventId);
  const label=internal?'Kings Convoy Internal Announcement':'Kings Convoy Announcement';
  const matches=uniqueMatches(await scanHistory(discord,channelId),channelId,botId,m=>
    String(m.content||'').includes(lookup)&&String(m.content||'').includes(label));
  if(matches.length>1)throw Error(internal?'DUPLICATE_INTERNAL_ANNOUNCEMENT':'DUPLICATE_PUBLIC_ANNOUNCEMENT');
  if(!matches.length)return null;
  const stored=await readStored(discord,channelId,botId,matches[0].id);
  if(stored.content!==matches[0].content)throw Error('ANNOUNCEMENT_HISTORY_UNVERIFIED');
  return stored;
}

function buildPublicContent({ eventId, details, startingNow, hasRouteImage }) {
  return [
    eventMarker(startingNow ? MARKER_NOW : MARKER_2H, eventId),
    '@everyone',
    startingNow ? 'The convoy Meeting Time has arrived. Join us now!' : 'Our convoy Meeting Time is within 2 hours. Get ready to join us!',
    `🕒 **Meetup:** <t:${details.meetingUnix}:t> · <t:${details.meetingUnix}:R>`,
    `🔗 **TruckersMP Event:** <https://truckersmp.com/events/${eventId}>`,
    ...(hasRouteImage ? ['🗺️ **Route Map**'] : []),
    '<:kings_heart:1500949819110326352> **Kings Logistics — Connecting the world, creating friendships.**'
  ].join('\n');
}

function buildInternalContent({ eventId, details, startingNow }) {
  return [
    eventMarker(startingNow ? MARKER_INTERNAL_NOW : MARKER_INTERNAL_2H, eventId),
    `<@&${DRIVER_ROLE_ID}>`,
    startingNow ? 'The convoy Meeting Time has arrived. Please join now.' : 'The convoy Meeting Time is within 2 hours. Please prepare.',
    `🔗 **TruckersMP Event:** <https://truckersmp.com/events/${eventId}>`,
    'Please arrive at the meeting point before the meeting time. <:kings_heart:1500949819110326352>'
  ].join('\n');
}

async function ownSlotImage(messages,details) {
  if(!details.kingsSlot)return null;
  const labels=['Kings Slot','Kings Parking','Our Slot'];
  const latest=[...(messages||[])].filter(m=>m.author&&!m.author.bot&&!m.webhook_id)
    .sort((a,b)=>BigInt(a.id)>BigInt(b.id)?-1:BigInt(a.id)<BigInt(b.id)?1:0)
    .find(m=>readLabeledField(String(m.content||''),labels));
  if(!latest?.channel_id)return null;
  const candidates=(latest.attachments||[]).filter(a=>
    /(?:^|[^a-z0-9])(?:slot|parking)(?:[^a-z0-9]|$)/i.test(a.filename||'')&&
    (/^image\//i.test(a.content_type||'')||/\.(?:png|jpe?g|webp|gif)$/i.test(a.filename||'')));
  if(candidates.length!==1||!candidates[0].id)return null;
  const original=await discord(`/channels/${latest.channel_id}/messages/${latest.id}`);
  if(original?.id!==latest.id||original?.channel_id!==latest.channel_id||
     !original.author||original.author.bot||original.webhook_id||original.content!==latest.content)return null;
  const a=(original.attachments||[]).find(a=>a.id===candidates[0].id&&a.filename===candidates[0].filename);
  return slotImageUrl({threadId:latest.channel_id,kingsSlotImage:{attachmentId:a?.id,capturedUrl:a?.url}});
}

function noticeEmbeds(eventId,name,event,details,slotImage) {
  return buildConvoyNoticeEmbeds({eventId,name,banner:eventBannerUrl(event.banner),
    meetingUnix:details.meetingUnix,departureUnix:details.departureUnix,server:details.server,
    meetingPoint:details.meetingPoint,route:details.route,dlcs:eventDlcs(event.dlcs)??details.dlcs,
    kingsSlot:details.kingsSlot,slotImage,distance:details.routeLength,footer:'Convoy Internal Announcement'});
}

function safeRouteFilename(filename, contentType) {
  const base = String(filename || 'route.png').replace(/[^a-zA-Z0-9._-]+/g, '-');
  if (/\.(?:png|jpe?g|webp|gif)$/i.test(base)) return base;
  if (contentType === 'image/jpeg') return `${base}.jpg`;
  if (contentType === 'image/webp') return `${base}.webp`;
  if (contentType === 'image/gif') return `${base}.gif`;
  return `${base}.png`;
}

async function sendPublicAnnouncement(content, routeImage, eventId, embeds) {
  const nonce=nonceFor(ANNOUNCEMENT_CHANNEL_ID,'public:'+eventId);
  if (!routeImage) {
    return discord(`/channels/${ANNOUNCEMENT_CHANNEL_ID}/messages`, {
      method: 'POST',
      body: {
        content,
        embeds,
        ...nonce,
        allowed_mentions: { parse: ['everyone'] }
      }
    });
  }

  const imageResponse = await resilientFetch(
    routeImage.url,
    {
      label: 'kings-convoy-route-image',
      retries: 2,
      timeoutMs: 15000,
      fetchOptions: {
        headers: {
          'User-Agent': 'Kings Logistics Kings Convoy Announcements/1.3'
        }
      }
    }
  );

  const bytes = await imageResponse.arrayBuffer();
  const contentType = routeImage.contentType || imageResponse.headers.get('content-type') || 'image/png';
  const filename = safeRouteFilename(routeImage.filename, contentType);

  const form = new FormData();
  form.append('payload_json', JSON.stringify({
    content,
    embeds,
    ...nonce,
    allowed_mentions: { parse: ['everyone'] }
  }));
  form.append('files[0]', new Blob([bytes], { type: contentType }), filename);

  const response = await fetch(`${DISCORD_API}/channels/${ANNOUNCEMENT_CHANNEL_ID}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bot ${TOKEN}`,
      'User-Agent': 'Kings Logistics Kings Convoy Announcements/1.3'
    },
    body: form,
    signal: AbortSignal.timeout(20000)
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Discord API ${response.status} while sending Kings convoy announcement: ${text.slice(0, 500)}`);
  }

  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function sendInternalAnnouncement(content,eventId,embeds) {
  return discord(`/channels/${INTERNAL_CHANNEL_ID}/messages`, {
    method: 'POST',
    body: {
      content,
      embeds,
      ...nonceFor(INTERNAL_CHANNEL_ID,'internal:'+eventId),
      allowed_mentions: {
        parse: [],
        roles: [DRIVER_ROLE_ID]
      }
    }
  });
}

async function updateInternalAnnouncement(messageId, content, embeds) {
  return discord(`/channels/${INTERNAL_CHANNEL_ID}/messages/${messageId}`, {
    method: 'PATCH',
    body: {
      content,
      embeds,
      allowed_mentions: {
        parse: [],
        roles: []
      }
    }
  });
}

function safeAnnouncementFailure(error) {
  const codes = new Set([
    'DUPLICATE_EVENT_SOURCE',
    'DUPLICATE_PUBLIC_ANNOUNCEMENT',
    'DUPLICATE_INTERNAL_ANNOUNCEMENT',
    'ANNOUNCEMENT_HISTORY_UNVERIFIED','ANNOUNCEMENT_DELIVERY_UNVERIFIED','SOURCE_EVENT_ID_CONFLICT'
  ]);
  return codes.has(error?.message) ? error.message : 'SOURCE_OR_DELIVERY_UNVERIFIED';
}

async function main() {
  const bot = await discord('/users/@me');
  const sourceForum = await discord(`/channels/${SOURCE_FORUM_ID}`);
  const targetChannel = await discord(`/channels/${ANNOUNCEMENT_CHANNEL_ID}`);
  const internalChannel = await discord(`/channels/${INTERNAL_CHANNEL_ID}`);

  if(!bot?.id||bot.bot!==true||sourceForum?.id!==SOURCE_FORUM_ID||
     sourceForum.guild_id!==GUILD_ID||targetChannel?.id!==ANNOUNCEMENT_CHANNEL_ID||
     targetChannel.guild_id!==GUILD_ID||![0,5].includes(targetChannel.type)||
     internalChannel?.id!==INTERNAL_CHANNEL_ID||internalChannel.guild_id!==GUILD_ID||
     ![0,5].includes(internalChannel.type)||ANNOUNCEMENT_CHANNEL_ID===INTERNAL_CHANNEL_ID)
    throw Error('SOURCE_OR_DELIVERY_UNVERIFIED');

  const entries = await listSourceEntries(sourceForum);
  // Preflight all original-source entries before ANY Discord write.
  const sourceEventIdCounts = new Map();
  for (const entry of entries) {
    const id = entry.eventId || latestEventId(entry.messages || [], entry.name || '');
    if (id) sourceEventIdCounts.set(String(id), (sourceEventIdCounts.get(String(id)) || 0) + 1);
  }
  const nowUnix = Math.floor(Date.now() / 1000);
  let publicSent = 0;
  let internalSent = 0;
  let skipped = 0;
  let failed = 0;

  console.log(`Kings convoy source forum: ${sourceForum.name || SOURCE_FORUM_ID} (${SOURCE_FORUM_ID})`);
  console.log(`Kings convoy public channel: ${targetChannel.name || ANNOUNCEMENT_CHANNEL_ID} (${ANNOUNCEMENT_CHANNEL_ID})`);
  console.log(`Kings convoy internal channel: ${internalChannel.name || INTERNAL_CHANNEL_ID} (${INTERNAL_CHANNEL_ID})`);
  console.log(`Kings convoy source entries found: ${entries.length}`);

  for (const [entryIndex, entry] of entries.entries()) {
    const sourceLabel = 'source entry ' + (entryIndex + 1);
    try {
      const messages = entry.messages || [];
      const eventId = entry.eventId || latestEventId(messages, entry.name || '');
      if (eventId && sourceEventIdCounts.get(String(eventId)) > 1) {
        throw new Error('DUPLICATE_EVENT_SOURCE');
      }
      if (!eventId) {
        console.log(`- ${sourceLabel} | skipped: no TruckersMP Event ID/link found`);
        skipped += 1;
        continue;
      }

      const event = await fetchTruckersMpEvent(eventId);
      if(publicCancelled(event)||/^(cancelled|canceled|completed)$/i.test(getFieldValue(messages,['Status','Event Status'])||'')){skipped++;continue;}
      const details = detailsFrom(event, messages);
      if (!details.meetingUnix) {
        throw Error('SOURCE_OR_DELIVERY_UNVERIFIED');
      }

      const secondsUntilMeeting = details.meetingUnix - nowUnix;
      if (secondsUntilMeeting > WINDOW_2H || secondsUntilMeeting < -RECOVERY_GRACE) {
        skipped += 1;
        continue;
      }

      if (!details.departureUnix || details.departureUnix < details.meetingUnix ||
          !details.server || !locationLabel(event.departure) || !locationLabel(event.arrive)) {
        throw new Error('Convoy announcement requires a valid departure time, server, start and destination.');
      }

      // Recovery remains within two hours of meeting, but never asks Drivers
      // to join a convoy which has already departed.
      if(details.departureUnix<=nowUnix){skipped++;continue;}
      const startingNow = secondsUntilMeeting <= 0;
      const routeImage = findRouteImage(messages);
      if (!routeImage) {
        console.log(`- ${sourceLabel} | no route image found; sending verified event notice without a route attachment.`);
      }

      const existingPublic = await findExistingMessage(ANNOUNCEMENT_CHANNEL_ID, eventId, bot.id, false);
      const existingInternal = await findExistingMessage(INTERNAL_CHANNEL_ID, eventId, bot.id, true);
      const name = displayName(entry, event);

      const publicEmbeds=buildPublicNoticeEmbeds(eventId,event);
      if (!existingPublic) {
        const publicContent = buildPublicContent({ eventId, name, details, startingNow, hasRouteImage: Boolean(routeImage) });
        if (require('./kings-branding').brandMessageContent(publicContent).length > 2000) {
          throw new Error('Public convoy announcement exceeds Discord message length.');
        }
        if(DRY_RUN)console.log('Public announcement candidate validated; no write.');
        else{
          const sent=await sendPublicAnnouncement(publicContent,routeImage,eventId,publicEmbeds);
          await verifyStored(discord,ANNOUNCEMENT_CHANNEL_ID,bot.id,sent?.id,publicContent,m=>
            matchesNoticeEmbeds(m,publicEmbeds)&&(!routeImage||(m.attachments||[]).some(a=>a.filename===safeRouteFilename(routeImage.filename,routeImage.contentType))));
          console.log('CONVOY_PUBLIC_ANNOUNCEMENT_READBACK_VERIFIED');
          publicSent++;
        }
      } else {
        if(!existingPublic.content.includes(`<t:${details.meetingUnix}:t>`)||
           !existingPublic.content.includes(`https://truckersmp.com/events/${eventId}`))
          throw Error('ANNOUNCEMENT_DELIVERY_UNVERIFIED');
        if(isPublicNoticeLayout(existingPublic)&&!matchesNoticeEmbeds(existingPublic,publicEmbeds))
          throw Error('ANNOUNCEMENT_DELIVERY_UNVERIFIED');
        console.log('Public announcement existing message readback verified.');
      }

      if (!details.kingsSlot) {
        console.log(`- ${sourceLabel} | internal reminder deferred: Kings Slot is not available in the Kings source entry yet.`);
        skipped += 1;
        continue;
      }

      const internalEmbeds=noticeEmbeds(eventId,name,event,details,await ownSlotImage(messages,details));
      const internalContent = buildInternalContent({ eventId, name, details, startingNow });
      if (require('./kings-branding').brandMessageContent(internalContent).length > 2000) {
        throw new Error('Internal convoy announcement exceeds Discord message length.');
      }

      if(DRY_RUN){console.log('Internal announcement candidate validated; no write.');}
      else if (!existingInternal) {
        const sent=await sendInternalAnnouncement(internalContent,eventId,internalEmbeds);
        await verifyStored(discord,INTERNAL_CHANNEL_ID,bot.id,sent?.id,internalContent,m=>matchesNoticeEmbeds(m,internalEmbeds));
        console.log('CONVOY_INTERNAL_ANNOUNCEMENT_READBACK_VERIFIED');
        internalSent++;
      } else if (String(existingInternal.content || '').trim() !== require('./kings-branding').brandMessageContent(internalContent).trim() || !matchesNoticeEmbeds(existingInternal,internalEmbeds)) {
        await updateInternalAnnouncement(existingInternal.id, internalContent, internalEmbeds);
        await verifyStored(discord,INTERNAL_CHANNEL_ID,bot.id,existingInternal.id,internalContent,m=>matchesNoticeEmbeds(m,internalEmbeds));
        console.log('CONVOY_INTERNAL_ANNOUNCEMENT_READBACK_VERIFIED');
      } else {
        console.log(`- ${sourceLabel} | internal reminder: already-current ([stored message])`);
      }

      if (existingPublic && existingInternal) skipped += 1;
    } catch (error) {
      failed += 1;
      console.warn(
        `- ${sourceLabel} | Kings convoy announcement failed safely: ${safeAnnouncementFailure(error)}`
      );
    }
  }

  console.log(
    `Kings Convoy Announcements finished. Public sent: ${publicSent}. Internal sent: ${internalSent}. Skipped: ${skipped}. Failed: ${failed}.`
  );
  if (failed > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error('Kings Convoy Announcements failed: SOURCE_OR_DELIVERY_UNVERIFIED');
  process.exit(1);
});
