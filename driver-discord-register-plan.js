'use strict';
// Pure planning only. Inputs must come from verified complete Discord roster
// and private register. No writes, inferred joining dates or personnel decisions.
function planRegister({activeIds, identities, previouslyActiveIds, verifiedJoinDates, complete, historyVerified=false}) {
  if (complete !== true || !Array.isArray(activeIds) || !Array.isArray(previouslyActiveIds) ||
      !(identities instanceof Map) || !(verifiedJoinDates instanceof Map))
    throw Error('Verified complete register inputs required.');
  const valid = id => typeof id === 'string' && /^\d{17,20}$/.test(id);
  for (const ids of [activeIds, previouslyActiveIds]) {
    if (ids.some(id => !valid(id)) || new Set(ids).size !== ids.length)
      throw Error('Invalid or duplicate Discord roster identity.');
  }
  const active = new Set(activeIds), previous = new Set(previouslyActiveIds);
  const plan = {create:[], review:[], retain:[], departed:[], returned:[]};
  for (const id of active) {
    if (identities.has(id)) {
      plan.retain.push(id);
      if (historyVerified === true && !previous.has(id)) plan.returned.push(id);
      continue;
    }
    const date = verifiedJoinDates.get(id);
    if (!(date instanceof Date) || !Number.isFinite(date.getTime()) || date > new Date()) {
      plan.review.push(id);
      continue;
    }
    plan.create.push({userId:id, joinedAt:new Date(date.getTime())});
  }
  if (historyVerified === true) for (const id of previous) if (!active.has(id)) plan.departed.push(id);
  return plan;
}
// Prepare parser-compatible private messages, never send them here.
// The caller must reload the verified register immediately before any write.
function prepareRegisterMessages(plan, identities, now = new Date()) {
  const {parseDriverIdentityRecords} = require('./driver-identity-register');
  if (!Array.isArray(plan?.create) || !(identities instanceof Map))
    throw Error('Verified register plan required.');
  const seen = new Set(identities.keys());
  const messages = [];
  for (const entry of plan.create) {
    if (seen.has(entry.userId)) throw Error('Duplicate planned register identity.');
    const d = entry.joinedAt;
    if (!(d instanceof Date) || !Number.isFinite(d.getTime()) || d > now)
      throw Error('Invalid verified joining date.');
    const content = 'discord_id: ' + entry.userId + '\n' +
      'kings_join_date: ' + d.getUTCDate() + '.' + (d.getUTCMonth()+1) + '.' + d.getUTCFullYear();
    const parsed = parseDriverIdentityRecords(content, now);
    if (parsed.length !== 1 || parsed[0].userId !== entry.userId)
      throw Error('Invalid planned register message.');
    seen.add(entry.userId);
    messages.push(content);
  }
  return messages;
}
module.exports = {planRegister, prepareRegisterMessages};
