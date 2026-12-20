require('./kings-branding').installDiscordBranding();
const { brandMessageContent } = require('./kings-branding');
const fs = require('fs');
const { parseMeetingTime, discordTimestamp } = require('./convoy-time-utils');
const { isArchivedApprovedFuture } = require('./convoy-archived-reminder-policy');

const {threadMessages:readThreadMessages}=require('./event-original-source-pagination');
const {assertSameSource,assertTruckersMpIdentity,readLabeledField,slotReview,normalizeEventType,previousCategoryObserved,inspectConvoyFields,summarizeConvoyFields,FIELD_NAMES}=require('./convoy-center-source');
const TOKEN = process.env.DISCORD_BOT_TOKEN;
const GUILD_ID = process.env.DISCORD_GUILD_ID || '1114967437788577792';
const FORUM_ID = process.env.DISCORD_CONVOY_FORUM_ID || '1550619824005062697';
const REPORT_PATH = 'output/convoy-check-results.json';
const WRITE_MODE = !/^(?:0|false|no|off)$/i.test(process.env.CONVOY_FINALIZE_WRITE_MODE || 'true');
const STATUS_MESSAGE_TEXT = 'Kings Convoy Automation';
const STATUS_MESSAGE_MARKER = '👑 **Kings Convoy Automation**';

if (!TOKEN) {
  console.error('Missing DISCORD_BOT_TOKEN.');
  process.exit(1);
}

if (!fs.existsSync(REPORT_PATH)) {
  console.error(`Missing ${REPORT_PATH}. Run convoy-checker.js first.`);
  process.exit(1);
}

const API = 'https://discord.com/api/v10';

async function discord(path, options = {}) {
  const method = options.method || 'GET';
  const headers = {
    Authorization: `Bot ${TOKEN}`,
    'User-Agent': 'Kings Logistics Convoy Finalizer/1.0'
  };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetch(`${API}${path}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(15000)
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error('Discord API '+response.status+' (Convoy source response withheld)');
  }
  if (!text) return null;
  try { return JSON.parse(text); } catch { throw Error('Convoy Discord response JSON invalid'); }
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

function getFieldValue(text, labels) {
  return readLabeledField(text,labels)?.value||null;
}

function isImageAttachment(attachment) {
  const type = String(attachment?.content_type || '');
  const name = String(attachment?.filename || '');
  return type.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(name);
}

function latestHumanSlotImages(messages, threadId) {
  return (messages || [])
    .filter((message) => !message.author?.bot&&!message.webhook_id)
    .flatMap((message) =>
      (message.attachments || [])
        .filter(isImageAttachment)
        .map((attachment) => ({
          messageId: String(message.id),
          attachmentId: String(attachment.id || ''),
          timestamp: message.timestamp || null,
          filename: attachment.filename || 'slot-image',
          contentType: attachment.content_type || null,
          width: Number(attachment.width || 0) || null,
          height: Number(attachment.height || 0) || null,
          capturedUrl: attachment.url || null,
          messageUrl: `https://discord.com/channels/${GUILD_ID}/${threadId}/${message.id}`
        }))
    )
    .sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0));
}

function latestHumanField(messages, labels) {
  const sorted = [...(messages || [])]
    .filter((message) => !message.author?.bot&&!message.webhook_id)
    .sort((a,b)=>BigInt(a.id)>BigInt(b.id)?-1:BigInt(a.id)<BigInt(b.id)?1:0);

  for (const message of sorted) {
    const field = readLabeledField(message.content || '', labels);
    if (field) return {...field,messageId:message.id,timestamp:message.timestamp||null};
  }
  return null;
}

function latestHumanEventLink(messages) {
  const sorted = [...(messages || [])]
    .filter((message) => !message.author?.bot&&!message.webhook_id)
    .sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0));

  for (const message of sorted) {
    const match = String(message.content || '').match(/https?:\/\/(?:www\.)?truckersmp\.com\/events\/(\d+)/i);
    if (match) {
      return {
        eventId: match[1],
        url: `https://truckersmp.com/events/${match[1]}`,
        messageId: message.id,
        timestamp: message.timestamp || null
      };
    }
  }
  return null;
}

function isResponsibleStaff(value = '') {
  return /<@!?\d+>/.test(String(value));
}

function isKingsAssembly(value = '') {
  return /^(?:Kings Organizer\s*\/\s*Assembly Area|Kings Assembly Area)$/i.test(String(value).trim());
}

function isConfirmedSlot(value = '') {
  const text = String(value).trim();
  if (!text) return false;
  if (/\b(?:not\s+confirmed|unconfirmed|pending|waiting|requested|request|tbd|unknown|none|no)\b/i.test(text)) return false;
  return (
    /\bconfirmed\b[\s\S]*\bslot\s*[#:-]?\s*\d+\b/i.test(text) ||
    /\bslot\s*[#:-]?\s*\d+\b[\s\S]*\bconfirmed\b/i.test(text)
  );
}

function detectStatusPhrase(text = '') {
  const value = String(text).toLowerCase();
  if (/\b(cancelled|canceled)\b/.test(value)) return 'Cancelled';
  if (/\b(completed|finished)\b/.test(value)) return 'Completed';
  if (/\bneeds?\s+(?:more\s+)?information\b|\bneeds?\s+info\b|\bmissing\s+information\b/.test(value)) return 'Needs Information';
  if (/\bready\s+for\s+approval\b/.test(value)) return 'Ready for Approval';
  if (/\bsubmitted\b/.test(value)) return 'Submitted';
  if (/\b(?:scheduled|approved)\b/.test(value)) return 'Scheduled';
  return null;
}

function statusKey(status) {
  return String(status || 'Unknown').replace(/\s+/g, '').replace(/^./, (char) => char.toLowerCase());
}

function getStatusTagConfiguration(availableTags) {
  const statusTagIds = new Map();
  const allStatusTagIds = new Set();
  for (const tag of availableTags || []) {
    const status = detectStatusPhrase(tag.name || '');
    if (!status) continue;
    allStatusTagIds.add(tag.id);
    if (!statusTagIds.has(status)) statusTagIds.set(status, tag.id);
  }
  return { statusTagIds, allStatusTagIds };
}

function friendlyIssueName(issue) {
  const names = {
    eventLink: 'TruckersMP Event Link',
    responsibleStaff: 'Responsible Staff (@mention)',
    kingsSlotConfirmed: 'Kings Slot confirmation (uploaded slot image or confirmed slot text)',
    slotEvidenceConflict: 'Newer slot correction conflicts with earlier image — Event Staff review',
    truckersmpSync: 'TruckersMP event data unavailable',
    eventDate: 'Event Date unavailable from TruckersMP',
    route: 'Route unavailable from TruckersMP',
    meetup: 'Meeting Point unavailable from TruckersMP',
    meetupTime: 'Meeting Time unavailable from TruckersMP',
    meetingTimeTimezone: 'Kings Meeting Time override needs a timezone (example: 18:30 UTC)',
    eventIdentity: 'Conflicting Event ID — authorized Staff correction required',
    duplicateEventId: 'Duplicate TruckersMP Event ID'
  };
  return names[issue] || issue;
}

function applyFinalFields(item, messages) {
  item.validation = item.validation || {};
  item.validation.parsed = item.validation.parsed || {};
  const parsed = item.validation.parsed;
  const sources = {};

  const source=assertSameSource(item,messages);
  const eventLink=source.identityStatus==='verified'?{
    eventId:source.eventId,url:'https://truckersmp.com/events/'+source.eventId,messageId:source.sourceMessageId
  }:null;
  if(eventLink)sources.eventLink=eventLink;
  if(item.truckersmpSync?.ok)assertTruckersMpIdentity(item.truckersmp,source.eventId);

  const responsibleStaff = latestHumanField(messages, ['Responsible Staff', 'Responsible Person', 'Staff', 'Organizer']);
  const kingsSlot = latestHumanField(messages, ['Kings Slot', 'Slot Confirmation', 'Confirmed Slot', 'Slot Number', 'Slot']);
  const slotImages = latestHumanSlotImages(messages, item.threadId);
  const slotImage = slotImages[0] || null;
  const slotEvidence=slotReview(kingsSlot?kingsSlot.value:parsed.kingsSlot,slotImage,kingsSlot);
  item.slotEvidenceConflict=slotEvidence.conflict;
  const routeOverride = latestHumanField(messages, ['Route']);
  const meetupOverride = latestHumanField(messages, ['Meeting Point', 'Meeting Location', 'Meetup', 'Meetup Point']);
  const meetupTimeOverride = latestHumanField(messages, ['Meeting Time', 'Meetup Time']);
  const notesOverride = latestHumanField(messages, ['Additional Notes', 'Notes']);
  const eventTypeOverride = latestHumanField(messages, ['Event Type', 'Convoy Type']);

  if (responsibleStaff) {
    parsed.responsibleStaff = responsibleStaff.value;
    sources.responsibleStaff = responsibleStaff;
  }
  if (kingsSlot) {
    parsed.kingsSlot = kingsSlot.value;
    sources.kingsSlot = kingsSlot;
  }

  if (slotImage) {
    parsed.kingsSlotImage = slotImage;
    parsed.kingsSlotImages = slotImages;
    item.kingsSlotImage = slotImage;
    item.kingsSlotImages = slotImages;
    sources.kingsSlotImage = slotImage;

    if ((!parsed.kingsSlot||!isConfirmedSlot(parsed.kingsSlot)&&!isKingsAssembly(parsed.kingsSlot)) && slotEvidence.imageUsable) {
      parsed.kingsSlot = 'Confirmed — Slot image';
    }
  }

  const tmpOk = Boolean(item.truckersmpSync?.ok && item.truckersmpSync?.authoritative && item.truckersmp?.authoritative);
  const authoritative = tmpOk ? item.truckersmp.authoritative : null;

  if (authoritative) {
    for (const key of ['route', 'start', 'destination', 'meetup', 'meetupTime', 'departureTime', 'departureAtUtc']) {
      const value = authoritative[key];
      if (value !== null && value !== undefined && String(value).trim() !== '') parsed[key] = value;
    }
    if (authoritative.eventDate) {
      parsed.eventDate = authoritative.eventDate;
      parsed.eventDateRaw = authoritative.eventDate;
    }
    sources.truckersmp = {
      eventId: item.eventId || item.truckersmp?.id || null,
      syncedAt: item.truckersmpSync?.syncedAt || null,
      authoritative: true
    };
  }

  // Internal classification belongs to Kings Event Staff, not the TruckersMP host.
  if (eventTypeOverride) {
    parsed.eventType = normalizeEventType(eventTypeOverride.value)||eventTypeOverride.value;
    sources.eventTypeOverride = eventTypeOverride;
  }
  if (routeOverride?.value) {
    parsed.route = routeOverride.value;
    sources.routeOverride = routeOverride;
  }
  if (meetupOverride?.value) {
    parsed.meetup = meetupOverride.value;
    sources.meetupOverride = meetupOverride;
  }
  if (meetupTimeOverride?.value) {
    parsed.meetupTime = meetupTimeOverride.value;
    sources.meetupTimeOverride = meetupTimeOverride;
  }
  if (notesOverride) {
    parsed.additionalNotes = notesOverride.value;
    sources.additionalNotes = notesOverride;
  }

  // Same-source compatibility evidence, no event or staff identifiers.
  item.categoryCompatibility={previousObserved:previousCategoryObserved(messages,item.threadId),explicitClear:!!eventTypeOverride&&eventTypeOverride.value===null};
  const eventDate = parsed.eventDate || null;
  const meetingTime = parsed.meetupTime || null;
  const parsedTime = parseMeetingTime(eventDate, meetingTime);

  const checks = {
    eventLink: Boolean(eventLink),
    responsibleStaff: isResponsibleStaff(parsed.responsibleStaff),
    kingsSlotConfirmed: (String(parsed.eventType || '').trim().toLowerCase() === 'kings convoy' && isKingsAssembly(parsed.kingsSlot)) || slotEvidence.imageUsable || isConfirmedSlot(parsed.kingsSlot),
    eventType: ['Kings Convoy', 'Partner Convoy', 'External Convoy'].includes(parsed.eventType),
    imageProof: Boolean(slotImage),
    truckersmpSync: tmpOk,
    eventDate: Boolean(eventDate),
    route: Boolean(parsed.route || (parsed.start && parsed.destination)),
    meetup: Boolean(parsed.meetup),
    meetupTime: Boolean(meetingTime)
  };

  const missing = Object.entries(checks)
    .filter(([,ok]) => !ok)
    .map(([name]) => name);

  if (eventDate && meetingTime && !parsedTime) missing.push('meetingTimeTimezone');
  if(slotEvidence.conflict)missing.push('slotEvidenceConflict');
  if(source.identityStatus==='conflict')missing.push('eventIdentity');

  // Store real departure independently from meeting time for future time-spacing checks.
  item.departureAtUtc = parsed.departureAtUtc || null;
  item.validation.checks = checks;
  item.validation.missing = [...new Set(missing)];
  item.validation.complete = item.validation.missing.length === 0;
  item.eventTimeValid = Boolean(parsedTime);
  item.eventUnix = parsedTime?.unix || null;
  item.eventTimeOffsetMinutes = parsedTime?.offsetMinutes ?? null;
  item.eventTimeZone = parsedTime?.zoneLabel || null;
  item.manualRequirements = {
    eventLink: Boolean(eventLink),
    responsibleStaff: isResponsibleStaff(parsed.responsibleStaff),
    kingsSlotConfirmed: checks.kingsSlotConfirmed
  };
  item.kingsOverrides = {
    route: routeOverride?.value || null,
    meetingPoint: meetupOverride?.value || null,
    meetingTime: meetupTimeOverride?.value || null,
    additionalNotes: notesOverride?.value || null
  };

  return { parsedTime, sources };
}

function deriveStatus(item) {
  const explicitStatus = item.staffStatus?.status || null;
  if(item.centerSource?.identityStatus==='conflict')return 'Needs Information';
  if (explicitStatus === 'Cancelled' || explicitStatus === 'Completed') return explicitStatus;
  // Public organiser cancellation is authoritative for the event itself.
  if (item.truckersmpSync?.ok && item.truckersmp?.publicCancelled === true) return 'Cancelled';
  if (item.duplicateEventId) return 'Needs Information';
  if (!item.validation?.complete) return 'Needs Information';
  if (explicitStatus === 'Needs Information') return 'Needs Information';
  if (explicitStatus === 'Scheduled') return 'Scheduled';
  return 'Ready for Approval';
}

function buildStatusMessage(item) {
  const issues = [
    ...(item.validation?.missing || []),
    ...(item.duplicateEventId ? ['duplicateEventId'] : [])
  ];
  const parsed = item.validation?.parsed || {};
  const validationLine = issues.length === 0
    ? '✅ **Validation:** TruckersMP data loaded and all required Kings information is complete.'
    : `⚠️ **Missing / Issue:** ${issues.map(friendlyIssueName).join(', ')}`;

  let approvalLine = 'ℹ️ **Approval:** No authorized staff status has been detected yet.';
  if (item.status === 'Ready for Approval') {
    approvalLine = '⏳ **Approval:** Waiting for Event Team / CEO approval.';
  } else if (item.staffStatus?.authorId) {
    approvalLine = '✅ **Staff status:** Recognized from an authorized Kings role.';
  }

  const tmpDisplay = Boolean(item.truckersmpSync?.ok && item.truckersmpSync?.authoritative);
  const advisory=Object.entries(item.fieldReview?.fields||{}).filter(([,v])=>['missing','review','unavailable'].includes(v)).map(([k,v])=>FIELD_NAMES[k]+' ('+v+')');
  const compact=value=>String(value||'').slice(0,160);
  const lines=[
    STATUS_MESSAGE_MARKER,
    '',
    `**Status:** \`${item.status}\``,
    validationLine,
    approvalLine,
    item.eventId ? `🔗 **TruckersMP Event ID:** ${item.eventId}` : null,
    tmpDisplay ? `🌐 **Event Source:** TruckersMP Event #${item.eventId || item.truckersmp?.id} · authoritative` : null,
    tmpDisplay&&item.truckersmp?.name ? `📌 **Event Name:** ${compact(item.truckersmp.name)}` : null,
    tmpDisplay&&(item.truckersmp?.hostVtc||item.truckersmp?.organizer) ? `🏢 **Organizer:** ${compact(item.truckersmp.hostVtc||item.truckersmp.organizer)}` : null,
    advisory.length?`🔎 **Additional field review:** ${advisory.join(', ')} (advisory only)` : null,
    parsed.eventType ? `📋 **Event Type:** ${compact(parsed.eventType)}` : null,
    parsed.departureTime ? `🚦 **Departure Time:** ${parsed.departureTime}` : null,
    parsed.eventDate ? `📅 **Event Date:** ${parsed.eventDate}` : null,
    parsed.route ? `🛣️ **Route:** ${compact(parsed.route)}` : null,
    parsed.meetup ? `📍 **Meeting Point:** ${compact(parsed.meetup)}` : null,
    (item.truckersmp?.game || item.truckersmp?.server)
      ? `🎮 **Game / Server:** ${compact([item.truckersmp?.game, item.truckersmp?.server].filter(Boolean).join(' · '))}`
      : null,
    item.eventUnix ? `🕒 **Meeting Time:** ${discordTimestamp(item.eventUnix, 'F')} · ${discordTimestamp(item.eventUnix, 'R')}` : null,
    parsed.responsibleStaff ? `👤 **Responsible Staff:** ${compact(parsed.responsibleStaff)}` : null,
    parsed.kingsSlot ? `🚚 **Kings Slot:** ${compact(parsed.kingsSlot)}` : null,
    parsed.kingsSlotImage ? `🖼️ **Slot Image:** Uploaded evidence${item.slotEvidenceConflict?' (earlier evidence — review)':''}` : null,
    '',
    '🤖 Kings Convoy Center checks are scheduled about every 15 minutes (GitHub may delay). This message changes only when convoy details or status change.'
  ].filter(Boolean);
  // Bound oversized free-text fields without dropping the core review labels.
  for(const max of [120,90,60]){
    if(lines.join('\n').length<=1900)break;
    for(let i=0;i<lines.length;i++)if(/^(?:📌|🏢|🛣️|📍|🎮|👤|🚚)/u.test(lines[i])&&lines[i].length>max)lines[i]=lines[i].slice(0,max-1)+'…';
  }
  const base=lines.join('\n');
  const notes=parsed.additionalNotes?`📝 **Additional Notes:** ${compact(parsed.additionalNotes)}`:null;
  if(notes&&base.length+notes.length+1<1900)lines.splice(lines.length-1,0,notes);
  return lines.join('\n');
}

async function syncStatusMessage(item, messages, botId) {
  if (item.archived || item.locked) return { action: 'skipped', reason: item.archived ? 'archived-thread' : 'locked-thread' };

  const statusMessages = (messages || [])
    .filter((message) => message.author?.id === botId && String(message.content || '').includes(STATUS_MESSAGE_TEXT))
    .sort((a, b) => new Date(a.timestamp || 0) - new Date(b.timestamp || 0));

  const content = buildStatusMessage(item);
  const expectedStoredContent = brandMessageContent(content);
  let canonical = statusMessages[0] || null;
  let action = 'unchanged';

  if (!canonical) {
    canonical = await discord(`/channels/${item.threadId}/messages`, {
      method: 'POST',
      body: { content, allowed_mentions: { parse: [] } }
    });
    action = 'created';
  } else if (normalize(canonical.content || '') !== normalize(expectedStoredContent)) {
    canonical = await discord(`/channels/${item.threadId}/messages/${canonical.id}`, {
      method: 'PATCH',
      body: { content, allowed_mentions: { parse: [] } }
    });
    action = 'updated';
  }

  if(!canonical?.id)throw Error('Convoy status message identity unverified');
  const actual=await discord('/channels/'+item.threadId+'/messages/'+canonical.id);
  if(String(actual?.id)!==String(canonical.id)||actual?.author?.id!==botId||actual?.webhook_id||
      normalize(actual.content||'')!==normalize(expectedStoredContent))
    throw Error('Convoy status message readback unverified');
  let removedDuplicates = 0;
  for (const duplicate of statusMessages.slice(1)) {
    await discord(`/channels/${item.threadId}/messages/${duplicate.id}`, { method: 'DELETE' });
    removedDuplicates += 1;
  }

  return { action, messageId: canonical?.id || null, removedDuplicates };
}

async function syncStatusTag(item, thread, statusTagIds, allStatusTagIds) {
  if (item.archived || item.locked) return { action: 'skipped', reason: item.archived ? 'archived-thread' : 'locked-thread' };
  const targetTagId = statusTagIds.get(item.status);
  if (!targetTagId) return { action: 'skipped', reason: 'missing-status-tag' };

  const current = [...(thread.applied_tags || [])];
  const preserved = current.filter((tagId) => !allStatusTagIds.has(tagId));
  const desired = [...preserved, targetTagId];
  if (desired.length > 5) return { action: 'skipped', reason: 'too-many-tags' };

  const sameSet = current.length === desired.length && current.every((tagId) => desired.includes(tagId));
  if (sameSet) return { action: 'unchanged', tagId: targetTagId };

  await discord(`/channels/${item.threadId}`, { method: 'PATCH', body: { applied_tags: desired } });
  const actual=await discord('/channels/'+item.threadId);
  if(actual?.id!==item.threadId||actual.parent_id!==FORUM_ID||actual.guild_id!==GUILD_ID||!Array.isArray(actual.applied_tags)||actual.applied_tags.length!==desired.length||!desired.every(id=>actual.applied_tags.includes(id)))throw Error('Convoy forum status tag readback unverified');
  item.appliedTagIds = desired;
  return { action: 'updated', tagId: targetTagId };
}

function refreshReportSummary(report) {
  const counts = {};
  for (const item of report.threads || []) {
    if (item.ignored || item.error || !item.status) continue;
    const key = statusKey(item.status);
    counts[key] = (counts[key] || 0) + 1;
  }
  report.summary = report.summary || {};
  report.summary.statuses = counts;
}

async function main() {
  const report = JSON.parse(fs.readFileSync(REPORT_PATH, 'utf8'));
  const bot = await discord('/users/@me');
  const forum = await discord(`/channels/${FORUM_ID}`);
  if (forum.guild_id && forum.guild_id !== GUILD_ID) {
    throw new Error(`Forum ${FORUM_ID} does not belong to guild ${GUILD_ID}.`);
  }

  const { statusTagIds, allStatusTagIds } = getStatusTagConfiguration(forum.available_tags || []);
  if(report.centerSynchronization?.complete!==true)throw Error('Convoy finalization needs a reconciled source generation');
  let failed = 0;
  let changed = false;
  const prepared=[];

  for (const item of report.threads || []) {
    // Archived Discord threads are still valid approved FUTURE Kings events.
    // Finalize their local data read-only; never unarchive or write status/tags.
    if (item.ignored || item.error || item.locked ||
        (item.archived && !isArchivedApprovedFuture(item))) continue;

    try {
      const thread = await discord(`/channels/${item.threadId}`);
      if(thread?.id!==item.threadId||thread.parent_id!==FORUM_ID||thread.guild_id!==GUILD_ID||
        Boolean(thread.thread_metadata?.archived)!==Boolean(item.archived)||Boolean(thread.thread_metadata?.locked)!==Boolean(item.locked)||thread.name!==item.name||
        !Array.isArray(thread.applied_tags)||JSON.stringify([...thread.applied_tags].sort())!==JSON.stringify([...(item.appliedTagIds||[])].sort()))throw Error('Convoy thread identity, title, tags or lifecycle changed');
      const messages=await readThreadMessages(discord,item.threadId);
      assertSameSource(item,messages);
      const before = JSON.stringify({
        eventId: item.eventId || null,
        parsed: item.validation?.parsed || {},
        checks: item.validation?.checks || {},
        missing: item.validation?.missing || [],
        status: item.status || null,
        eventUnix: item.eventUnix || null
      });

      applyFinalFields(item, messages);
      item.status = deriveStatus(item);
      item.fieldReview=inspectConvoyFields(item);

      // Prepare every eligible original before doing ANY Discord status write.
      prepared.push({item,thread,messages});
      const after = JSON.stringify({
        eventId: item.eventId || null,
        parsed: item.validation?.parsed || {},
        checks: item.validation?.checks || {},
        missing: item.validation?.missing || [],
        status: item.status || null,
        eventUnix: item.eventUnix || null
      });
      if (before !== after) changed = true;

    } catch {
      failed+=1;
      item.error='Convoy finalization source unverified';
      item.status='Error';
      console.warn('Convoy finalization source changed or is incomplete (details withheld).');
    }
  }

  if(!failed){
    for(const {item,thread,messages} of prepared){
      try{
        if(WRITE_MODE){
          item.discordStatusSync=await syncStatusMessage(item,messages,bot.id);
          item.forumTagSync=await syncStatusTag(item,thread,statusTagIds,allStatusTagIds);
        }else{
          item.discordStatusSync={action:'skipped',reason:'read-only-finalize'};
          item.forumTagSync={action:'skipped',reason:'read-only-finalize'};
        }
        item.finalizedAt=new Date().toISOString();
      }catch{
        failed++;item.error='Convoy finalized status delivery unverified';
        console.warn('Convoy finalized status delivery failed (details withheld).');
      }
    }
  }
  report.summary.errors=(report.threads||[]).filter(item=>!item.ignored&&item.error).length;
  report.centerFinalization={version:1,complete:failed===0&&report.summary.errors===0,prepared:prepared.length,failed};
  refreshReportSummary(report);
  report.fieldReviewSummary=summarizeConvoyFields(report.threads);
  report.finalization = {
    mode: WRITE_MODE ? 'TRUCKERSMP_FIRST_WITH_KINGS_OVERRIDES' : 'READ_ONLY_TRUCKERSMP_FIRST_WITH_KINGS_OVERRIDES',
    manualRequired: ['TruckersMP Event Link', 'Responsible Staff @mention', 'Kings Slot text OR an uploaded Kings slot image'],
    optionalOverrides: ['Meeting Point', 'Meeting Time', 'Route', 'Additional Notes'],
    changed,
    finalizedAt: new Date().toISOString()
  };

  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(`Kings Convoy Finalizer finished. Mode: ${WRITE_MODE ? 'write' : 'read-only'}. Changed: ${changed ? 'yes' : 'no'}. Failed: ${failed}.`);
  if (!report.centerFinalization.complete) process.exitCode = 1;
}

main().catch((error) => {
  console.error('Kings Convoy Finalizer failed (private source details withheld).');
  process.exit(1);
});
