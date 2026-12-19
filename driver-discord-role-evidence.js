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
module.exports = {extractRoleGrants};
