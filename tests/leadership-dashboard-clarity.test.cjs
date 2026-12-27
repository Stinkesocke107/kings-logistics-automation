'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {sandbox}=require('./sandbox.cjs');

function fixture(){
 return {
  driver:{drivers:[]},driverSummary:{currentDrivers:111,onlineNow:null,activity:{},tenure:{}},
  driverReports:{monthlyReports:[]},driverWeekly:{publishedWeeks:[]},
  driverLoyaltySummary:{},loa:{leaves:[]},hr:{reviews:[]},
  hrWeekly:{publishedWeeks:[]},hrReports:{monthlyReports:[]},
  staff:{history:[]},staffSummary:{currentStaff:5,trackedStaffRecords:5,departmentCounts:{},changesLast30Days:{}},
  staffReports:{weeklyReports:[] ,monthlyReports:[]},
  eventReports:{weeklyReports:[],monthlyReports:[],lastSnapshot:[]},
  managementWeekly:{publishedWeeks:[]},managementMonthly:{monthlyReports:[]}
 };
}
test('All private Leadership departments show next work without hiding provenance',()=>{
 const sb=sandbox('leadership-dashboard.js');
 const d=JSON.stringify(fixture());
 const driver=sb.run('buildDriver('+d+')');
 const hr=sb.run('buildHr('+d+')');
 const staff=sb.run('buildStaff('+d+')');
 const event=sb.run('buildEvent('+d+')');
 const management=sb.run('buildManagement('+d+',{}, {}, {}, {})');
 for(const dashboard of [driver,hr,staff,event,management]){
  assert.ok(dashboard.fields.some(f=>f.name.includes('Next ')),dashboard.title);
  assert.ok(dashboard.fields.some(f=>f.name.includes('Last Completed Week')),dashboard.title);
  assert.ok(dashboard.fields.some(f=>f.name.includes('Last Completed Month')),dashboard.title);
 }
 assert.match(driver.fields.find(f=>f.name.includes('Next Driver Review')).value,/Unavailable/);
 assert.match(hr.fields.find(f=>f.name.includes('Next HR Review')).value,/Human HR\/Management confirmation/);
 assert.match(staff.fields.find(f=>f.name.includes('Next Staff Review')).value,/no automatic personnel action/);
 assert.match(event.fields.find(f=>f.name.includes('Next Staff Step')).value,/Unavailable|Validate/);
 assert.match(management.fields.find(f=>f.name.includes('Next Review')).value,/no automatic personnel decisions/);
});

test('Event dashboard keeps action items first, compact reports last and unknown counts unverified',()=>{
 const sb=sandbox('leadership-dashboard.js');
 const event=sb.run('buildEvent('+JSON.stringify(fixture())+')');
 assert.equal(event.fields[0].name,'🔵 Live Overview');
 assert.equal(event.fields[1].name,'🎯 Next Staff Step');
 assert.match(event.fields[0].value,/Unavailable/);
 assert.doesNotMatch(event.fields[0].value,/Tracked \*\*0\*\*/);
 assert.equal(event.fields.at(-2).name,'🟣 Last Completed Week');
 assert.equal(event.fields.at(-1).name,'👑 Last Completed Month');
 assert.ok(event.fields.at(-2).inline);
 assert.ok(event.fields.at(-1).inline);
 for(const name of ['📝 Event Operations — Manual Staff Progress',
   '✉️ Invitation Tracker — Source Review']){
   assert.equal(event.fields.filter(f=>f.name===name).length,1);
 }
});

test('English Event guide is separate, static, compact and safe from legacy cleanup',()=>{
 const sb=sandbox('leadership-dashboard.js');
 const guide=sb.run('buildEventGuide()');
 const plain=JSON.stringify(guide);
 assert.ok(plain.length<3000);
 assert.equal(guide.timestamp,undefined);
 assert.match(plain,/3 convoys per UTC day/);
 assert.match(plain,/30 Partner Convoys per UTC month/);
 assert.match(plain,/30 External Convoys per UTC month/);
 assert.match(plain,/120 minutes/);
 assert.match(plain,/not automatic approvals/);
 assert.doesNotMatch(plain,/!kings-review|Copy a current private review command/);
 assert.equal(sb.run('messageHasMarker({embeds:[buildEventGuide()]},OLD_MARKERS.event)'),false);
 assert.equal(sb.run('dashboardState().eventGuideMessageId'),null);
});
test('combined Event dashboard retires only exact saved Quick Guide, never creates another',async()=>{
 const channel='1551675735633297418', id='777777777777777771', current='777777777777777773',bot='777777777777777772';
 const sb=sandbox('leadership-dashboard.js');
 const combined=sb.run('buildEvent('+JSON.stringify(fixture())+')');
 const guide=sb.run('buildEventGuide()');
 let old={id,channel_id:channel,author:{id:bot},embeds:[guide],content:'',attachments:[],components:[]};
 const canonical={id:current,channel_id:channel,author:{id:bot},embeds:[combined]};
 const calls=[];
 sb.context.state={eventGuideMessageId:id,messageIds:{event:current}};sb.context.combined=combined;sb.context.bot=bot;
 sb.context.request=async(method,route)=>{
   calls.push([method,route]);
   if(route.endsWith('/'+current))return {status:200,body:canonical};
   assert.ok(route.endsWith('/'+id));
   if(method==='DELETE'){old=null;return {status:204,body:null};}
   return old?{status:200,body:old}:{status:404,body:{code:10008}};
 };
 assert.equal(await sb.run('retireEventGuide(state,bot,combined,request)'),'removed');
 assert.equal(await sb.run('retireEventGuide(state,bot,combined,request)'),'already-absent');
 assert.deepEqual(calls.filter(c=>c[0]!=='GET'),[['DELETE','/channels/'+channel+'/messages/'+id]]);
 assert.equal(sb.context.state.eventGuideMessageId,id,'historical pointer preserved');
});
test('Event guide retirement refuses wrong owner, missing replacement or pointer alias without writes',async()=>{
 const channel='1551675735633297418',id='777777777777777771',current='777777777777777773',bot='777777777777777772';
 const sb=sandbox('leadership-dashboard.js');
 const combined=sb.run('buildEvent('+JSON.stringify(fixture())+')'),guide=sb.run('buildEventGuide()');
 sb.context.state={eventGuideMessageId:id,messageIds:{event:current}};sb.context.combined=combined;sb.context.bot=bot;
 let invalid=false;
 sb.context.request=async(method,route)=>{
   assert.equal(method,'GET');
   if(route.endsWith('/'+current))return {status:200,body:{id:current,channel_id:channel,author:{id:bot},embeds:invalid?[guide]:[combined]}};
   return {status:200,body:{id,channel_id:channel,author:{id:'777777777777777779'},embeds:[guide]}};
 };
 await assert.rejects(()=>sb.run('retireEventGuide(state,bot,combined,request)'),/identity or content unverified/);
 invalid=true;await assert.rejects(()=>sb.run('retireEventGuide(state,bot,combined,request)'),/readback unverified/);
 sb.context.state.messageIds.event=id;await assert.rejects(()=>sb.run('retireEventGuide(state,bot,combined,request)'),/pointer unverified/);
});

test('HR and Management dashboards never count historical channel-command probation as pending ticket actions',()=>{
 const d=fixture();
 d.hr.reviews=[{status:'open',openedAt:new Date().toISOString()},{status:'extended',dueAt:'2099-01-01'}];
 const sb=sandbox('leadership-dashboard.js');
 const arg=JSON.stringify(d);
 const hr=sb.run('buildHr('+arg+')');
 const management=sb.run('buildManagement('+arg+',{}, {}, {}, {})');
 const plain=JSON.stringify(hr);
 assert.match(plain,/relevant HR ticket/);
 assert.match(plain,/no reply, reaction or command/);
 assert.doesNotMatch(plain,/Open Probation|Probation opened|Probation open|!probation/);
 assert.match(JSON.stringify(management),/Probation handling: HR tickets only/);
 assert.doesNotMatch(JSON.stringify(management),/HR open\/extended|Open\/extended probation/);
});

test('Management publisher matches the independent source qualification contract and edits only the existing owned message',async()=>{
 const {CONTRACTS,verifyEmbed}=require('../discord-leadership-content-audit');
 const def=CONTRACTS.find(row=>row.key==='management');
 const id='777777777777777771',bot='777777777777777772';
 const calls=[];
 let stored={id,channel_id:def.channel,author:{id:bot},embeds:[{title:'👑 '+def.title}]};
 let stale=false;
 const sb=sandbox('leadership-dashboard.js',{fetch:async(url,opt)=>{
   assert.ok(url.endsWith('/channels/'+def.channel+'/messages/'+id));
   calls.push(opt.method);
   if(opt.method==='PATCH'){
     const body=JSON.parse(opt.body);
     assert.deepEqual(body.allowed_mentions,{parse:[]});
     stored={...stored,embeds:body.embeds};
     if(stale)stored.embeds[0].description='Old source qualification';
   }
   return new Response(JSON.stringify(stored));
 }});
 const current=fixture(),updatedAt=new Date(Date.now()-1000).toISOString();
 current.driver={version:4,source:'discord-kings-driver-role',updatedAt,drivers:[{discordId:'777777777777777771',current:true,joinDate:'2025-01-01T00:00:00.000Z'}]};
 current.driverSummary={version:4,source:current.driver.source,updatedAt,currentDrivers:1,trialOnly:0,registeredKingsDates:1,unregisteredDrivers:0,loaRetired:true,activity:{}};
 sb.context.data=current;sb.context.id=id;sb.context.bot=bot;
 sb.run('var st={messageIds:{management:id}};var embed=buildManagement(data,{},{},{},{})');
 assert.equal(await sb.run("syncFixedLeadershipDashboard(st,bot,embed,'management')"),id);
 assert.deepEqual(calls,['GET','PATCH','GET']);
 assert.equal(verifyEmbed(stored,def,bot,id),null);
 // A successful HTTP PATCH is not actual delivery if its readback is stale.
 stale=true;calls.length=0;
 await assert.rejects(sb.run("syncFixedLeadershipDashboard(st,bot,embed,'management')"),/delivery unverified/);
 assert.deepEqual(calls,['GET','PATCH','GET']);
 stored.author.id='777777777777777779';calls.length=0;
 await assert.rejects(sb.run("syncFixedLeadershipDashboard(st,bot,embed,'management')"),/identity unverified/);
 assert.deepEqual(calls,['GET']);
 calls.length=0;
 await assert.rejects(sb.run("syncFixedLeadershipDashboard({messageIds:{}},bot,embed,'management')"),/pointer unavailable/);
 assert.deepEqual(calls,[]);
});

test('Event Dashboard uses only the saved owner message; never creates or deletes a replacement',async()=>{
 const id='777777777777777771',bot='777777777777777772',channel='1551675735633297418';
 const calls=[];
 let stored={id,channel_id:channel,author:{id:bot},embeds:[{title:'📅 Kings Event Leadership Dashboard'}]};
 let stale=false;
 const sb=sandbox('leadership-dashboard.js',{fetch:async(url,opt)=>{
   assert.ok(url.endsWith('/channels/'+channel+'/messages/'+id));
   calls.push(opt.method);
   if(opt.method==='PATCH'&&!stale)stored={...stored,embeds:JSON.parse(opt.body).embeds};
   return new Response(JSON.stringify(stored));
 }});
 sb.context.data=fixture();sb.context.id=id;sb.context.bot=bot;
 sb.run('var st={messageIds:{event:id}};var event=buildEvent(data)');
 assert.equal(await sb.run("syncFixedLeadershipDashboard(st,bot,event,'event')"),id);
 assert.deepEqual(calls,['GET','PATCH','GET']);
 stale=true;stored.embeds[0].description='Old advisory status';calls.length=0;
 await assert.rejects(sb.run("syncFixedLeadershipDashboard(st,bot,event,'event')"),/delivery unverified/);
 assert.deepEqual(calls,['GET','PATCH','GET']);
 stored.author.id='777777777777777779';calls.length=0;
 await assert.rejects(sb.run("syncFixedLeadershipDashboard(st,bot,event,'event')"),/identity unverified/);
 assert.deepEqual(calls,['GET']);
 calls.length=0;
 await assert.rejects(sb.run("syncFixedLeadershipDashboard({messageIds:{}},bot,event,'event')"),/pointer unavailable/);
 assert.deepEqual(calls,[]);
});

test('Event operational permission denial does not freeze independently authorized private review',async()=>{
 const sb=sandbox('leadership-dashboard.js');
 const calls=[],logs=[];
 const allowed={department:'Events',status:'matches-observed-policy',everyoneDenied:true,botCanView:true,departmentRoleCount:6,
  explicitOtherGrants:0,unexpectedHumanViewers:0,unexpectedBotViewers:0,eligibleWithoutAccess:0,adminBypassHuman:0};
 sb.context.params={inspectTeam:async()=>({...allowed,status:'review',eligibleWithoutAccess:4,privateMemberId:'SECRET_ID'}),
  publishTeam:async()=>{calls.push('team');},publishPrivate:async()=>{calls.push('private');return true;},log:s=>logs.push(s)};
 let result=await sb.run('publishScopedEvent(params)');
 assert.equal(result.eventPublished,false);
 assert.equal(result.privateReviewPublished,true);
 assert.deepEqual(calls,['private']);
 assert.match(logs[0],/EVENT_TEAM_PUBLICATION_BLOCKED.*eligibleWithoutAccess=4/);
 assert.doesNotMatch(logs.join(' '),/SECRET_ID/);
 assert.match(logs[1],/EVENT_PRIVATE_REVIEW_STORED_READBACK_VERIFIED/);
 // Independent private denial must not be reported as a successful delivery.
 calls.length=0;logs.length=0;
 sb.context.params.inspectTeam=async()=>allowed;
 sb.context.params.publishPrivate=async()=>{calls.push('private');return false;};
 result=await sb.run('publishScopedEvent(params)');
 assert.equal(result.eventPublished,true);assert.equal(result.privateReviewPublished,false);
 assert.deepEqual(calls,['team','private']);
 assert.match(logs[1],/EVENT_PRIVATE_REVIEW_ACCESS_BLOCKED/);
 // A failed team readback and a failed private readback both remain failures.
 calls.length=0;logs.length=0;
 sb.context.params.publishTeam=async()=>{calls.push('team');throw Error('SECRET_TEAM');};
 sb.context.params.publishPrivate=async()=>{calls.push('private');throw Error('SECRET_PRIVATE');};
 result=await sb.run('publishScopedEvent(params)');
 assert.equal(result.eventPublished,false);assert.equal(result.privateReviewPublished,false);
 assert.deepEqual(calls,['team','private']);
 assert.doesNotMatch(logs.join(' '),/SECRET_/);
 // A failed team source inspection cannot grant access or suppress the private scope.
 calls.length=0;
 sb.context.params.inspectTeam=async()=>{throw Error('SECRET_SOURCE');};
 sb.context.params.publishPrivate=async()=>{calls.push('private');return true;};
 result=await sb.run('publishScopedEvent(params)');
 assert.equal(result.eventPublished,false);assert.equal(result.privateReviewPublished,true);
 assert.deepEqual(calls,['private']);
 assert.doesNotMatch(logs.join(' '),/SECRET_/);
});

test('active Driver card extends the existing Discord-only view without private identifiers, false tenure or new authority',()=>{
 const sb=sandbox('leadership-dashboard.js');
 const now=Date.parse('2026-12-27T20:00:00Z'),at=new Date(now-60000).toISOString();
 const data=fixture();
 data.driver={version:4,source:'discord-kings-driver-role',updatedAt:at,drivers:[
  {discordId:'777777777777777771',current:true,joinDate:'2024-12-26T00:00:00Z'},
  {discordId:'777777777777777772',current:true,joinDate:'2026-12-01T00:00:00Z'},
  {discordId:'777777777777777773',current:true,joinDate:null}]};
 data.driverSummary={version:4,source:data.driver.source,updatedAt:at,currentDrivers:3,trialOnly:1,registeredKingsDates:2,unregisteredDrivers:1};
 data.driverLoyaltySummary={version:4,source:'management-private-kings-date-register',registrationChannelActive:true,updatedAt:at,
  identitySourceCoverage:{status:'incomplete',authority:'management-approved-private-discord',activeDrivers:3,registered:2,missing:1},
  currentDrivers:3,registeredKingsDates:2,unregisteredDrivers:1,fullDiscordMemberListAvailable:true,
  mode:'dry-run',planStatus:'WITHIN_REMOVAL_LIMIT',reviewRequired:false,eligibleForLoyaltyTier:1,returnStartReview:1,remainingRoleAdditions:0,remainingRoleRemovals:0};
 data.awardsCatalog=require('../data/awards-catalog.json');
 sb.context.data=data;sb.context.now=now;
 const card=()=>sb.run('buildDriver(data,now)');
 const field=(name)=>card().fields.find(f=>f.name.includes(name)).value;
 const plain=JSON.stringify(card());
 assert.equal(card().color,0x182dff);
 assert.match(field('Original Membership Duration'),/<1m \*\*1\*\*/);
 assert.match(field('Original Membership Duration'),/2y\+ \*\*1\*\* · Unknown \*\*1\*\*/);
 assert.match(field('Original Membership Duration'),/not uninterrupted membership or current Loyalty time/);
 assert.match(field('Loyalty — Role Review'),/Return evidence review \*\*1\*\*.*\n.*Review required/);
 assert.match(field('Driver Awards — Manual Review'),/Driver of the Month.*2026-11 UTC/);
 assert.match(field('Driver Awards — Manual Review'),/No mileage requirement or automatic winner/);
 assert.doesNotMatch(plain,/77777777777777777|TruckersMP|\bLOA\b|Driver Excellence/);
 data.driverLoyaltySummary.currentDrivers=4;
 assert.match(field('Loyalty — Role Review'),/^Unavailable/);
 data.driver.drivers[0].joinDate='2099-01-01T00:00:00Z';
 assert.match(field('Current Drivers'),/^Unavailable/);
 assert.match(field('Original Membership Duration'),/^Unavailable/);
 data.awardsCatalog=null;
 assert.match(field('Driver Awards — Manual Review'),/^Unavailable/);
});
