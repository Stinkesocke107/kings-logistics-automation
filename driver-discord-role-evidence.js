'use strict';
// Pure extraction from verified, complete Discord audit-log input.
// MEMBER_ROLE_UPDATE = 25. No API calls or membership decisions.
function extractRoleGrants({entries, roleId, complete, now = new Date()}) {
  const valid = id => typeof id === 'string' && /^[1-9]\d{16,19}$/.test(id);
  if (complete !== true || !Array.isArray(entries) || !valid(roleId) ||
      !(now instanceof Date) || !Number.isFinite(now.getTime()))
    throw Error('Verified audit history required.');
  const seen = new Set(), grants = new Map();
  for (const entry of entries) {
    if (!valid(entry?.id) || seen.has(entry.id)) throw Error('Invalid audit event identity.');
    seen.add(entry.id);
    if (entry.action_type !== 25) continue;
    if (!valid(entry.target_id) || !Array.isArray(entry.changes))
      throw Error('Invalid member role audit event.');
    const time = new Date(Number((BigInt(entry.id) >> 22n) + 1420070400000n));
    if (time > now) throw Error('Future audit event.');
    for (const change of entry.changes) {
      if (change.key !== '$add') continue;
      if (!Array.isArray(change.new_value) || change.new_value.some(r => !valid(r?.id)))
        throw Error('Invalid role addition evidence.');
      if (!change.new_value.some(r => r.id === roleId)) continue;
      const previous = grants.get(entry.target_id);
      if (!previous || time < previous) grants.set(entry.target_id,time);
    }
  }
  return grants;
}
// Fetch a bounded audit window. Never label a truncated window complete.
async function fetchRoleAuditWindow(discord, guildId, {maxPages=20, since} = {}) {
  if (typeof discord !== 'function' || !/^[1-9]\d{16,19}$/.test(guildId) ||
      !Number.isInteger(maxPages) || maxPages < 1 || maxPages > 100 ||
      !(since instanceof Date) || !Number.isFinite(since.getTime()))
    throw Error('Invalid audit window request.');
  const entries = [];
  let before;
  for (let page=0; page<maxPages; page++) {
    const query = new URLSearchParams({action_type:'25',limit:'100'});
    if (before) query.set('before',before);
    const response = await discord('/guilds/'+guildId+'/audit-logs?'+query);
    const batch = response?.audit_log_entries;
    if (!Array.isArray(batch) || batch.length > 100) throw Error('Audit history unavailable.');
    let cursor = before;
    for (const event of batch) {
      if (typeof event?.id !== 'string' || !/^[1-9]\d{16,19}$/.test(event.id) ||
          (cursor && BigInt(event.id) >= BigInt(cursor)))
        throw Error('Invalid audit pagination.');
      cursor = event.id;
      const time = Number((BigInt(event.id)>>22n)+1420070400000n);
      if (time >= since.getTime()) entries.push(event);
    }
    if (batch.length < 100 || (cursor && Number((BigInt(cursor)>>22n)+1420070400000n)<since.getTime()))
      return {entries,complete:true};
    before = cursor;
  }
  throw Error('Audit window exceeds safe pagination limit.');
}
// Compose the existing pure planner with verified audit evidence.
// A recent audit window alone cannot establish a historical first membership.
function planFromAudit({roster, audit, roleId, firstMembershipIds, now=new Date()}) {
  const {planRegister}=require('./driver-discord-register-plan');
  if (!(firstMembershipIds instanceof Set)) throw Error('Verified first membership scope required.');
  const grants=extractRoleGrants({...audit,roleId,now});
  const verifiedJoinDates=new Map([...grants].filter(([id])=>firstMembershipIds.has(id)));
  return planRegister({...roster,verifiedJoinDates});
}
module.exports = {extractRoleGrants, fetchRoleAuditWindow, planFromAudit};
