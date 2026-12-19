'use strict';

// Validates a complete official TMP roster before any consumer can interpret
// absent records as departures. Never drop malformed rows or log identities.
function positiveId(value) {
  if(typeof value!=='number' && (typeof value!=='string'||!/^\d+$/.test(value)))return null;
  const id=Number(value);
  return Number.isSafeInteger(id)&&id>0?id:null;
}
function validateOfficialRoster(payload, {details=false}={}) {
  const members=payload?.response?.members;
  if((payload?.error!==undefined&&payload.error!==false&&payload.error!=='false') || !Array.isArray(members)||!members.length)
    throw Error('Official Kings VTC roster is unavailable or empty.');
  const ids=new Set(), membershipIds=new Set();
  for(const member of members) {
    const id=positiveId(member?.user_id);
    if(id===null||ids.has(id))
      throw Error('Official Kings VTC roster has invalid or duplicate identities.');
    ids.add(id);
    if(details) {
      const membershipId=positiveId(member?.id);
      if(membershipId===null||membershipIds.has(membershipId)||
          typeof member?.username!=='string'||!member.username.trim())
        throw Error('Official Kings VTC roster has invalid or duplicate membership records.');
      membershipIds.add(membershipId);
    }
  }
  return members;
}
module.exports={validateOfficialRoster};
