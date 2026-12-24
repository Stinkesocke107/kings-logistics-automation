'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {currentStaffRoleSnapshot,currentStaffOrganizationSnapshot,HIERARCHY,STAFF_HIERARCHY_ROLE_IDS,EXTERNAL_STAFF_ROLE_IDS,classifyStaffRole}=require('../kings-staff-role-source');
const {sourceFor,SOURCES}=require('../kings-data-sources');

const A='123456789012345678',B='123456789012345679',C='123456789012345680';
const BOT='123456789012345681';
const roleIds=HIERARCHY.map(label=>STAFF_HIERARCHY_ROLE_IDS[label]);
const at=new Date('2026-11-21T18:30:00.000Z');
const roleList=()=>HIERARCHY.map((name,i)=>({id:roleIds[i],name,position:55-i}));
const guildMembers=[
  {user:{id:A,bot:false},roles:[roleIds[0],roleIds[3]]},
  {user:{id:B,bot:false},roles:[roleIds[2],roleIds[4]]},
  {user:{id:C,bot:false},roles:[roleIds[4]]},
  {user:{id:BOT,bot:true},roles:[roleIds[4]]}
];

test('verified current Discord Staff roles count unique humans and each hierarchy level separately',()=>{
  const snap=currentStaffRoleSnapshot(guildMembers,roleList(),at);
  assert.equal(snap.status,'verified-role-snapshot');
  assert.equal(snap.source,'live-discord-staff-hierarchy-roles');
  assert.equal(snap.uniqueStaffRoleHolders,3);
  assert.deepEqual(snap.roleCounts.map(x=>x.count),[1,0,1,1,2]);
  assert.equal(snap.rolesAreHrAppointmentProof,false);
  assert.equal(snap.vtcStaffClassificationComparable,false);
  assert.equal(snap.hrAppointmentEvidence,'unavailable-no-authorized-staff-appointment-source');
  assert.equal(snap.observedAt,at.toISOString());
  const publicSafe=JSON.stringify(snap);
  for(const forbidden of [A,B,C,BOT,...roleIds,'tmpId','joinedAt','department']){
    assert.equal(publicSafe.includes(forbidden),false);
  }
  assert.ok(Object.isFrozen(snap));
  assert.ok(Object.isFrozen(snap.roleCounts));
});

test('decorated Discord role names match hierarchy without using nicknames',()=>{
  const roles=roleList();
  roles[0].name='│ Leadership';
  roles[3].name='┃ Team Lead';
  const snap=currentStaffRoleSnapshot(guildMembers,roles,at);
  assert.equal(snap.roleCounts[0].count,1);
  assert.equal(snap.roleCounts[3].count,1);
});

test('new Leadership replaces Head Management; Advisor and CEO are not Staff tiers',()=>{
  assert.deepEqual(HIERARCHY,['Leadership','Management','Director','Team Lead','Staff']);
  const roles=[
    ...roleList(),
    {id:'223456789012345683',name:'Advisor',position:70},
    {id:'223456789012345684',name:'Founder & CEO',position:80},
    {id:'223456789012345685',name:'Head Management',position:60}
  ];
  const members=[
    ...guildMembers,
    {user:{id:'123456789012345682',bot:false},roles:[roles[5].id]},
    {user:{id:'123456789012345683',bot:false},roles:[roles[6].id]},
    {user:{id:'123456789012345684',bot:false},roles:[roles[7].id]}
  ];
  const snap=currentStaffRoleSnapshot(members,roles,at);
  assert.equal(snap.uniqueStaffRoleHolders,3);
  assert.deepEqual(snap.roleCounts.map(x=>x.label),HIERARCHY);
  assert.equal(snap.roleCounts[0].count,1);
  assert.throws(()=>currentStaffRoleSnapshot(members,roles.filter(r=>r.name!=='Leadership'),at),/missing: Leadership/);
});

test('incomplete, duplicated or replaced confirmed guild role snapshots fail closed',()=>{
  assert.throws(()=>currentStaffRoleSnapshot(guildMembers,roleList().slice(0,4),at),/missing/);
  assert.throws(()=>currentStaffRoleSnapshot([],roleList(),at),/incomplete/);
  assert.throws(()=>currentStaffRoleSnapshot([...guildMembers,guildMembers[0]],roleList(),at),/duplicate verified identities/);
  assert.throws(()=>currentStaffRoleSnapshot([{user:{id:'invalid'},roles:[]}],roleList(),at),/missing or duplicate/);
  assert.throws(()=>currentStaffRoleSnapshot(guildMembers,[...roleList(),roleList()[0]],at),/duplicate role IDs/);
  const replacement={id:'223456789012345683',name:'Staff',position:100};
  assert.throws(()=>currentStaffRoleSnapshot(guildMembers,[...roleList().slice(0,4),replacement],at),/missing: Staff/);
  const renamed=roleList();renamed[4].name='Retired Staff';
  assert.throws(()=>currentStaffRoleSnapshot(guildMembers,[...renamed,replacement],at),/label changed: Staff/);
  assert.throws(()=>currentStaffRoleSnapshot(guildMembers,roleList(),new Date('invalid')),/incomplete/);
});

test('current Discord Staff, TMP VTC Staff and human-approved appointment remain separate authorities',()=>{
  assert.equal(sourceFor('current_staff_assignment').key,'staff');
  assert.equal(sourceFor('current_staff_role_membership').key,'staff');
  assert.equal(sourceFor('tmp_vtc_staff_classification').key,'staffVtc');
  assert.equal(sourceFor('staff_appointment_date').key,'staffAppointments');
  assert.equal(sourceFor('approved_staff_department').key,'staffAppointments');
  assert.equal(SOURCES.staff.status,'active-roles-only');
  assert.equal(SOURCES.staffAppointments.status,'planned-not-configured');
  assert.equal(SOURCES.staffVtc.status,'historical-archive-only');
});

test('actual live Staff Discord publisher imports the shared source but cannot change personnel permissions',()=>{
  const root=path.resolve(__dirname,'..');
  const publisher=fs.readFileSync(path.join(root,'staff-leadership-live-overview.js'),'utf8');
  const workflow=fs.readFileSync(path.join(root,'.github/workflows/staff-leadership-live-overview.yml'),'utf8');
  const source=fs.readFileSync(path.join(root,'kings-staff-role-source.js'),'utf8');
  assert.match(publisher,/currentStaffRoleSnapshot\(members,roles\)/);
  assert.match(publisher,/Staff appointment \/ HR authorization/);
  assert.match(publisher,/Not verified/);
  assert.match(workflow,/node --check kings-staff-role-source\.js/);
  assert.doesNotMatch(source, /fetch\s*\(|writeFileSync\s*\(|appendFileSync\s*\(|console\.(?:log|warn|error)\s*\(/);
  assert.doesNotMatch(source, /(?:POST|PATCH|DELETE)\s*.*(?:guilds|roles|members)/);
});

test('organization snapshot counts six departments and positions without inferring appointment or doubling people',()=>{
 const extra=[
  {id:'223456789012345690',name:'HR Recruiter',position:1},
  {id:'223456789012345691',name:'Support Agent',position:1},
  {id:'223456789012345692',name:'Media Designer',position:1},
  {id:'223456789012345693',name:'Development Access',position:1},
  {id:'223456789012345694',name:'Trial Staff',position:1},
  {id:EXTERNAL_STAFF_ROLE_IDS.general,name:'External Staff',position:1},
  {id:'223456789012345696',name:'Advisor',position:1},
  {id:'223456789012345697',name:'Kings Trial',position:1},
  {id:EXTERNAL_STAFF_ROLE_IDS.media,name:'External Staff'},
  {id:EXTERNAL_STAFF_ROLE_IDS.event,name:'External Staff'}
 ];
 const roster=[
  {user:{id:A},roles:[roleIds[0],roleIds[4],extra[0].id,extra[1].id,extra[2].id,extra[6].id]},
  {user:{id:B},roles:[roleIds[4],extra[3].id,extra[5].id,EXTERNAL_STAFF_ROLE_IDS.media]},
  {user:{id:C},roles:[extra[4].id,extra[7].id]},
  {user:{id:BOT,bot:true},roles:[roleIds[4],extra[2].id,extra[4].id]}
 ];
 const o=currentStaffOrganizationSnapshot(roster,[...roleList(),...extra]);
 assert.equal(o.hierarchyStaff,2);
 assert.equal(o.staffWithConcretePosition,1);
 assert.equal(o.staffWithKnownDepartment,1);
 assert.equal(o.staffWithoutKnownDepartment,1);
 assert.equal(o.staffNeedingPositionDepartmentReview,1);
 assert.deepEqual(o.departmentCounts.map(r=>[r.label,r.count]),[['Human Resources',1],['Events',0],['Media',1],['Add-On',0],['Development',0],['Driver Operations',0]]);
 assert.deepEqual(o.supplemental.map(r=>[r.label,r.status,r.count,r.hierarchyOverlap]),[['Trial Staff','verified',1,0],['External Staff','verified',1,1],['Advisor','verified',1,1]]);
 assert.equal(o.supplemental[1].media,1);assert.equal(o.supplemental[1].event,0);assert.equal(o.supplemental[1].teamWithoutGeneral,0);
 for(const privateValue of [A,B,C,BOT,...extra.map(r=>r.id),'HR Recruiter','Support Agent','Media Designer'])
   assert.equal(JSON.stringify(o).includes(privateValue),false);
});
test('missing or ambiguous supplementary roles are unknown, not zero; unknown assigned metadata fails closed',()=>{
 const missing=currentStaffOrganizationSnapshot(guildMembers,roleList());
 assert.ok(missing.supplemental.every(row=>row.status==='missing'&&row.count===null));
 const duplicate=[{name:'Trial Staff',id:'223456789012345690'},{name:'| Trial Staff',id:'223456789012345691'}];
 const ambiguous=currentStaffOrganizationSnapshot(guildMembers,[...roleList(),...duplicate]);
 assert.equal(ambiguous.supplemental[0].status,'ambiguous');
 assert.equal(ambiguous.supplemental[0].count,null);
 assert.throws(()=>currentStaffOrganizationSnapshot([...guildMembers,{user:{id:'123456789012345699'},roles:['223456789012345699']}],roleList()),/unknown role/);
});

test('confirmed hierarchy ID wins even against a more populated and higher same-name role; counts only, no IDs leak',()=>{
  const duplicate={id:'223456789012345699',name:'| Leadership',position:100};
  const extra=[{user:{id:'123456789012345692'},roles:[duplicate.id]},{user:{id:'123456789012345693'},roles:[duplicate.id]}];
  const roster=[...guildMembers,...extra];
  const roles=[...roleList(),duplicate];
  const snapshot=currentStaffRoleSnapshot(roster,roles,at);
  const organization=currentStaffOrganizationSnapshot(roster,roles);
  assert.equal(snapshot.uniqueStaffRoleHolders,3);
  assert.equal(snapshot.roleCounts[0].count,1);
  assert.deepEqual(snapshot.hierarchyIdentityAdvisories,[{label:'Leadership',additionalSameNameRoles:1,additionalRoleHolders:2}]);
  assert.deepEqual(organization.hierarchyIdentityAdvisories,snapshot.hierarchyIdentityAdvisories);
  assert.equal(JSON.stringify(snapshot).includes(duplicate.id),false);
  assert.equal(organization.hierarchyStaff,3);
});

test('CEO-confirmed external roles never classify as internal positions; same-name unrelated role cannot override identity',()=>{
 const ids=EXTERNAL_STAFF_ROLE_IDS;
 const ext=[{id:ids.general,name:'External Staff'},{id:ids.media,name:'Media Team'},{id:ids.event,name:'Event Team'}, {id:'223456789012345698',name:'External Staff'}];
 assert.equal(classifyStaffRole(ext[1]),null);assert.equal(classifyStaffRole(ext[2]),null);
 const roster=[{user:{id:A},roles:[ids.general,ids.media,ids.event]},
   {user:{id:B},roles:[roleIds[4],ids.media]}, {user:{id:C},roles:[ext[3].id]}];
 const o=currentStaffOrganizationSnapshot(roster,[...roleList(),...ext]);
 assert.equal(o.hierarchyStaff,1);assert.equal(o.staffWithConcretePosition,0);
 const external=o.supplemental.find(x=>x.label==='External Staff');
 assert.deepEqual(external,{label:'External Staff',status:'verified',count:1,hierarchyOverlap:0,media:2,event:1,uniqueTeamMembers:2,uniqueExternalMembers:2,teamWithoutGeneral:1,generalWithoutTeam:0});
 assert.equal(currentStaffOrganizationSnapshot([{user:{id:C},roles:[]}],[...roleList(),ext[3]]).supplemental[1].status,'missing');
});
