// Private, read-only Kings Driver Loyalty + identity register.
// Legacy two-line records remain supported; verified platform IDs are optional.
// No IDs or dates are written to the public GitHub repository.
const { parseDriverIdentityRecord, parseDriverIdentityRecords, formatAutomaticRecord, createPlatformIndex, addIdentityToIndex } = require('./driver-identity-register');
const {assertReadOnlyTextRole}=require('./private-text-reader-permissions');
const {GUILD_ID,REGISTER_CHANNEL_ID}=require('./driver-register-completeness');
const {parseReturnRecord,isOwnedReturnMessage}=require('./driver-loyalty-return-evidence');
const VIEW_CHANNEL = 1n << 10n;
// Channel readers only; never use this allowlist in authorizedManager.
const REGISTER_READERS=new Set(['head of hr','hr manager']);
const MAX_MESSAGES = 2000;
const CHANNEL_NAME = 'driver-loyalty-records';

function normalizeRoleName(name = '') {
  return String(name).normalize('NFKD').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}
// Approved register-only readers are deliberately separate from author authority.
function registerReaderLabel(role){
  const name=normalizeRoleName(role?.name);
  return REGISTER_READERS.has(name)?name:null;
}
function managementRole(role) {
  const name=normalizeRoleName(role?.name);
  if(new Set([
    'ceo', 'ceo founder', 'kings ceo', 'kings ceo founder',
    'management', 'kings management', 'head management', 'kings head management'
  ]).has(name)) return true;
  // Department-specific top Leadership titles remain Management, rather than
  // ordinary Staff / Driver roles. Explicit department allowlist prevents
  // broad access through arbitrary role-name fragments.
  // Real Kings HR titles can be department-first (HR Management) or
  // leadership-first (Head Management HR). Accept only exact HR titles.
  if (new Set(['hr management','hr head management','human resources management',
    'human resources head management','kings hr management',
    'kings hr head management']).has(name)) return true;
  return /^(?:kings )?(?:head management|management) (?:human resources|hr|events|event coordination|creative|driver services|driver operations|development|media|community support)$/.test(name);
}
const parseRecord = parseDriverIdentityRecord;

function authorizedManager(userId, members, roles, ownerId) {
  if (String(userId) === String(ownerId)) return true;
  const member = members.find((m) => String(m?.user?.id) === String(userId));
  if (!member || member.user?.bot || !Array.isArray(member.roles)) return false;
  const byId = new Map(roles.map((r) => [String(r.id), r]));
  return member.roles.some((id) => managementRole(byId.get(String(id))));
}
function assertPrivateChannel(channel, guildId, roles, members, ownerId, botId) {
  if (String(channel.guild_id) !== String(guildId) || Number(channel.type) !== 0) {
    throw new Error('Kings Loyalty register must be a text channel in this Kings Discord.');
  }
  if (!Array.isArray(channel.permission_overwrites)) {
    throw new Error('Could not verify private Loyalty channel permissions.');
  }
  const byId = new Map(roles.map((r) => [String(r.id), r]));
  const all = channel.permission_overwrites;
  const everyoneOverwrites = all.filter((o) => String(o.id) === String(guildId) && Number(o.type) === 0);
  const everyone=everyoneOverwrites[0];
  if (everyoneOverwrites.length!==1 || !(BigInt(String(everyone.deny || '0')) & VIEW_CHANNEL) || (BigInt(String(everyone.allow || '0')) & VIEW_CHANNEL)) {
    throw new Error('Kings Loyalty register must deny View Channel to @everyone.');
  }
  // Collect every unsafe explicit View Channel grant in one read-only pass.
  // Never log member IDs or the private register contents. A blocked channel
  // stays unreadable until ALL unauthorized grants have been removed.
  const unsafeRoles = new Set();
  let unsafeMemberGrants = 0;
  for (const overwrite of all) {
    const canView = Boolean(BigInt(String(overwrite.allow || '0')) & VIEW_CHANNEL);
    if (!canView) continue;
    if (Number(overwrite.type) === 0) {
      const role = byId.get(String(overwrite.id));
      const name=normalizeRoleName(role?.name);
      if(registerReaderLabel(role)) {
        const unique=roles.filter(r=>normalizeRoleName(r?.name)===name).length===1 &&
          roles.filter(r=>String(r.id)===String(overwrite.id)).length===1 &&
          all.filter(o=>Number(o.type)===0&&String(o.id)===String(overwrite.id)).length===1;
        if(!unique)throw Error('Loyalty register blocked: ambiguous approved reader metadata.');
        assertReadOnlyTextRole({channel,role,everyoneRole:byId.get(String(guildId)),
          everyoneOverwrite:everyone,roleOverwrite:overwrite,scope:'Loyalty register'});
      } else if (!managementRole(role) && String(role?.tags?.bot_id || '') !== String(botId)) {
        unsafeRoles.add(normalizeRoleName(role?.name || 'unknown role'));
      }
    } else if (Number(overwrite.type) === 1) {
      if (String(overwrite.id) !== String(botId) &&
          !authorizedManager(overwrite.id, members, roles, ownerId)) {
        unsafeMemberGrants++;
      }
    } else {
      throw new Error('Unknown channel permission overwrite type.');
    }
  }
  if (unsafeRoles.size || unsafeMemberGrants) {
    const names = Array.from(unsafeRoles).sort();
    const visible = names.slice(0, 20).join(', ');
    const extra = Math.max(0, names.length - 20);
    const details = [
      unsafeRoles.size ? 'non-Management role with View Channel access: ' +
        visible + (extra ? ' (and ' + extra + ' more roles)' : '') : null,
      unsafeMemberGrants ? unsafeMemberGrants +
        ' non-Management individual member View Channel grant(s)' : null
    ].filter(Boolean);
    throw new Error('Loyalty register has unsafe private-channel permissions: ' +
      details.join('; ') + '.');
  }
}
// The Discord history API returns newest-first pages. Validate every cursor,
// including unrelated notes, so repeated/overlapping pages cannot be accepted
// as complete source history. Decimal string IDs are compared losslessly.
function validateRegisterPage(batch, before='') {
  if (!Array.isArray(batch) || batch.length > 100)
    throw Error('Invalid private Loyalty register message history.');
  let previous = before ? BigInt(before) : null;
  for (const message of batch) {
    const id = message?.id;
    if (typeof id !== 'string' || !/^[1-9]\d{0,19}$/.test(id) ||
        (previous !== null && BigInt(id) >= previous))
      throw Error('Invalid, duplicate or overlapping private register message history.');
    previous = BigInt(id);
  }
  return batch.length ? batch.at(-1).id : before;
}
// Accept only the authenticated Kings automation account in the exact private
// register, and only the single canonical two-field format. No other bot,
// webhook, embed, batch, edited record or platform-ID claim is authorized.
function authorizedAutomaticRegisterMessage(message,{botId,guildId,channelId}={}) {
  if (guildId!==GUILD_ID || channelId!==REGISTER_CHANNEL_ID ||
      typeof botId!=='string' || !/^[1-9]\d{16,19}$/.test(botId) ||
      message?.author?.id!==botId || message.author.bot!==true ||
      message.channel_id!==channelId || message.webhook_id ||
      message.type!==0 || message.edited_timestamp!==null ||
      !Array.isArray(message.embeds) || message.embeds.length ||
      !Array.isArray(message.attachments) || message.attachments.length ||
      typeof message.id!=='string' || !/^[1-9]\d{16,19}$/.test(message.id))
    return false;
  try {
    const records=parseDriverIdentityRecords(message.content);
    return records.length===1 && message.content===formatAutomaticRecord(records[0].userId,records[0].joinedAt);
  } catch {
    return false;
  }
}
function authorizedRegisterMessage(message, members, roles, ownerId, scope) {
  if (message?.author?.bot===true) return authorizedAutomaticRegisterMessage(message,scope);
  return Boolean(message && !message.webhook_id && !message.author?.bot &&
    authorizedManager(message.author?.id, members, roles, ownerId));
}
async function loadRegister(discord, guildId, roles, members, botId, options = {}) {
  const desiredId = String(options.channelId || '').trim();
  const name = String(options.channelName || CHANNEL_NAME).toLowerCase();
  const channels = await discord('/guilds/' + guildId + '/channels');
  if (!Array.isArray(channels)) throw new Error('Discord channel directory unavailable.');
  const candidates = channels.filter((c) => desiredId
    ? String(c.id) === desiredId
    : String(c.name).toLowerCase() === name && Number(c.type) === 0);
  if (candidates.length === 0 && !desiredId) {
    // Before a Management-only channel has been configured, preserve existing
    // roles and the established Discord-joined_at calculation.
    return { enabled: false, records: new Map(), identities: new Map(), platformIndex: createPlatformIndex(), channelId: null };
  }
  if (candidates.length !== 1) throw new Error('Missing or ambiguous private Kings Loyalty channel.');
  const channel = candidates[0];
  const guild = await discord('/guilds/' + guildId);
  if (!guild?.owner_id) throw new Error('Cannot verify Kings Discord owner.');
  assertPrivateChannel(channel, guildId, roles, members, guild.owner_id, botId);

  const records = new Map();
  const loyaltyReturns=new Map(),returnGrants=new Set();
  // Memory-only identity lookup for later Live Tracker and Driver integrations.
  const identities = new Map();
  // Optional in-memory source locators, for the CEO's private comparison only.
  const recordLocations=options.includeRecordLocations?new Map():null;
  const platformIndex = createPlatformIndex();
  let before = '', scannedMessages=0, automaticRecords=0;
  for (let page = 0; page < MAX_MESSAGES / 100; page++) {
    const params = new URLSearchParams({limit:'100'});
    if (before) params.set('before', before);
    const batch = await discord('/channels/' + channel.id + '/messages?' + params);
    const nextBefore = validateRegisterPage(batch, before);
    scannedMessages+=batch.length;
    for (const message of batch) {
      const returned=parseReturnRecord(message.content);
      if(returned){
        if(!isOwnedReturnMessage(message,{botId,guildId:String(guildId),channelId:String(channel.id)})||
          returnGrants.has(returned.grantId))
          throw Error('Private Loyalty return record owner or unique grant unverified.');
        returnGrants.add(returned.grantId);
        const old=loyaltyReturns.get(returned.userId);
        if(!old||BigInt(returned.grantId)>BigInt(old.grantId))loyaltyReturns.set(returned.userId,returned);
        continue;
      }
      const parsedRecords = parseDriverIdentityRecords(message.content);
      if (!parsedRecords.length) continue;
      if (!authorizedRegisterMessage(message, members, roles, guild.owner_id,
        {botId,guildId:String(guildId),channelId:String(channel.id)})) {
        throw new Error('Loyalty record was posted by a non-Management member; no role changes allowed.');
      }
      if (message.author?.bot===true) automaticRecords++;
      for (const parsed of parsedRecords) {
        if (records.has(parsed.userId)) {
          throw new Error('Duplicate Loyalty register entry for the same Discord ID; remove outdated entry first.');
        }
        addIdentityToIndex(platformIndex, parsed);
        records.set(parsed.userId, parsed.joinedAt);
        identities.set(parsed.userId, parsed);
        if(recordLocations)recordLocations.set(parsed.userId,{messageId:message.id,recordsInMessage:parsedRecords.length});
      }
    }
    if (batch.length < 100) {
      for(const [id,row] of loyaltyReturns)if(!records.has(id)||records.get(id).toISOString().slice(0,10)>=row.date)
        throw Error('Loyalty return lacks an earlier original Kings identity.');
      return { enabled: true, records, identities, platformIndex, channelId: String(channel.id),
      ...(options.includeLoyaltyReturns?{loyaltyReturns}:{}),
      ...(automaticRecords?{automaticRecords}:{}), ...(options.includeMessageCount?{scannedMessages}:{}),
      ...(recordLocations?{recordLocations}:{}) };
    }
    before = nextBefore;
    if (!before) throw new Error('Incomplete private Loyalty record history.');
  }
  throw new Error('Private Loyalty record channel exceeds the safe reading limit.');
}
module.exports = {MAX_MESSAGES,parseRecord, registerReaderLabel, managementRole, authorizedManager, assertPrivateChannel, validateRegisterPage, authorizedRegisterMessage, authorizedAutomaticRegisterMessage, loadRegister};
