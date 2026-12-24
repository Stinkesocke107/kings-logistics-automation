'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {reviewStaffAccess:review,renderStaffAccessReview:render}=require('../kings-staff-access-review');
const {sandbox}=require('./sandbox.cjs');
const {HIERARCHY,STAFF_HIERARCHY_ROLE_IDS,EXTERNAL_STAFF_ROLE_IDS}=require('../kings-staff-role-source');
const id=n=>STAFF_HIERARCHY_ROLE_IDS[HIERARCHY[n-10]]||String(100000000000000000n+BigInt(n));
const G=id(1),OWNER=id(2),BOT=id(3),HR='1383508442857340969',EVENT='1551675735633297418';
const VIEW=1024,ADMIN=8;
const role=(n,name,permissions=0)=>({id:id(n),name,position:30-n,permissions:String(permissions)});
const member=(n,roles,bot)=>({user:{id:id(n),...(bot?{bot:true}:{})},roles:roles.map(id)});
const overwrite=(n,allow=0,deny=0,type=0)=>({id:id(n),type,allow:String(allow),deny:String(deny)});
function fixture(){
 const roles=[role(1,'@everyone'),role(10,'Leadership'),role(11,'Management'),role(12,'Director'),
  role(13,'Team Lead'),role(14,'Staff'),role(15,'HR Manager'),role(16,'Head of Events'),
  role(17,'Advisor'),role(18,'External Staff'),role(19,'Trial Staff'),
  role(20,'Media Designer'),{...role(21,'Kings Systems'),managed:true,tags:{bot_id:BOT}}];
 const members=[member(2,[]),member(3,[21],true),member(30,[11,15]),member(31,[10,16]),member(32,[12]),member(33,[14])];
 const channels=[
  {id:HR,guild_id:G,type:0,name:'📋︱hr-leadership',permission_overwrites:[overwrite(1,0,VIEW),overwrite(15,VIEW),overwrite(21,VIEW)]},
  {id:EVENT,guild_id:G,type:0,name:'📋︱event-leadership',permission_overwrites:[overwrite(1,0,VIEW),overwrite(16,VIEW),overwrite(21,VIEW)]}
 ];
 return {guild:{id:G,owner_id:OWNER},guildId:G,botId:BOT,members,roles,channels};
}
test('only CEO and exact department Manager/Head roles are eligible; ordinary Directors and Team Leads do not qualify',()=>{
 const f=fixture(),r=review(f),hr=r.departments[0],ev=r.departments[1];
 assert.equal(r.status,'observed');assert.equal(hr.status,'matches-observed-policy');assert.equal(ev.status,'matches-observed-policy');
 assert.equal(hr.unexpectedHumanViewers,0);assert.equal(hr.eligibleWithoutAccess,0);
 assert.equal(r.departments[2].status,'channel-not-identified');assert.equal(r.approvedAppointmentSource,'not-configured');
 f.channels[0].permission_overwrites.push(overwrite(12,VIEW));
 const changed=review(f).departments[0];
 assert.equal(changed.status,'review');assert.equal(changed.unexpectedHumanViewers,1);assert.equal(changed.explicitOtherGrants,1);
});
test('effective permissions identify Administrator bypass, member role overwrite and denied eligible department head',()=>{
 const f=fixture();
 f.roles.find(r=>r.id===id(12)).permissions=String(ADMIN);
 f.channels[0].permission_overwrites.push(overwrite(30,0,VIEW,1));
 const r=review(f).departments[0];
 assert.equal(r.unexpectedHumanViewers,1);assert.equal(r.adminBypassHuman,1);assert.equal(r.eligibleWithoutAccess,1);
 assert.equal(r.status,'review');
});
test('ambiguous Staff roles remain unknown; concrete positions outside hierarchy and Advisor/External/Trial rank conflicts are only review indicators',()=>{
 const f=fixture();f.members.push(member(34,[20]),member(35,[14,17]),member(36,[12,18]),member(37,[13,19]));
 f.roles.push(role(22,'External Staff'));
 const r=review(f);
 assert.equal(r.alignment.recognizedPositionOutsideHierarchy,1);
 assert.equal(r.alignment.advisorOutsideLeadership.count,1);
 assert.equal(r.alignment.externalAboveStaff.count,null);
 assert.equal(r.alignment.externalAboveStaff.status,'missing');
 assert.equal(r.alignment.trialAboveStaff.count,1);
 assert.equal(r.automaticRoleChanges,false);
 assert.doesNotMatch(JSON.stringify(r),new RegExp(id(34)+'|'+id(35)+'|'+BOT+'|'+HR));
});
test('missing owner, unknown role, malformed overwrites and duplicate eligible title fail closed without false zero',()=>{
 for(const bad of [{...fixture(),guild:null},{...fixture(),members:[...fixture().members,member(39,[99])]}]){
  const r=review(bad);assert.equal(r.status,'unavailable');assert.equal(r.alignment,null);
 }
 const f=fixture();f.channels[0].permission_overwrites.push(overwrite(15,VIEW));assert.equal(review(f).departments[0].status,'unavailable');
 const g=fixture();g.roles.push(role(22,'HR Manager'));assert.equal(review(g).departments[0].status,'ambiguous-role');
});
test('only explicit service identities are allowed: other bots and unassigned grants are separately visible',()=>{
 const f=fixture();f.members.push(member(38,[22],true));f.roles.push({...role(22,'Other Bot'),managed:true,tags:{bot_id:id(38)}});
 f.channels[0].permission_overwrites.push(overwrite(22,VIEW));
 const r=review(f).departments[0];assert.equal(r.unexpectedBotViewers,1);assert.equal(r.explicitOtherGrants,1);
 assert.equal(r.status,'review');
});
test('production Staff overview emits aggregate access review within field budget and keeps appointment status unverified',()=>{
 const f=fixture(),r=review(f),s=sandbox('staff-leadership-live-overview.js');
 s.context.f=f;s.context.access=r;
 const embed=s.run('makeEmbed(f.members,f.roles,undefined,undefined,access)');
 const field=embed.fields.find(f=>f.name==='Role and department access review');
 assert.ok(field.value.length<=1024);assert.match(field.value,/Human Resources.*Observed match/);
 assert.match(field.value,/No appointment source or automatic grants/);
 assert.match(embed.fields.find(x=>x.name==='Staff appointment / HR authorization').value,/Not verified/);
 assert.match(render(review({...f,guild:null})),/Unavailable/);
});

test('scoped Event Leadership access reuses same policy with no dependency on unrelated Staff hierarchy',()=>{
 const {reviewEventLeadershipAccess}=require('../kings-staff-access-review');
 const f=fixture();
 assert.deepEqual(reviewEventLeadershipAccess(f),review(f).departments[1]);
 f.channels=f.channels.filter(c=>c.id===EVENT);
 f.members.push(member(38,[22],true));f.roles.push({...role(22,'Other Bot'),managed:true,tags:{bot_id:id(38)}});
 f.channels[0].permission_overwrites.push(overwrite(22,VIEW));
 f.roles.find(r=>r.id===id(12)).permissions=String(ADMIN);
 const observed=reviewEventLeadershipAccess(f);
 assert.equal(observed.status,'review');assert.equal(observed.unexpectedBotViewers,1);assert.equal(observed.adminBypassHuman,1);
 assert.equal(reviewEventLeadershipAccess({...f,guild:null}).status,'unavailable');
 assert.doesNotMatch(JSON.stringify(observed),new RegExp(id(38)+'|'+id(32)));
});

test('Event policy allows only the exact CEO-confirmed Galaxy bot identity, never human or same-name bot',()=>{
 const {reviewEventLeadershipAccess}=require('../kings-staff-access-review');
 const f=fixture(),GALAXY='697498867754729482',gRole=id(23);
 f.roles.push({...role(23,'Galaxy'),managed:true,tags:{bot_id:GALAXY},permissions:String(ADMIN)});
 f.members.push({user:{id:GALAXY,bot:true},roles:[gRole]});
 let evidence=reviewEventLeadershipAccess(f);
 assert.equal(evidence.unexpectedBotViewers,0);
 assert.equal(evidence.status,'matches-observed-policy');
 // Galaxy's legitimate managed role may have an explicit grant.
 f.channels[1].permission_overwrites.push(overwrite(23,VIEW));
 assert.equal(reviewEventLeadershipAccess(f).status,'matches-observed-policy');
 f.members.push(member(39,[23],true));
 evidence=reviewEventLeadershipAccess(f);
 assert.equal(evidence.unexpectedBotViewers,1);
 assert.equal(evidence.status,'review');
 f.members.pop();
 f.members.at(-1).user.bot=false;
 assert.equal(reviewEventLeadershipAccess(f).status,'review');
});

test('specific Event work roles are eligible only in the Event team channel, not other department leadership',()=>{
 const f=fixture();f.roles.push(role(24,'Event Director'),role(25,'Event Team Lead'),role(26,'Event Planner'),role(27,'Event Coordinator'));
 for(const n of [24,25,26,27]){f.members.push(member(n+20,[n]));f.channels[1].permission_overwrites.push(overwrite(n,VIEW));}
 assert.equal(review(f).departments[1].status,'matches-observed-policy');
 f.channels[0].permission_overwrites.push(overwrite(26,VIEW));assert.equal(review(f).departments[0].status,'review');
});

test('Event repair diagnosis locates role overwrite gaps versus per-member deny without recording identities',()=>{
 const {reviewEventLeadershipAccess,renderEventViewRepair}=require('../kings-staff-access-review');
 const f=fixture(),event=f.channels.find(c=>c.id===EVENT);
 f.roles.push(role(24,'Event Director'),role(25,'Event Team Lead'),role(26,'Event Planner'),role(27,'Event Coordinator'));
 f.members.push(member(41,[24]),member(42,[25]),member(43,[26]),member(44,[27]));
 event.permission_overwrites.push(overwrite(24,0,VIEW),overwrite(26,VIEW),
   overwrite(27,VIEW),overwrite(44,0,VIEW,1));
 const scoped=reviewEventLeadershipAccess(f,{diagnoseEventTeam:true});
 assert.equal(scoped.eligibleWithoutAccess,3);
 assert.deepEqual(scoped.eventViewRepair,{memberDenials:1,missingRoleView:2,unclassified:0,roles:[
   {label:'EVENT_DIRECTOR',status:'DENY'},{label:'EVENT_TEAM_LEAD',status:'UNSET'}]});
 assert.equal(renderEventViewRepair(scoped),'eligibleMemberViewDenials=1 eligibleMissingRoleView=2 unclassified=0 affectedRoleView=EVENT_DIRECTOR:DENY,EVENT_TEAM_LEAD:UNSET');
 assert.doesNotMatch(JSON.stringify(scoped.eventViewRepair),/100000000000000|Event Director|Event Coordinator/);
 assert.equal(review(f).departments[1].eventViewRepair,undefined);
 assert.equal(reviewEventLeadershipAccess(f).eventViewRepair,undefined);
 // A role allow wins all role-level denies; only the individual's own deny overrides it.
 f.members.find(m=>m.user.id===id(41)).roles.push(id(26));
 const union=reviewEventLeadershipAccess(f,{diagnoseEventTeam:true});
 assert.equal(union.eligibleWithoutAccess,2);
 assert.equal(union.eventViewRepair.memberDenials,1);
 assert.deepEqual(union.eventViewRepair.roles,[{label:'EVENT_TEAM_LEAD',status:'UNSET'}]);
 // Malformed source must not publish guessed identities or repair instructions.
 event.permission_overwrites.push(overwrite(24,VIEW));
 assert.equal(renderEventViewRepair(reviewEventLeadershipAccess(f,{diagnoseEventTeam:true})),'eventViewRepair=unavailable');
 assert.doesNotMatch(renderEventViewRepair({eventViewRepair:{memberDenials:1,missingRoleView:0,unclassified:0,roles:[{label:'PRIVATE_MEMBER',status:'DENY'}]}}),/PRIVATE_MEMBER/);
});

test('compacted live overview includes existing verified statistics, Trial and manual award data without personal information',()=>{
 const f=fixture(),s=sandbox('staff-leadership-live-overview.js');
 const {recordStaffStatistics,projectStaffStatistics}=require('../kings-staff-statistics-source');
 const {currentStaffOrganizationSnapshot}=require('../kings-staff-role-source');
 const at=new Date(Date.now()-1000).toISOString();
 const org=currentStaffOrganizationSnapshot(f.members,f.roles);
 const journal=recordStaffStatistics(null,{at,previousStaff:org.hierarchyStaff,currentStaff:org.hierarchyStaff,
   counts:{joined:0,left:0,promotions:0,positionChanges:0,reviewRequired:0}});
 const source={version:1,mode:'live',authority:'discord',positionSchema:'discord-staff-positions-v2',
   currentStaff:org.hierarchyStaff,staffWithConcretePosition:org.staffWithConcretePosition,staffWithKnownDepartment:org.staffWithKnownDepartment,
   truckersmpCrossCheckMode:'not-applicable-discord-only',truckersmpCurrentStaff:null,crossConfirmedStaff:null,sourceMismatches:null,crossCheckSources:null,
   updatedAt:at,discordStatistics:projectStaffStatistics(journal)};
 const trial={version:1,mode:'live',source:'discord-staff-trial-role',roleStatus:'verified',updatedAt:at,
   trialMembers:0,inProgress:0,settling:0,due:0,unverified:0,conflict:0,pending:0,deliveryGate:'verified'};
 const awards=require('../data/awards-catalog.json');
 s.context.f=f;s.context.sources={statistics:source,trial,awards};s.context.access=review(f);
 const embed=s.run('makeEmbed(f.members,f.roles,undefined,undefined,access,sources)');
 const value=name=>embed.fields.find(field=>field.name===name)?.value;
 assert.equal(embed.color,0x182DFF);
 assert.match(value('Staff statistics (UTC)'),/Today.*(?:Partial|Observed)/);
 assert.match(value('Staff statistics (UTC)'),/Last month.*unavailable/);
 assert.match(value('14-day Staff Trial'),/0\*\* Trial Staff.*HR delivery gate verified/s);
 assert.match(value('Staff awards — manual monthly review'),/Staff of the Month.*CEO approval only/s);
 assert.ok(embed.fields.length<=14);
 assert.ok(embed.fields.every(field=>field.value.length<=1024));
 assert.ok(JSON.stringify(embed).length<6000);
 assert.doesNotMatch(JSON.stringify(embed),new RegExp(id(30)+'|'+id(31)+'|'+id(32)));
 assert.doesNotMatch(JSON.stringify(embed),/TruckersMP/);
});

test('missing, stale, changed or invalid Staff sources do not become zero counts or award decisions',()=>{
 const f=fixture(),s=sandbox('staff-leadership-live-overview.js');
 s.context.f=f;
 s.context.sources={statistics:{updatedAt:new Date(0).toISOString()},trial:{
   version:1,mode:'live',source:'discord-staff-trial-role',roleStatus:'verified',updatedAt:new Date().toISOString(),
   trialMembers:1,inProgress:0,settling:0,due:1,unverified:0,conflict:0,pending:0,deliveryGate:'verified'
 },awards:{mode:'invalid'}};
 const embed=s.run('makeEmbed(f.members,f.roles,undefined,undefined,undefined,sources)');
 for(const name of ['Staff statistics (UTC)','14-day Staff Trial','Staff awards — manual monthly review'])
   assert.match(embed.fields.find(x=>x.name===name).value,/^Unavailable/);
 assert.match(embed.fields.find(x=>x.name==='Staff appointment / HR authorization').value,/Not verified.*manual/);
});

test('Development accepts only exact confirmed GalaxyBot with Administrator and separately reviews unapproved viewers',()=>{
 const f=fixture(),GALAXY='697498867754729482',gRole=id(23);
 f.roles.push({...role(23,'Galaxy'),managed:true,tags:{bot_id:GALAXY},permissions:String(ADMIN)},role(24,'Head of Development'),role(25,'Other Bot'));
 f.members.push({user:{id:GALAXY,bot:true},roles:[gRole]},member(40,[10,24]));
 f.channels.push({id:id(70),guild_id:G,type:0,name:'development-leadership',permission_overwrites:[overwrite(1,0,VIEW),overwrite(24,VIEW),overwrite(21,VIEW),overwrite(23,VIEW)]});
 const get=()=>review(f).departments.find(x=>x.department==='Development');
 assert.equal(get().status,'matches-observed-policy');
 f.members.push(member(41,[25],true));
 f.channels.at(-1).permission_overwrites.push(overwrite(25,VIEW),overwrite(12,VIEW));
 assert.equal(get().unexpectedBotViewers,1);assert.equal(get().unexpectedHumanViewers,1);
 assert.equal(get().explicitOtherGrants,2);assert.equal(get().status,'review');
 f.roles.find(r=>r.id===gRole).permissions='0';
 assert.equal(get().unexpectedBotViewers,2); // Galaxy exception requires actual admin
});
test('confirmed external team roles are checked as a union; duplicate labels do not imply identity',()=>{
 const f=fixture();const ext=EXTERNAL_STAFF_ROLE_IDS;
 for(const [key,value] of Object.entries(ext))f.roles.push({id:value,name:'External Staff',permissions:'0'});
 f.members.push({user:{id:id(42)},roles:[id(12),ext.media,ext.event]});
 assert.deepEqual(review(f).alignment.externalAboveStaff,{status:'verified',count:1});
});
