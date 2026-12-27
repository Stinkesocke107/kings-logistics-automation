require('./kings-branding').installDiscordBranding();
const fs = require('fs');
const { archivedThreads: readArchivedThreads, combineThreads, threadMessages: readThreadMessages } = require('./event-original-source-pagination');

const {resolveIdentity,readLabeledField,slotReview,normalizeEventType,forumTagIds}=require('./convoy-center-source');
const {inspect:inspectCompleteness}=require('./convoy-completeness');
const TOKEN = process.env.DISCORD_BOT_TOKEN;
const GUILD_ID = process.env.DISCORD_GUILD_ID || '1114967437788577792';
const FORUM_ID = process.env.DISCORD_CONVOY_FORUM_ID || '1550619824005062697';
const WRITE_MODE = /^(?:1|true|yes|on)$/i.test(process.env.DISCORD_WRITE_MODE || '');
const STATUS_MESSAGE_MARKER = '👑 **Kings Convoy Automation**';

const EVENT_TEAM_ROLE_IDS = new Set([
  '1378658861816217600',
  '1363949241138941952',
  '1492930716156166165',
  '1492930713459364031',
  '1199767340787703828',
  '1433646186778329228',
  '1492929616019718285',
  '1114967608920395866'
]);

if (!TOKEN) {
  console.error('Missing DISCORD_BOT_TOKEN. Add it as a GitHub Actions repository secret.');
  process.exit(1);
}

const API = 'https://discord.com/api/v10';
const memberRoleCache = new Map();

async function discord(path, options = {}) {
  const method = options.method || 'GET';
  const headers = {
    Authorization: `Bot ${TOKEN}`,
    'User-Agent': 'Kings Logistics Convoy Checker/3.2'
  };

  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetch(`${API}${path}`, {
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

function extractEventId(text = '') {
  const match = text.match(/truckersmp\.com\/events\/(\d+)/i);
  return match ? match[1] : null;
}

function isImageAttachment(attachment) {
  const type = String(attachment?.content_type || '');
  const name = String(attachment?.filename || '');
  return type.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(name);
}

function kingsSlotImages(messages = [], threadId = null) {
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
          messageUrl: threadId
            ? `https://discord.com/channels/${GUILD_ID}/${threadId}/${message.id}`
            : null
        }))
    )
    .sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0));
}

function hasImage(messages = []) {
  return kingsSlotImages(messages).length > 0;
}

function isConfirmedSlot(value) {
  if (!value) return false;
  const cleaned = value.trim();
  if (/\b(?:no|none|n\/?a|tbd|pending|waiting|unconfirmed|not\s+confirmed|not\s+booked)\b/i.test(cleaned)) {
    return false;
  }
  return cleaned.length > 0;
}

function validDateParts(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;
}

function toFourDigitYear(year) {
  const value = Number(year);
  if (String(year).length === 2) return value >= 70 ? 1900 + value : 2000 + value;
  return value;
}

function parseEventDate(value) {
  if (!value) return null;
  const text = value.trim();
  let match = text.match(/^(20\d{2}|19\d{2})-(\d{1,2})-(\d{1,2})$/);

  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (!validDateParts(year, month, day)) return null;
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  match = text.match(/^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{2,4})$/);
  if (!match) return null;

  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = toFourDigitYear(match[3]);
  if (!validDateParts(year, month, day)) return null;

  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function formatEventDate(isoDate) {
  if (!isoDate) return null;
  const [year, month, day] = isoDate.split('-');
  return `${day}.${month}.${year}`;
}

function isTestThreadName(name = '') {
  return /^\s*\[?test\]?(?:\s|[-_:])/i.test(name);
}

async function getMemberRoles(message) {
  const inlineRoles = message.member?.roles || [];
  if (inlineRoles.length > 0) {
    return { roles: inlineRoles, source: 'message.member', error: null };
  }

  const userId = message.author?.id || null;
  if (!userId) return { roles: [], source: 'none', error: 'Message has no author ID.' };
  if (memberRoleCache.has(userId)) return memberRoleCache.get(userId);

  try {
    const member = await discord(`/guilds/${GUILD_ID}/members/${userId}`);
    const result = {
      roles: member.roles || [],
      source: 'guild-member-lookup',
      error: null
    };
    memberRoleCache.set(userId, result);
    return result;
  } catch (error) {
    const result = {
      roles: [],
      source: 'guild-member-lookup',
      error: error.message
    };
    memberRoleCache.set(userId, result);
    return result;
  }
}

function detectStatusPhrase(text = '') {
  const value = stripMarkdown(text).toLowerCase();
  if (/\b(cancelled|canceled)\b/.test(value)) return 'Cancelled';
  if (/\b(completed|finished)\b/.test(value)) return 'Completed';
  if (/\b(needs?\s+(?:more\s+)?information|needs?\s+info|missing\s+information)\b/.test(value)) {
    return 'Needs Information';
  }
  if (/\bready\s+for\s+approval\b/.test(value)) return 'Ready for Approval';
  if (/\bsubmitted\b/.test(value)) return 'Submitted';
  if (
    /\b(?:scheduled|approved)\b/.test(value) &&
    !/\b(?:not|isn['’]?t|is\s+not)\s+(?:yet\s+)?approved\b/.test(value)
  ) {
    return 'Scheduled';
  }
  return null;
}

function isTemplateThread(thread, tagNamesById) {
  if (/\btemplate\b/i.test(thread.name || '')) return true;
  return (thread.applied_tags || [])
    .map((tagId) => tagNamesById.get(tagId) || '')
    .some((name) => /\btemplate\b/i.test(name));
}

function checkFields(starterText, messages, threadId = null) {
  const rawType = getFieldValue(starterText, ['Event Type', 'Convoy Type', 'Type']);
  const eventType=normalizeEventType(rawType)||rawType;
  const eventDateRaw = getFieldValue(starterText, ['Event Date', 'Convoy Date', 'Date']);
  const eventDate = parseEventDate(eventDateRaw);
  const responsibleStaff = getFieldValue(starterText, ['Responsible Staff', 'Responsible Person', 'Staff', 'Organizer']);
  const kingsSlot = getFieldValue(starterText, ['Kings Slot', 'Slot Confirmation', 'Confirmed Slot', 'Slot Number', 'Slot']);
  const route = getFieldValue(starterText, ['Route']);
  const start = getFieldValue(starterText, ['Start', 'Starting Point', 'Departure']);
  const destination = getFieldValue(starterText, ['Destination', 'End', 'End Point']);
  const meetup = getFieldValue(starterText, ['Meeting Point', 'Meeting Location', 'Meetup', 'Meetup Point']);
  const meetupTime = getFieldValue(starterText, ['Meeting Time', 'Meetup Time']);
  const slotImages = kingsSlotImages(messages, threadId);
  const slotImage = slotImages[0] || null;
  const slotSource=readLabeledField(starterText,['Kings Slot','Slot Confirmation','Confirmed Slot','Slot Number','Slot']);
  const imageUsable=slotReview(kingsSlot,slotImage,slotSource?{...slotSource,messageId:threadId}:null).imageUsable;
  const kingsSlotConfirmed = imageUsable || isConfirmedSlot(kingsSlot) || (String(eventType || '').trim().toLowerCase() === 'kings convoy' && /^(?:Kings Organizer\s*\/\s*Assembly Area|Kings Assembly Area)$/i.test(String(kingsSlot || '').trim()));
  const effectiveKingsSlot = kingsSlot || (imageUsable ? 'Confirmed — Slot image' : null);

  const checks = {
    eventLink: /https?:\/\/(?:www\.)?truckersmp\.com\/events\/\d+/i.test(starterText),
    eventType: ['Kings Convoy','Partner Convoy','External Convoy'].includes(eventType),
    eventDate: Boolean(eventDate),
    responsibleStaff: Boolean(responsibleStaff),
    kingsSlotConfirmed,
    route: Boolean(route || (start && destination)),
    meetup: Boolean(meetup),
    meetupTime: Boolean(meetupTime),
    imageProof: Boolean(slotImage)
  };

  // Slot images are now a valid way to CONFIRM the Kings slot, but an image is
  // not a separate required field when the slot is otherwise confirmed.
  const missing = Object.entries(checks)
    .filter(([,ok]) => !ok)
    .map(([name]) => name);

  return {
    checks,
    missing,
    complete: missing.length === 0,
    parsed: {
      eventType,
      eventDateRaw,
      eventDate,
      responsibleStaff,
      kingsSlot: effectiveKingsSlot,
      kingsSlotImage: slotImage,
      kingsSlotImages: slotImages,
      route,
      start,
      destination,
      meetup,
      meetupTime
    }
  };
}

async function getArchivedForumThreads() {
  return readArchivedThreads(discord, FORUM_ID);
}

async function getThreadMessages(threadId) {
  return readThreadMessages(discord, threadId);
}

function getStarterMessage(messages, threadId) {
  const starter = messages.find((message) => message.id === threadId);
  if (!starter) throw new Error('Convoy original starter missing');
  return starter;
}

async function getStaffStatus(messages,minimumMessageId=null) {
  const candidates = [];

  for (const message of messages) {
    if (message.author?.bot || message.webhook_id || (minimumMessageId&&BigInt(message.id)<BigInt(minimumMessageId))) continue;

    const status = detectStatusPhrase(message.content || '');
    if (!status) continue;

    const roleInfo = await getMemberRoles(message);
    const matchedRoleIds = roleInfo.roles.filter((roleId) => EVENT_TEAM_ROLE_IDS.has(roleId));
    if (matchedRoleIds.length === 0) continue;

    candidates.push({
      status,
      authorId: message.author?.id || null,
      messageId: message.id,
      timestamp: message.timestamp || '',
      roleSource: roleInfo.source,
      matchedRoleIds
    });
  }

  candidates.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  return candidates[0] || null;
}

function deriveStatus({ validation, staffStatus, starterText, duplicate }) {
  const explicitStatus = staffStatus?.status || null;

  // Preserve an authorized final decision even if an old event link expires.
  if (explicitStatus === 'Cancelled' || explicitStatus === 'Completed') return explicitStatus;

  if (duplicate) return 'Needs Information';

  if (!validation.complete) {
    const hasSubmissionSignal =
      Boolean(extractEventId(starterText)) ||
      Object.values(validation.parsed).some(Boolean);
    return hasSubmissionSignal ? 'Needs Information' : 'Submitted';
  }

  if (explicitStatus === 'Needs Information') return 'Needs Information';
  if (explicitStatus === 'Scheduled') return 'Scheduled';
  return 'Ready for Approval';
}

function statusKey(status) {
  return status.replace(/\s+/g, '').replace(/^./, (char) => char.toLowerCase());
}

function friendlyIssueName(issue) {
  const names = {
    eventLink: 'TruckersMP Event Link',
    eventType: 'Event Type',
    eventDate: 'Event Date (DD.MM.YYYY)',
    responsibleStaff: 'Responsible Staff',
    kingsSlotConfirmed: 'Confirmed Kings Slot',
    route: 'Route',
    meetup: 'Meeting Point',
    meetupTime: 'Meeting Time',
    imageProof: 'Slot / Event image proof',
    eventIdentity: 'Conflicting Event ID — authorized Staff correction required',
    duplicateEventId: 'Duplicate TruckersMP Event ID'
  };
  return names[issue] || issue;
}

function buildDiscordStatusMessage(item) {
  const issues = [
    ...(item.validation?.missing || []),
    ...(item.duplicateEventId ? ['duplicateEventId'] : [])
  ];

  const validationLine = issues.length === 0
    ? '✅ **Validation:** All required information is complete.'
    : `⚠️ **Missing / Issue:** ${issues.map(friendlyIssueName).join(', ')}`;

  let approvalLine = 'ℹ️ **Approval:** No authorized staff status has been detected yet.';
  if (item.status === 'Ready for Approval') {
    approvalLine = '⏳ **Approval:** Waiting for Event Team / CEO approval.';
  } else if (item.staffStatus?.authorId) {
    approvalLine = '✅ **Staff status:** Recognized from an authorized Kings role.';
  }

  const eventLine = item.eventId ? `🔗 **TruckersMP Event ID:** ${item.eventId}` : null;
  const eventDateLine = item.validation?.parsed?.eventDate
    ? `📅 **Event Date:** ${formatEventDate(item.validation.parsed.eventDate)}`
    : null;

  return [
    STATUS_MESSAGE_MARKER,
    '',
    `**Status:** \`${item.status}\``,
    validationLine,
    approvalLine,
    eventLine,
    eventDateLine,
    '',
    '🤖 Kings Convoy Center checks are scheduled about every 5 minutes (GitHub may delay). This message changes only when convoy details or status change.'
  ].filter(Boolean).join('\n');
}

async function syncDiscordStatus(item, messages, botId) {
  if (!WRITE_MODE) return { action: 'disabled' };
  if (item.archived) return { action: 'skipped', reason: 'archived-thread' };
  if (item.locked) return { action: 'skipped', reason: 'locked-thread' };

  const content = buildDiscordStatusMessage(item);
  const existing = messages.find((message) =>
    message.author?.id === botId &&
    (message.content || '').includes(STATUS_MESSAGE_MARKER)
  );

  if (!existing) {
    const created = await discord(`/channels/${item.threadId}/messages`, {
      method: 'POST',
      body: {
        content,
        allowed_mentions: { parse: [] }
      }
    });
    return { action: 'created', messageId: created?.id || null };
  }

  if (normalize(existing.content || '') === normalize(content)) {
    return { action: 'unchanged', messageId: existing.id };
  }

  const updated = await discord(`/channels/${item.threadId}/messages/${existing.id}`, {
    method: 'PATCH',
    body: {
      content,
      allowed_mentions: { parse: [] }
    }
  });

  return { action: 'updated', messageId: updated?.id || existing.id };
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

async function syncForumStatusTag(item, statusTagIds, allStatusTagIds) {
  if (!WRITE_MODE) return { action: 'disabled' };
  if (item.archived) return { action: 'skipped', reason: 'archived-thread' };
  if (item.locked) return { action: 'skipped', reason: 'locked-thread' };

  const targetTagId = statusTagIds.get(item.status);
  if (!targetTagId) {
    return { action: 'skipped', reason: 'missing-status-tag', status: item.status };
  }

  const current = [...(item.appliedTagIds || [])];
  const preserved = current.filter((tagId) => !allStatusTagIds.has(tagId));
  const desired = [...preserved, targetTagId];

  if (desired.length > 5) {
    return { action: 'skipped', reason: 'too-many-tags', preservedTagCount: preserved.length };
  }

  const sameSet =
    current.length === desired.length &&
    current.every((tagId) => desired.includes(tagId));

  if (sameSet) return { action: 'unchanged', tagId: targetTagId };

  await discord(`/channels/${item.threadId}`, {
    method: 'PATCH',
    body: { applied_tags: desired }
  });

  item.appliedTagIds = desired;
  return { action: 'updated', tagId: targetTagId };
}

function appendGithubSummary(report) {
  const summaryPath=process.env.GITHUB_STEP_SUMMARY;
  if(!summaryPath)return;
  const s=report.summary;
  fs.appendFileSync(summaryPath,'# Kings Convoy Checker\n\nMode: '+report.mode+
    '\n\nThreads: '+s.totalThreads+' · Errors: '+s.errors+' · Duplicate Event IDs: '+s.duplicateEventIds+
    ' · Identity review: '+s.identityReview+'\n');
}

async function main() {
  const bot = await discord('/users/@me');
  const forum = await discord(`/channels/${FORUM_ID}`);

  if (forum.guild_id !== GUILD_ID) {
    throw new Error(`Forum ${FORUM_ID} does not belong to guild ${GUILD_ID}.`);
  }

  const availableTags = forum.available_tags || [];
  const tagNamesById = new Map(availableTags.map((tag) => [tag.id, tag.name]));
  const { statusTagIds, allStatusTagIds } = getStatusTagConfiguration(availableTags);

  const activeData = await discord(`/guilds/${GUILD_ID}/threads/active`);
  if (!Array.isArray(activeData?.threads)) throw new Error('Convoy active source unavailable');
  const activeThreads = activeData.threads.filter((thread) => thread?.parent_id === FORUM_ID);
  const archivedThreads = await getArchivedForumThreads();
  const byId = combineThreads(activeThreads, archivedThreads, FORUM_ID);

  const results = [];
  const messagesByThreadId = new Map();

  for (const thread of byId.values()) {
    if (isTemplateThread(thread, tagNamesById)) {
      results.push({
        threadId: thread.id,
        name: thread.name,
        archived: Boolean(thread.thread_metadata?.archived),
        ignored: true,
        ignoreReason: 'template'
      });
      continue;
    }

    try {
      const tags=forumTagIds(thread.applied_tags);
      const messages = await getThreadMessages(thread.id);
      messagesByThreadId.set(thread.id, messages);

      const starter = getStarterMessage(messages, thread.id);
      const starterText = normalize(starter.content || '');
      const validation = checkFields(starterText, messages, thread.id);
      const centerSource=await resolveIdentity(messages,thread.id,async message=>{
        const roleInfo=await getMemberRoles(message);
        return roleInfo.roles.some(id=>EVENT_TEAM_ROLE_IDS.has(id));
      });
      // An existing approval cannot be transferred to a corrected Event ID.
      const staffStatus=centerSource.identityStatus==='conflict'?null:
        await getStaffStatus(messages,centerSource.correctionMessageId);
      validation.checks.eventLink=centerSource.identityStatus==='verified';
      validation.missing=validation.missing.filter(x=>x!=='eventLink');
      if(!validation.checks.eventLink)validation.missing.push('eventLink');
      if(centerSource.identityStatus==='conflict')validation.missing.push('eventIdentity');
      validation.complete=validation.missing.length===0;

      results.push({
        threadId: thread.id,
        name: thread.name,
        testThread: isTestThreadName(thread.name || ''),
        archived: Boolean(thread.thread_metadata?.archived),
        locked: Boolean(thread.thread_metadata?.locked),
        ownerId: thread.owner_id || null,
        starterAuthorId: starter.author?.id || null,
        eventId: centerSource.eventId,
        centerSource,
        messageCountChecked: messages.length,
        attachmentCount: messages.reduce(
          (count, message) => count + (message.attachments || []).length,
          0
        ),
        appliedTagIds: tags,
        tagNames: tags
          .map((tagId) => tagNamesById.get(tagId))
          .filter(Boolean),
        staffStatus,
        validation,
        starterTextForStatus: starterText
      });
    } catch (error) {
      results.push({
        threadId: thread.id,
        name: thread.name,
        testThread: isTestThreadName(thread.name || ''),
        archived: Boolean(thread.thread_metadata?.archived),
        status: 'Error',
        error: 'Convoy original source unreadable (details withheld)'
      });
    }
  }

  const actualConvoys = results.filter((item) => !item.ignored);
  const eventMap = new Map();

  for (const item of actualConvoys) {
    if (item.testThread || !item.eventId) continue;
    if (!eventMap.has(item.eventId)) eventMap.set(item.eventId, []);
    eventMap.get(item.eventId).push(item.threadId);
  }

  const duplicateEventIds = [...eventMap.entries()]
    .filter(([, threadIds]) => threadIds.length > 1)
    .map(([eventId, threadIds]) => ({ eventId, threadIds }));

  const duplicateThreadIds = new Set(
    duplicateEventIds.flatMap((item) => item.threadIds)
  );

  for (const item of actualConvoys) {
    if (item.error) continue;

    item.duplicateEventId = duplicateThreadIds.has(item.threadId);
    item.status = deriveStatus({
      validation: item.validation,
      staffStatus: item.staffStatus,
      starterText: item.starterTextForStatus,
      duplicate: item.duplicateEventId
    });

    delete item.starterTextForStatus;
  }

  if (WRITE_MODE) {
    for (const item of actualConvoys) {
      if (item.error) continue;

      try {
        item.forumTagSync = await syncForumStatusTag(item, statusTagIds, allStatusTagIds);
      } catch (error) {
        item.forumTagSync = { action: 'failed', error: error.message };
        console.warn('Convoy forum tag sync failed (details withheld).');
      }

      try {
        item.discordStatusSync = await syncDiscordStatus(
          item,
          messagesByThreadId.get(item.threadId) || [],
          bot.id
        );
      } catch (error) {
        item.discordStatusSync = { action: 'failed', error: error.message };
        console.warn('Convoy status sync failed (details withheld).');
      }
    }
  }

  const statusCounts = {};
  for (const item of actualConvoys) {
    if (!item.status) continue;
    const key = statusKey(item.status);
    statusCounts[key] = (statusCounts[key] || 0) + 1;
  }

  const statusTagsAvailable = Object.fromEntries(
    [...statusTagIds.entries()].map(([status, tagId]) => [
      status,
      { id: tagId, name: tagNamesById.get(tagId) || null }
    ])
  );

  const report = {
    generatedAt: new Date().toISOString(),
    mode: WRITE_MODE ? 'DISCORD_MESSAGE_AND_TAG_WRITE' : 'READ_ONLY',
    guildId: GUILD_ID,
    forumId: FORUM_ID,
    bot: { id: bot.id, username: bot.username },
    forum: {
      id: forum.id,
      name: forum.name,
      type: forum.type,
      statusTagsAvailable
    },
    summary: {
      totalThreads: results.length,
      actualConvoys: actualConvoys.length,
      ignoredTemplates: results.filter((item) => item.ignored).length,
      testThreads: actualConvoys.filter((item) => item.testThread).length,
      activeThreads: activeThreads.length,
      archivedThreads: results.filter((item) => item.archived).length,
      errors: actualConvoys.filter((item) => item.error).length,
      duplicateEventIds: duplicateEventIds.length,
      identityReview: actualConvoys.filter(item=>item.centerSource&&item.centerSource.identityStatus!=='verified').length,
      statuses: statusCounts
    },
    duplicateEventIds,
    threads: results
  };

  const baseline=fs.existsSync('data/convoy-completeness-state.json')?JSON.parse(fs.readFileSync('data/convoy-completeness-state.json','utf8')):{};
  report.sourceCompleteness=inspectCompleteness(report,baseline);
  fs.mkdirSync('output', { recursive: true });
  fs.writeFileSync(
    'output/convoy-check-results.json',
    JSON.stringify(report, null, 2)
  );

  appendGithubSummary(report);

  console.log('Kings Convoy Checker connected successfully.');
  console.log('Convoy Center source: '+report.summary.actualConvoys+' threads; '+report.summary.errors+
    ' unreadable; '+report.summary.duplicateEventIds+' duplicate Event IDs; '+report.summary.identityReview+' identity review indicators.');
  console.log('Convoy status counts: '+JSON.stringify(report.summary.statuses));
  console.log(
    WRITE_MODE
      ? '\nDiscord write mode: bot creates/edits its own convoy status message and synchronizes existing forum status tags.'
      : '\nREAD_ONLY mode: no Discord data was changed.'
  );
  if (report.sourceCompleteness.status!=='ok'||actualConvoys.some((item) => item.error || item.forumTagSync?.action === 'failed' || item.discordStatusSync?.action === 'failed')) {
    process.exitCode = 1;
  }

}

main().catch((error) => {
  console.error('Kings Convoy Checker failed (private source details withheld).');
  process.exit(1);
});
