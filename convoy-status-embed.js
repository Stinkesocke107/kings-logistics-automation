'use strict';

const { brandDiscordPayload } = require('./kings-branding');
const { verifiedUtcInstant, discordTimestamp } = require('./convoy-time-utils');

const KINGS_BLUE = 0x182DFF;
const STATUS_MARKER = '👑 **Kings Convoy Automation**';

// Only use the banner from the verified public event response. Never treat the
// route map, a generic Kings image, or a human-supplied link as the event banner.
function eventBannerUrl(value) {
  if (typeof value !== 'string' || value.length > 2000) return null;
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.port ||
        !(u.hostname === 'truckersmp.com' || u.hostname.endsWith('.truckersmp.com'))) return null;
    return u.href;
  } catch { return null; }
}

function eventDlcs(value) {
  if (!value || typeof value !== 'object') return null;
  const rows = Object.values(value);
  if (!rows.length) return [];
  const names = rows.map(r => typeof r === 'string' ? r.trim() : null);
  if (names.some(n => !n)) return null;
  return [...new Set(names)].slice(0, 40);
}

// Slot images must come from the already inspected Discord attachment in this
// very thread. Do not select an arbitrary URL or display a conflicting old slot.
function slotImageUrl(item) {
  const img = item.kingsSlotImage || item.validation?.parsed?.kingsSlotImage;
  if (item.slotEvidenceConflict || !img?.attachmentId || !img?.capturedUrl) return null;
  try {
    const u = new URL(img.capturedUrl);
    const [, root, channel, attachment] = u.pathname.split('/');
    if (u.protocol !== 'https:' || u.username || u.password || u.port ||
        !['cdn.discordapp.com', 'media.discordapp.net'].includes(u.hostname) ||
        root !== 'attachments' || channel !== String(item.threadId) ||
        attachment !== String(img.attachmentId)) return null;
    return u.href;
  } catch { return null; }
}

function scalar(value, max = 180, fallback = 'Not available') {
  if (typeof value !== 'string' && typeof value !== 'number') return fallback;
  const text = String(value).replace(/[\r\n\t]+/g, ' ').trim();
  if (!text) return fallback;
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

function timing(seconds) {
  return Number.isSafeInteger(seconds) && seconds > 0
    ? discordTimestamp(seconds, 'f') + ' · ' + discordTimestamp(seconds, 'R')
    : 'Not available';
}

function buildConvoyStatusPayload(item, { issueName = v => v, fieldNames = {} } = {}) {
  const parsed = item.validation?.parsed || {};
  const tmp = item.truckersmp || {};
  const fresh = item.truckersmpSync?.ok === true && item.truckersmpSync?.authoritative === true &&
    item.centerSource?.identityStatus === 'verified' &&
    /^\d{1,12}$/.test(String(item.eventId || '')) && String(tmp.id) === String(item.eventId);
  const eventUrl = /^\d{1,12}$/.test(String(item.eventId || '')) &&
    item.centerSource?.identityStatus === 'verified'
    ? 'https://truckersmp.com/events/' + item.eventId : null;
  const banner = verifiedCenterBanner(item);
  const slot = slotImageUrl(item);
  const departureMs = verifiedUtcInstant(item.departureAtUtc || parsed.departureAtUtc);
  const issues = [...new Set([...(item.validation?.missing || []), ...(item.duplicateEventId ? ['duplicateEventId'] : [])])];
  const advisory = Object.entries(item.fieldReview?.fields || {})
    .filter(([, value]) => ['missing', 'review', 'unavailable'].includes(value))
    .map(([key, value]) => (fieldNames[key] || key) + ' (' + value + ')');
  const approval = item.status === 'Ready for Approval'
    ? 'Waiting for authorized Event Team / CEO approval.'
    : item.staffStatus?.authorId ? 'Authorized Kings Staff status recognized.'
    : 'No authorized Staff status detected.';
  const source = fresh ? 'TruckersMP · verified event response' : 'TruckersMP data unavailable / unverified · review required';
  const displayName = scalar(fresh ? tmp.name || item.name : item.name, 250, 'Convoy');
  const field = (name, lines) => ({ name, value: lines.join('\n'), inline: false });
  const information = [
    '**Date (UTC):** ' + scalar(parsed.eventDate, 32),
    '**Meetup:** ' + timing(item.eventUnix),
    '**Departure:** ' + timing(departureMs === null ? null : Math.floor(departureMs / 1000)),
    '**Server:** ' + scalar(fresh ? tmp.server || parsed.server : parsed.server),
    '**Organizer:** ' + scalar(fresh ? tmp.hostVtc || tmp.organizer : null),
    '**Category:** ' + scalar(parsed.eventType)
  ];
  const route = [
    '**Meeting point:** ' + scalar(parsed.meetup),
    '**Route:** ' + scalar(parsed.route || (parsed.start && parsed.destination ? parsed.start + ' → ' + parsed.destination : null), 240),
    '**DLCs:** ' + (fresh && Array.isArray(tmp.dlcs) ? (tmp.dlcs.length ? scalar(tmp.dlcs.join(', '), 200) : 'None required') : 'Not available')
  ];
  const kings = [
    '**Kings Slot:** ' + scalar(parsed.kingsSlot),
    '**Slot image:** ' + (slot ? 'Confirmed source attachment below' : item.slotEvidenceConflict ? 'Earlier image conflicts with newer slot information — review' : 'Not available / unverified'),
    '**Responsible Staff:** ' + scalar(parsed.responsibleStaff)
  ];
  if (parsed.additionalNotes) kings.push('**Notes:** ' + scalar(parsed.additionalNotes, 220));
  const review = [
    '**Status:** ' + scalar(item.status, 50),
    '**Approval:** ' + approval,
    '**Source:** ' + source,
    '**Validation:** ' + (issues.length ? scalar(issues.map(issueName).join(', '), 360) : 'All required Kings information is complete.'),
    ...(advisory.length ? ['**Field review:** ' + scalar(advisory.join(', '), 200)] : []),
    ...(!banner ? ['**Event banner:** Not available from verified TruckersMP source.'] : [])
  ];
  const details = {
    title: displayName,
    ...(eventUrl ? { url: eventUrl } : {}),
    color: KINGS_BLUE,
    footer: { text: 'Kings Logistics • Convoy Center • Existing status updates automatically' }
  };
  // Preserve actual field line breaks. Bounds are enforced by the limits of
  // individual values, with a final per-field cap for unusually long data.
  details.fields = [field('📋 Event information', information), field('🗺️ Event route', route),
    field('🚚 Kings information', kings), field('🔎 Event status & review', review)]
    .map(f => ({...f, value: f.value.length > 1024 ? f.value.slice(0, 1023) + '…' : f.value}));
  const embeds = [
    ...(banner ? [{ color: KINGS_BLUE, image: { url: banner } }] : []),
    details,
    ...(slot ? [{ color: KINGS_BLUE, title: 'Kings Slot', image: { url: slot } }] : [])
  ];
  return brandDiscordPayload({ content: STATUS_MARKER, embeds, allowed_mentions: { parse: [] } });
}

// Discord adds type, proxy URLs, dimensions and other computed fields. Compare
// only authored data, but retain image order and verify the actual attachment ID.
// Signed Discord CDN query parameters rotate; the same path is the same proof.
function comparableImage(value) {
  try {
    const u = new URL(value);
    if (u.protocol === 'https:' && !u.username && !u.password && !u.port &&
        ['cdn.discordapp.com', 'media.discordapp.net'].includes(u.hostname) &&
        /^\/attachments\/\d+\/\d+\//.test(u.pathname)) return 'discord:' + u.pathname;
    return u.href;
  } catch { return value || null; }
}
function embedProjection(embeds) {
  if (!Array.isArray(embeds)) return [];
  return embeds.map(e => ({
    color: e.color ?? null,
    title: e.title || null,
    url: e.url || null,
    description: e.description || null,
    fields: (e.fields || []).map(f => ({ name: f.name, value: f.value, inline: Boolean(f.inline) })),
    footer: e.footer?.text || null,
    image: comparableImage(e.image?.url)
  }));
}
function matchesConvoyStatus(message, expected) {
  return String(message?.content || '').trim() === expected.content.trim() &&
    JSON.stringify(embedProjection(message?.embeds)) === JSON.stringify(embedProjection(expected.embeds));
}


// One visual language for event notices. Public callers never pass Kings slot
// fields or private attachments. Verified source image is always above details.
function buildConvoyNoticeEmbeds({ eventId, name, banner, meetingUnix, departureUnix,
  server, meetingPoint, route, dlcs, distance, kingsSlot, slotImage, footer }) {
  const top = eventBannerUrl(banner);
  const eventUrl = /^\d{1,12}$/.test(String(eventId || '')) ? 'https://truckersmp.com/events/' + eventId : null;
  const fields = [
    { name: '📋 Event information', value: [
      '**Date:** ' + (Number.isSafeInteger(meetingUnix) && meetingUnix > 0 ? discordTimestamp(meetingUnix, 'D') : 'Not available'),
      '**Meetup:** ' + timing(meetingUnix), '**Departure:** ' + timing(departureUnix),
      '**Server:** ' + scalar(server)
    ].join('\n'), inline: false },
    { name: '🗺️ Event route', value: [
      '**Meeting point:** ' + scalar(meetingPoint),
      '**Route:** ' + scalar(route, 240),
      '**DLCs:** ' + (Array.isArray(dlcs) ? (dlcs.length ? scalar(dlcs.join(', '), 200) : 'None required') : scalar(dlcs, 200)),
      ...(distance ? ['**Distance:** ' + scalar(distance, 80)] : [])
    ].join('\n'), inline: false },
    ...(kingsSlot ? [{name:'🚚 Kings information',value:'**Kings Slot:** '+scalar(kingsSlot, 180),inline:false}] : []),
    ...(!top ? [{name:'Event banner',value:'Not available from verified TruckersMP source.',inline:false}] : [])
  ];
  return brandDiscordPayload({ embeds: [
    ...(top ? [{color:KINGS_BLUE,image:{url:top}}] : []),
    {color:KINGS_BLUE,title:scalar(name,250,'Kings Convoy'),...(eventUrl?{url:eventUrl}:{}),
      fields,footer:{text:'Kings Logistics • '+footer}},
    ...(slotImage ? [{color:KINGS_BLUE,title:'Kings Slot',image:{url:slotImage}}] : [])
  ] }).embeds;
}
// Independently reconstruct the public notice from the authenticated event
// response alone, without any protected Discord planning/slot text.
function buildPublicNoticeEmbeds(eventId,event) {
  const clean=v=>String(v??'').replace(/@(?:everyone|here)/gi,'').replace(/\r?\n/g,' ').trim()||null;
  const location=v=>{
    if(typeof v==='string')return clean(v);
    if(!v||typeof v!=='object')return null;
    const city=clean(v.city),place=clean(v.location||v.name);
    return city&&place&&city.toLowerCase()!==place.toLowerCase()?city+' — '+place:city||place;
  };
  const time=v=>{const ms=verifiedUtcInstant(v);return ms===null?null:Math.floor(ms/1000);};
  const from=location(event.departure),to=location(event.arrive);
  const server=typeof event.server==='string'?clean(event.server):
    clean(event.server?.name||event.server?.server||event.server?.id||event.event_server||event.game_server);
  return buildConvoyNoticeEmbeds({eventId,name:clean(event.name||event.title),banner:event.banner,
    meetingUnix:time(event.meetup_at),departureUnix:time(event.start_at),server,
    meetingPoint:from,route:from&&to?from+' → '+to:null,dlcs:eventDlcs(event.dlcs),
    footer:'Convoy Announcement'});
}
function isPublicNoticeLayout(message) {
  return String(message?.content||'').includes('**TruckersMP Event:** <https://') ||
    (message?.embeds||[]).some(e=>e.footer?.text==='Kings Logistics • Convoy Announcement');
}
function matchesNoticeEmbeds(message, expected) {
  return JSON.stringify(embedProjection(message?.embeds)) === JSON.stringify(embedProjection(expected));
}
function sameVerifiedSlotImage(message, image) {
  return Boolean(image && (message?.embeds || []).some(e => comparableImage(e.image?.url) === comparableImage(image)));
}
function verifiedCenterBanner(item) {
  return item.truckersmpSync?.ok === true && item.truckersmpSync?.authoritative === true &&
    item.centerSource?.identityStatus === 'verified' && /^\d{1,12}$/.test(String(item.eventId || '')) &&
    String(item.truckersmp?.id) === String(item.eventId) ? eventBannerUrl(item.truckersmp.bannerUrl) : null;
}
module.exports = { eventBannerUrl, eventDlcs, slotImageUrl, buildConvoyStatusPayload, matchesConvoyStatus,
  buildConvoyNoticeEmbeds, buildPublicNoticeEmbeds, isPublicNoticeLayout, matchesNoticeEmbeds, sameVerifiedSlotImage, verifiedCenterBanner };

