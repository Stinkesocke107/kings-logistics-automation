'use strict';

// AUTHORITATIVE for CURRENT Discord Staff hierarchy-role assignments only.
// These observable roles do NOT prove a historically approved HR appointment,
// department contract, original appointment date or staff promotion decision.
// No network, local writes, member/role changes, or personal identifiers in
// returned aggregate. The caller supplies a complete, freshly fetched guild
// role + member snapshot.
const HIERARCHY=Object.freeze([
  'Head Management','Management','Director','Team Lead','Staff'
]);
const ID=/^\d{17,20}$/;

function normalizeRole(value){
  return String(value||'').normalize('NFKD').toLowerCase()
    .replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' ');
}


function validateMember(member, seen){
  const id=member?.user?.id;
  if(typeof id!=='string'||!ID.test(id)||seen.has(id)||
      !Array.isArray(member.roles)||member.roles.some(r=>typeof r!=='string'||!ID.test(r))||
      new Set(member.roles).size!==member.roles.length||
      (member.user.bot!==undefined&&typeof member.user.bot!=='boolean')){
    throw new Error('Kings Staff member roster contains missing or duplicate verified identities or invalid roles.');
  }
  seen.add(id);
  return id;
}

// The Discord list endpoint is snowflake-cursor paginated. Never return a
// partial roster: an apparent missing member could trigger a public departure.
async function fetchCompleteStaffGuildMembers(fetchPage,{pageSize=1000,maxPages=20}={}){
  if(typeof fetchPage!=='function'||!Number.isInteger(pageSize)||pageSize<1||pageSize>1000||
      !Number.isInteger(maxPages)||maxPages<1||maxPages>20)
    throw new Error('Invalid Staff roster pagination configuration.');
  const result=[], seen=new Set();
  let after=null;
  for(let pageIndex=0;pageIndex<maxPages;pageIndex++){
    const page=await fetchPage(after,pageSize);
    if(!Array.isArray(page)||page.length>pageSize)
      throw new Error('Invalid Discord Staff member page.');
    let highest=after;
    for(const member of page){
      const id=validateMember(member,seen);
      if(after!==null&&BigInt(id)<=BigInt(after))
        throw new Error('Discord Staff member pagination cursor did not advance.');
      if(highest===null||BigInt(id)>BigInt(highest))highest=id;
      result.push(member);
    }
    if(page.length<pageSize){
      if(!result.some(member=>!member.user.bot))
        throw new Error('Discord Staff member roster has no verified human members.');
      return result;
    }
    after=highest;
  }
  throw new Error('Discord Staff member pagination limit reached; refusing incomplete roster.');
}

function validateStaffGuildRoleReferences(members,roles){
  if(!Array.isArray(members)||!Array.isArray(roles)||!members.length||!roles.length)
    throw new Error('Kings Staff Discord role source is incomplete.');
  const memberIds=new Set(),roleIds=new Set();
  for(const role of roles){
    if(typeof role?.id!=='string'||!ID.test(role.id)||roleIds.has(role.id))
      throw new Error('Kings Staff role source contains invalid or duplicate role IDs.');
    roleIds.add(role.id);
  }
  for(const member of members){
    validateMember(member,memberIds);
    if(member.roles.some(id=>!roleIds.has(id)))
      throw new Error('Kings Staff member references an unknown guild role; retry complete snapshot.');
  }
}

function currentStaffRoleSnapshot(members,roles,at=new Date()){
  if(!Array.isArray(members)||!Array.isArray(roles)||
      !(at instanceof Date)||!Number.isFinite(at.getTime())||
      !roles.length||!members.length)throw new Error('Kings Staff Discord role source is incomplete.');
  validateStaffGuildRoleReferences(members,roles);
  const active=members.filter(member=>!member.user.bot);
  const selected=HIERARCHY.map(label=>{
    const matched=roles.filter(r=>normalizeRole(r.name)===normalizeRole(label))
      .map(r=>({
        id:String(r.id),label,
        assigned:active.filter(member=>member.roles.map(String).includes(String(r.id))).length,
        preferred:/^\s*[|｜]/.test(r.name)?1:0,
        position:Number.isFinite(Number(r.position))?Number(r.position):0
      }))
      .sort((a,b)=>b.assigned-a.assigned||
        b.preferred-a.preferred||b.position-a.position);
    if(!matched.length)throw new Error('Kings Staff hierarchy role is missing: '+label);
    if(matched.length>1&&matched[0].assigned===matched[1].assigned&&
       matched[0].preferred===matched[1].preferred){
      throw new Error('Kings Staff role is ambiguous: '+label);
    }
    return matched[0];
  });
  const selectedIds=new Set(selected.map(role=>role.id));
  const total=active.filter(member=>
    member.roles.some(roleId=>selectedIds.has(String(roleId)))
  ).length;
  const counts=selected.map(({label,assigned})=>Object.freeze({label,count:assigned}));
  const summed=counts.reduce((n,r)=>n+r.count,0);
  if(total>active.length||summed<total){
    throw new Error('Kings Staff Discord role coverage is inconsistent.');
  }
  return Object.freeze({
    source:'live-discord-staff-hierarchy-roles',
    authority:'live-discord-guild',
    status:'verified-role-snapshot',
    observedAt:at.toISOString(),
    uniqueStaffRoleHolders:total,
    roleCounts:Object.freeze(counts),
    rolesAreHrAppointmentProof:false,
    hrAppointmentEvidence:'unavailable-no-authorized-staff-appointment-source',
    // These counts must NOT be reconciled to the TMP VTC Staff classification.
    vtcStaffClassificationComparable:false
  });
}

module.exports={HIERARCHY,normalizeRole,currentStaffRoleSnapshot,fetchCompleteStaffGuildMembers,validateStaffGuildRoleReferences};
