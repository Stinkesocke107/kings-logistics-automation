'use strict';

// AUTHORITATIVE for CURRENT Discord Staff hierarchy-role assignments only.
// These observable roles do NOT prove a historically approved HR appointment,
// department contract, original appointment date or staff promotion decision.
// No network, local writes, member/role changes, or personal identifiers in
// returned aggregate. The caller supplies a complete, freshly fetched guild
// role + member snapshot.
const HIERARCHY=Object.freeze([
  'Leadership','Management','Director','Team Lead','Staff'
]);
// Existing verified live hierarchy identities. Selection is observational,
// not an authorization grant. A replacement or semantic rename needs review.
const STAFF_HIERARCHY_ROLE_IDS=Object.freeze({
  'Leadership':'1389816047242182760',
  'Management':'1243255104388206622',
  'Director':'1527766670469238876',
  'Team Lead':'1378657307986235423',
  'Staff':'1527770553409077359'
});
// CEO-confirmed 24 December: one shared external label and two team roles.
// These are supplemental role identities, never internal hierarchy/positions.
const EXTERNAL_STAFF_ROLE_IDS=Object.freeze({
  general:'1579891061206024243',
  media:'1433646272975339551',
  event:'1568763422580023407'
});
const externalIds=new Set(Object.values(EXTERNAL_STAFF_ROLE_IDS));
const externalStaffRoleId=id=>externalIds.has(String(id));
function internalStaffRoleDetails(details){return (details||[]).filter(r=>!externalStaffRoleId(r?.id));}
const ID=/^\d{17,20}$/;

function normalizeRole(value){
  return String(value||'').normalize('NFKD').toLowerCase()
    .replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' ');
}

function resolveStaffHierarchyRoles(members,roles){
  if(!Array.isArray(members)||!Array.isArray(roles)||
      !roles.length||!members.length)throw new Error('Kings Staff Discord role source is incomplete.');
  const memberIds=new Set();
  const active=[];
  for(const member of members){
    const id=String(member?.user?.id||'');
    if(!ID.test(id)||memberIds.has(id)||!Array.isArray(member?.roles)){
      throw new Error('Kings Staff member roster contains missing or duplicate verified identities.');
    }
    memberIds.add(id);
    if(!member.user.bot)active.push(member);
  }
  const roleIds=new Set();
  for(const role of roles){
    if(!ID.test(String(role?.id||''))||roleIds.has(String(role.id))){
      throw new Error('Kings Staff role source contains invalid or duplicate role IDs.');
    }
    roleIds.add(String(role.id));
  }
  const identityAdvisories=[];
  const selected=HIERARCHY.map(label=>{
    const id=STAFF_HIERARCHY_ROLE_IDS[label];
    const role=roles.find(r=>String(r.id)===id);
    if(!role)throw new Error('Kings Staff hierarchy role is missing: '+label);
    if(normalizeRole(role.name)!==normalizeRole(label))
      throw new Error('Kings Staff hierarchy role label changed: '+label);
    const duplicates=new Set(roles.filter(r=>String(r.id)!==id&&normalizeRole(r.name)===normalizeRole(label)).map(r=>String(r.id)));
    if(duplicates.size)identityAdvisories.push(Object.freeze({
      label,additionalSameNameRoles:duplicates.size,
      additionalRoleHolders:active.filter(m=>m.roles.some(r=>duplicates.has(String(r)))).length
    }));
    return {id,label,assigned:active.filter(m=>m.roles.some(r=>String(r)===id)).length};
  });
  return {selected,active,identityAdvisories:Object.freeze(identityAdvisories)};
}

function currentStaffRoleSnapshot(members,roles,at=new Date()){
  if(!(at instanceof Date)||!Number.isFinite(at.getTime()))throw new Error("Kings Staff Discord role source is incomplete.");
  const {selected,active,identityAdvisories}=resolveStaffHierarchyRoles(members,roles);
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
    hierarchyIdentityAdvisories:identityAdvisories,
    rolesAreHrAppointmentProof:false,
    hrAppointmentEvidence:'unavailable-no-authorized-staff-appointment-source',
    // These counts must NOT be reconciled to the TMP VTC Staff classification.
    vtcStaffClassificationComparable:false
  });
}


// Organizational overview is a separate aggregate contract; the historical
// hierarchy-only snapshot above is the shared source. Never expose person/role
// identifiers, unverified titles or supposed appointment dates in the output.
// Only explicit department names and narrowly defined professional titles are
// interpreted. Generic access, awards, loyalty, streamer and driver roles
// never become Staff positions. Unknown role labels are not guessed.
const DEPARTMENTS=[
  ['Human Resources',['human resources','hr','support community','community support','support']],
  ['Events',['events','event','event coordination']],
  ['Media',['media','creative design','creative']],
  ['Add-On',['add on','addon','add ons','addons']],
  ['Development',['development','dev']],
  ['Driver Operations',['driver operations','driver ops']]
];
const SPECIALTIES={
  'Human Resources':['recruiter','support agent','moderator'],
  'Events':['event coordinator','event planner','convoy coordinator','event team'],
  'Media':['designer','graphic designer','photographer','media team','media editor'],
  'Add-On':['add on developer','addon developer','add on team'],
  'Development':['developer','software developer','development team'],
  'Driver Operations':['driver operations specialist','driver operations team']
};
const RANK_TITLES=['manager','director','team lead','leadership','head','head of','lead'];
function cleanRoleDisplay(value=''){
  return String(value).replace(/^\s*[|｜│┃]\s*/,'').replace(/\s*[|｜│┃]\s*$/,'').trim();
}
function classifyStaffRole(role){
  if(externalStaffRoleId(role?.id))return null;
  const label=cleanRoleDisplay(role?.name);
  const name=normalizeRole(label);
  if(!name||/[━─═]{2,}/.test(label)||/\b(access|award|loyalty|notification|streamer|trial|supporter)\b|of the month|with kings$/.test(name))return null;
  for(const [department,aliases] of DEPARTMENTS){
    if(aliases.includes(name))return {id:String(role.id),label,department,kind:'department'};
    const specialized=SPECIALTIES[department]||[];
    if(specialized.includes(name)||aliases.some(alias=>
      RANK_TITLES.some(title=>name===alias+' '+title||name===title+' '+alias)||
      specialized.some(title=>name===alias+' '+title||name===title+' '+alias)
    ))return {id:String(role.id),label,department,kind:'position'};
  }
  return null;
}
function staffRoleDetails(allRoles){
  return allRoles.map(classifyStaffRole).filter(Boolean).sort((a,b)=>a.id.localeCompare(b.id));
}
function departmentsOf(details){
  return [...new Set(internalStaffRoleDetails(details).map(role=>role.department))].sort();
}
function positionsOf(details){
  return internalStaffRoleDetails(details).filter(role=>role.kind==='position').map(role=>role.label);
}

// Exact CEO-supplied role identity; same-name unrelated roles cannot become
// authorized external team roles. A missing confirmed role fails closed.
function externalStaffRoleSnapshot(active,roles,hierarchyIds){
  const idSet=new Set(roles.map(r=>String(r.id)));
  const ids=EXTERNAL_STAFF_ROLE_IDS;
  if(Object.values(ids).some(id=>!idSet.has(id)))
    return {label:'External Staff',status:'missing',count:null,hierarchyOverlap:null};
  const held=(m,id)=>m.roles.map(String).includes(id);
  const general=active.filter(m=>held(m,ids.general));
  const media=active.filter(m=>held(m,ids.media));
  const event=active.filter(m=>held(m,ids.event));
  const team=active.filter(m=>held(m,ids.media)||held(m,ids.event));
  const teamWithoutGeneral=team.filter(m=>!held(m,ids.general)).length;
  const generalWithoutTeam=general.filter(m=>!held(m,ids.media)&&!held(m,ids.event)).length;
  const any=active.filter(m=>Object.values(ids).some(id=>held(m,id)));
  return {label:'External Staff',status:'verified',count:general.length,
    hierarchyOverlap:general.filter(m=>m.roles.some(id=>hierarchyIds.has(String(id)))).length,
    media:media.length,event:event.length,uniqueTeamMembers:team.length,uniqueExternalMembers:any.length,
    teamWithoutGeneral,generalWithoutTeam};
}
function currentStaffOrganizationSnapshot(members,roles){
  const {selected,active,identityAdvisories}=resolveStaffHierarchyRoles(members,roles);
  const selectedIds=new Set(selected.map(r=>r.id));
  const byId=new Map(roles.map(r=>[String(r.id),r]));
  if(members.some(m=>m.roles.some(id=>!byId.has(String(id)))))
    throw Error('Kings Staff organization source references an unknown role.');
  const staff=active.filter(m=>m.roles.some(id=>selectedIds.has(String(id))));
  const departments=new Map(DEPARTMENTS.map(([label])=>[label,0]));
  let staffWithKnownDepartment=0,staffWithConcretePosition=0,staffNeedingPositionDepartmentReview=0;
  for(const member of staff){
    const details=staffRoleDetails(member.roles.map(id=>byId.get(String(id))));
    const labels=departmentsOf(details);
    if(labels.length)staffWithKnownDepartment++;
    const hasPosition=positionsOf(details).length>0;
    if(hasPosition)staffWithConcretePosition++;
    if(!labels.length||!hasPosition)staffNeedingPositionDepartmentReview++;
    for(const label of labels)departments.set(label,departments.get(label)+1);
  }
  const supplemental=['Trial Staff','External Staff','Advisor'].map(label=>{
    if(label==='External Staff')return externalStaffRoleSnapshot(active,roles,selectedIds);
    const candidates=roles.filter(r=>normalizeRole(r.name)===normalizeRole(label));
    if(candidates.length!==1)return {label,status:candidates.length?'ambiguous':'missing',count:null,hierarchyOverlap:null};
    const holders=active.filter(member=>member.roles.map(String).includes(String(candidates[0].id)));
    return {label,status:'verified',count:holders.length,
      hierarchyOverlap:holders.filter(member=>member.roles.some(id=>selectedIds.has(String(id)))).length};
  });
  return {source:'live-discord-observed-staff-organization',hierarchyStaff:staff.length,
    staffWithKnownDepartment,staffWithoutKnownDepartment:staff.length-staffWithKnownDepartment,
    staffWithConcretePosition,staffWithoutConcretePosition:staff.length-staffWithConcretePosition,
    staffNeedingPositionDepartmentReview,
    hierarchyIdentityAdvisories:identityAdvisories,
    departmentCounts:[...departments].map(([label,count])=>({label,count})),supplemental};
}

module.exports={HIERARCHY,STAFF_HIERARCHY_ROLE_IDS,EXTERNAL_STAFF_ROLE_IDS,externalStaffRoleId,internalStaffRoleDetails,externalStaffRoleSnapshot,normalizeRole,resolveStaffHierarchyRoles,currentStaffRoleSnapshot,classifyStaffRole,cleanRoleDisplay,staffRoleDetails,departmentsOf,positionsOf,currentStaffOrganizationSnapshot};
