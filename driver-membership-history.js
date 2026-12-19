'use strict';
// Pure private membership history reducer. Caller must persist atomically in
// a verified private store; never persist personal records in GitHub.
function applyMembershipEvent(history,event,roleId) {
  const valid=id=>typeof id==='string' && /^[1-9]\d{16,19}$/.test(id);
  if (!(history instanceof Map)||!valid(roleId)||!valid(event?.id)||!valid(event.target_id)||
      event.action_type!==25||!Array.isArray(event.changes)) throw Error('Invalid membership event.');
  const changes=event.changes.filter(c=>c.key==='$add'||c.key==='$remove');
  for(const c of changes) if(!Array.isArray(c.new_value)||c.new_value.some(r=>!valid(r?.id))) throw Error('Invalid role change.');
  const relevant=changes.filter(c=>c.new_value.some(r=>r.id===roleId));
  if(!relevant.length)return history;
  if(relevant.length!==1)throw Error('Ambiguous membership event.');
  const old=history.get(event.target_id);
  if(old?.lastEventId && BigInt(event.id)<=BigInt(old.lastEventId))return history;
  const active=relevant[0].key==='$add';
  const at=new Date(Number((BigInt(event.id)>>22n)+1420070400000n)).toISOString();
  const next=new Map(history);
  next.set(event.target_id,{...old,active,lastEventId:event.id,lastChangedAt:at,
    events:[...(old?.events??[]),{id:event.id,active,at}],
    firstJoinedAt:old?.firstJoinedAt??null});
  return next;
}
// Seed historical dates only from the already verified private identity register.
function seedMembershipHistory(history, records) {
  if (!(history instanceof Map) || !(records instanceof Map)) throw Error('Verified history and register required.');
  const next = new Map(history);
  for (const [id,date] of records) {
    if (typeof id !== 'string' || !/^[1-9]\d{16,19}$/.test(id) ||
        !(date instanceof Date) || !Number.isFinite(date.getTime()) || date > new Date())
      throw Error('Invalid historical register record.');
    const old = next.get(id);
    const firstJoinedAt = date.toISOString();
    if (old?.firstJoinedAt && old.firstJoinedAt !== firstJoinedAt)
      throw Error('Conflicting historical joining date.');
    next.set(id,{...old,firstJoinedAt});
  }
  return next;
}
// Apply a verified complete batch in chronological order. The caller must
// establish that entries cover the interval after the checkpoint without gaps.
// Persist history AND cursor together in an authorized private store, never GitHub.
// No inference of first membership dates, server-leave events or audit retention.
function applyMembershipBatch(state,{entries,complete,roleId,now=new Date()}={}) {
  const valid=id=>typeof id==='string' && /^[1-9]\d{16,19}$/.test(id);
  if (!(state?.history instanceof Map) ||
      !(state.cursor===null || valid(state.cursor)) ||
      complete!==true || !Array.isArray(entries) || !valid(roleId) ||
      !(now instanceof Date) || !Number.isFinite(now.getTime()))
    throw Error('Verified membership batch and checkpoint required.');
  const seen=new Set();
  for (const e of entries) {
    if (!valid(e?.id) || e.action_type!==25 || seen.has(e.id) ||
        (state.cursor!==null && BigInt(e.id)<=BigInt(state.cursor)) ||
        Number((BigInt(e.id)>>22n)+1420070400000n)>now.getTime())
      throw Error('Invalid or overlapping membership batch.');
    seen.add(e.id);
  }
  const ordered=[...entries].sort((a,b)=>BigInt(a.id)<BigInt(b.id)?-1:1);
  let history=state.history, cursor=state.cursor;
  for (const event of ordered) {
    const previous=history.get(event.target_id);
    if (previous?.lastEventId && BigInt(event.id)<=BigInt(previous.lastEventId))
      throw Error('Membership history is ahead of checkpoint.');
    history=applyMembershipEvent(history,event,roleId);
    cursor=event.id;
  }
  return {history,cursor};
}
module.exports={applyMembershipEvent,seedMembershipHistory,applyMembershipBatch};
