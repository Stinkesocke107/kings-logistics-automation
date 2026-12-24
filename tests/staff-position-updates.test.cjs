'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {sandbox}=require('./sandbox.cjs');
const {HIERARCHY,STAFF_HIERARCHY_ROLE_IDS,EXTERNAL_STAFF_ROLE_IDS}=require('../kings-staff-role-source');
const id=n=>STAFF_HIERARCHY_ROLE_IDS[HIERARCHY[n-1]]||String(100000000000000000n+BigInt(n));
const roles=[
  ...['Leadership','Management','Director','Team Lead','Staff','Head Management Access','Advisor','Staff of the Month','HR Recruiter','Media Designer','Support Agent','Kings Driver','Development Access'].map((name,i)=>({id:id(i+1),name,position:30-i}))
];
const member=(roleNumbers)=>({user:{id:id(99),username:'Example'},roles:roleNumbers.map(id)});
const setup=(opts={})=>{
  const s=sandbox('staff-discord-updates.js',opts);
  s.context.roles=roles;s.context.member=member([5,9]);
  return s;
};
const snapshot=(s,r)=>{s.context.member=member(r);return s.run('memberStaffSnapshot(member,resolveHierarchyRoles(roles,[member]),new Map(roles.map(r=>[r.id,r])))');};
const detect=(s,old,current)=>{s.context.old=old;s.context.current=current;return s.run('detectChanges({members:[old]},[current],new Set())');};
test('shared complete hierarchy uses Leadership, excludes Access, Advisor and award roles',()=>{
  const s=setup();const row=snapshot(s,[1,5,6,7,8,9,12,13]);
  assert.equal(row.hierarchyLabel,'Leadership');
  assert.equal(row.primaryRole,'HR Recruiter (Leadership)');
  assert.deepEqual(Array.from(row.departments),['Human Resources']);
  assert.throws(()=>s.run('resolveHierarchyRoles(roles.filter(r=>r.name!=="Leadership"),[member])'),/missing: Leadership/);
});
test('staff position change at same rank shows old and new exact positions and departments',()=>{
  const s=setup();const old=snapshot(s,[5,9]);const current=snapshot(s,[5,10]);
  const result=detect(s,old,current);assert.equal(result.changes.length,1);
  assert.equal(result.changes[0].type,'staff_position_changed');
  s.context.event=result.changes[0];const msg=s.run('buildPublicEmbed(event).description');
  assert.match(msg,/HR Recruiter/);assert.match(msg,/Media Designer/);
  assert.match(msg,/Human Resources → Media/);
});
test('technical roles do not cause events; role rename and lower hierarchy require manual review',()=>{
  const s=setup();const old=snapshot(s,[5,9]);
  assert.equal(detect(s,old,snapshot(s,[5,9,6,7,8,12,13])).changes.length,0);
  const promoted=snapshot(s,[4,5,9]);assert.equal(detect(s,old,promoted).changes[0].type,'staff_promoted');
  const demoted=detect(s,promoted,old);assert.equal(demoted.changes.length,0);assert.equal(demoted.reviews.length,1);
  s.context.roles=roles.map(r=>r.name==='HR Recruiter'?{...r,name:'Media Designer'}:r);
  const renamed=detect(s,old,snapshot(s,[5,9]));assert.equal(renamed.changes.length,0);assert.equal(renamed.reviews.length,1);
  s.context.roles=roles.map(r=>r.name==='HR Recruiter'?{...r,name:'Unknown title'}:r);
  const unknown=detect(s,old,snapshot(s,[5,9]));assert.equal(unknown.changes.length,0);assert.equal(unknown.reviews.length,1);
});
test('event references are stable for retries but distinguish later occurrences',()=>{
  const s=setup();const e=detect(s,snapshot(s,[5,9]),snapshot(s,[5,10])).changes[0];s.context.event=e;
  const a=s.run('eventKey(event,"2026-12-19T20:00:00Z")');
  assert.equal(a,s.run('eventKey(event,"2026-12-19T20:00:00Z")'));
  assert.notEqual(a,s.run('eventKey(event,"2026-12-20T20:00:00Z")'));
});
test('exact Staff message reference does not match older unrelated post and allows an exact retry',async()=>{
  let messages=[];
  const s=setup({fetch:async()=>new Response(JSON.stringify(messages),{status:200})});
  const e=detect(s,snapshot(s,[5,9]),snapshot(s,[5,10])).changes[0];s.context.event={...e,reference:'ref-one',baselineAt:'2026-12-19T20:00:00Z'};
  const embed=s.run('buildPublicEmbed(event)');const bot=id(98);s.context.bot=bot;
  messages=[{id:id(100),author:{id:bot},embeds:[{...embed,footer:{text:'Kings Logistics • Staff Update • Ref earlier'}}]}];
  assert.equal(await s.run('findExistingPublicPost("channel",bot,event)'),null);
  messages.push({id:id(101),author:{id:bot},embeds:[embed]});
  assert.equal((await s.run('findExistingPublicPost("channel",bot,event)')).id,id(101));
});
test('legacy encrypted baseline migrates without sending posts and preserves prior delivery history',async()=>{
  const roster=[member([1,5,9])];
  const guild='1114967437788577792',channel='1494095653096128604',bot=id(98);
  const s=setup({env:{STAFF_PUBLIC_UPDATES_MODE:'live'},fetch:async(url,options)=>{
    assert.equal(options.method,'GET');
    if(url.endsWith('/guilds/'+guild+'/roles'))return new Response(JSON.stringify(roles));
    if(url.includes('/guilds/'+guild+'/members?'))return new Response(JSON.stringify(roster));
    if(url.endsWith('/channels/'+channel))return new Response(JSON.stringify({id:channel,guild_id:guild,name:'staff-updates'}));
    if(url.endsWith('/users/@me'))return new Response(JSON.stringify({id:bot}));
    throw new Error('Unexpected mocked route');
  }});
  const old={version:1,initializedAt:'2026-12-01T10:00:00Z',updatedAt:'2026-12-01T10:00:00Z',members:[{discordUserId:id(99),username:'Example',hierarchyLabel:'Management',hierarchyKey:'management',hierarchyLevel:4}],delivered:['legacy-key']};
  s.context.legacy=old;
  s.files.set('data/staff-discord-updates.json',JSON.stringify(s.run('encrypt(legacy)')));
  // Staff Management depends on its own encrypted domain; no real TMP network.
  s.run('loadStaffManagementState=()=>({staff:[]})');
  await s.run('main()');
  const state=s.run('loadState()');
  assert.equal(state.positionSchema,'discord-staff-positions-v2');
  assert.equal(state.delivered[0],'legacy-key');
  assert.equal(state.migrationReview[0].hierarchyLabel,'Management');
  assert.equal(state.members[0].hierarchyLabel,'Leadership');
  const summary=JSON.parse(s.files.get('data/staff-discord-updates-summary.json'));
  assert.equal(summary.positionBaselineMigrated,true);
  assert.equal(summary.promotions,0);
  assert.equal(summary.staffWithConcretePosition,1);
  assert.ok(s.calls.every(call=>call.options.method==='GET'));
});

test('unified Discord Staff history skips all TMP and loyalty lookups, preserves encrypted old evidence and verified periods',async()=>{
 const guild='1114967437788577792',channel='1494095653096128604',bot=id(98);
 const roster=[member([5,9]),{user:{id:bot,bot:true,username:'technical'},roles:[id(5)]}];
 const s=setup({env:{STAFF_PUBLIC_UPDATES_MODE:'live',KINGS_MEMBER_UPDATES_MODE:'unified'},fetch:async(url,options)=>{
   assert.equal(options.method,'GET');assert.match(url,/^https:\/\/discord\.com\//);
   if(url.endsWith('/guilds/'+guild+'/roles'))return new Response(JSON.stringify(roles));
   if(url.includes('/guilds/'+guild+'/members?'))return new Response(JSON.stringify(roster));
   if(url.endsWith('/channels/'+channel))return new Response(JSON.stringify({id:channel,guild_id:guild,name:'member-updates'}));
   if(url.endsWith('/users/@me'))return new Response(JSON.stringify({id:bot}));
   throw Error('Unexpected mocked route');
 }});
 const {recordStaffStatistics}=require('../kings-staff-statistics-source');
 const at=new Date(Date.now()-1000).toISOString();
 const prior={version:1,initializedAt:at,updatedAt:at,baselineAt:at,positionSchema:'discord-staff-positions-v2',
  hierarchySignature:HIERARCHY.map(label=>STAFF_HIERARCHY_ROLE_IDS[label]).sort().join(','),
  members:[{...snapshot(s,[5,9]),tmpId:123,truckersmpVerified:true,truckersmpRoles:['old-platform-role']}],
  delivered:['legacy-key'],reviewQueue:[{reason:'historical review'}],
  statistics:recordStaffStatistics(null,{at,previousStaff:1,currentStaff:1,counts:{joined:0,left:0,promotions:0,positionChanges:0,reviewRequired:0}})};
 s.context.prior=prior;s.files.set('data/staff-discord-updates.json',JSON.stringify(s.run('encrypt(prior)')));
 // Corrupt legacy-dependent files are irrelevant in this mode and must not be read.
 s.files.set('data/staff-management.json','{unreadable');s.files.set('data/driver-loyalty-roles.json','{unreadable');
 await s.run('main()');
 const state=s.run('loadState()');
 const summary=JSON.parse(s.files.get('data/staff-discord-updates-summary.json'));
 assert.equal(state.sourceAuthority,'discord-only');
 assert.equal(state.legacyTmpStaffCrossCheck.members[0].tmpId,123);
 assert.equal(state.members[0].tmpId,undefined);
 assert.equal(state.delivered[0],'legacy-key');
 assert.equal(state.reviewQueue[0].reason,'historical review');
 assert.equal(state.statistics.startedAt,at);
 assert.equal(summary.currentStaff,1);
 assert.equal(summary.joined+summary.left+summary.promotions+summary.positionChanges,0);
 assert.equal(summary.truckersmpCrossCheckMode,'not-applicable-discord-only');
 assert.equal(summary.truckersmpCurrentStaff,null);
 assert.equal(summary.sourceMismatches,null);
 assert.equal(s.files.get('data/staff-management.json'),'{unreadable');
 assert.ok(s.calls.every(call=>call.options.method==='GET'&&call.url.startsWith('https://discord.com/')));
});

test('CEO-confirmed external team classification cannot become a false appointment or position-change statistic',()=>{
 const s=setup(),old=snapshot(s,[5,9]),ext=EXTERNAL_STAFF_ROLE_IDS.media;
 const existing={...old,staffRoleDetails:[...old.staffRoleDetails,{id:ext,label:'Media Team',department:'Media',kind:'position'}],departments:['Human Resources','Media'],
   roleIds:[...old.roleIds,ext],roleNames:[...old.roleNames,'Media Team']};
 const current={...old,roleIds:[...old.roleIds,ext],roleNames:[...old.roleNames,'Media Team']};
 const corrected=detect(s,existing,current);
 assert.equal(corrected.changes.length,0);assert.equal(corrected.reviews.length,0);
 assert.equal(detect(s,old,current).changes.length,0);assert.equal(detect(s,old,current).reviews.length,0);
});
