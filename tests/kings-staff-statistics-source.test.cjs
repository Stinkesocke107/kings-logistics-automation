'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {recordStaffStatistics:record,projectStaffStatistics:project,trustedStaffStatistics:trusted,
  verifiedDiscordStaffCount:count,renderStaffPeriod:render}=require('../kings-staff-statistics-source');
const {sandbox}=require('./sandbox.cjs');
const catalog=require('../data/awards-catalog.json');
const z={joined:0,left:0,promotions:0,positionChanges:0,reviewRequired:0};
const at='2026-12-20T04:20:00.000Z',next='2026-12-20T04:30:00.000Z',now=Date.parse(next);
const first=()=>record(null,{at,previousStaff:12,currentStaff:12,counts:z});
const summary=p=>({version:1,authority:'discord',mode:'live',positionSchema:'discord-staff-positions-v2',
  updatedAt:p.lastObservedAt,currentStaff:p.currentStaff,discordStatistics:p});
test('new Discord statistics start at observed checkpoint and never backfill prior weeks or months',()=>{
  const p=project(first(),Date.parse(at));assert.equal(p.currentStaff,12);
  assert.equal(p.periods.today.status,'partial-observations');
  assert.deepEqual(p.periods.today.counts,z);
  for(const period of [p.periods.week,p.periods.month]){
    assert.equal(period.status,'unavailable');assert.equal(period.counts,null);assert.match(render(period),/Unavailable/);
  }
  assert.equal(trusted(summary(p),Date.parse(at)),p);
  assert.doesNotMatch(JSON.stringify(p),/discordUserId|username|tmpId|memberId/);
});
test('role transitions are exactly once across retries and correct net staff change',()=>{
  const initial=first(),counts={...z,joined:2,left:1,promotions:1,positionChanges:1,reviewRequired:1};
  const observation={at:next,priorAt:at,previousStaff:12,currentStaff:13,counts};
  const r=record(initial,observation),p=project(r,now);
  assert.deepEqual(p.periods.today.counts,counts);assert.equal(p.periods.today.startStaff,12);assert.equal(p.currentStaff,13);
  assert.throws(()=>record(r,observation),/checkpoint mismatch/);
  assert.throws(()=>record(initial,{...observation,currentStaff:44}),/observation invalid/);
  assert.equal(initial.days[0].endStaff,12);
  assert.equal(trusted(summary(p),now),p);
  assert.equal(trusted(summary(p),now+46*60000),null);
  assert.equal(trusted({...summary(p),mode:'preview'},now),null);
  assert.equal(trusted({...summary(p),currentStaff:14},now),null);
});
test('closed week and month retain real observed counts with missing-day coverage explicit',()=>{
  const f='2026-11-29T23:50:00.000Z',s='2026-11-30T00:00:00.000Z',t='2026-12-01T04:00:00.000Z';
  let j=record(null,{at:f,previousStaff:12,currentStaff:12,counts:z});
  j=record(j,{at:s,priorAt:f,previousStaff:12,currentStaff:13,counts:{...z,joined:1}});
  j=record(j,{at:t,priorAt:s,previousStaff:13,currentStaff:12,counts:{...z,left:1}});
  const p=project(j,Date.parse(t));
  assert.equal(p.periods.month.counts.joined,1);
  assert.equal(p.periods.month.status,'partial-observations');
  assert.equal(p.periods.week.status,'partial-observations');
  assert.equal(p.periods.today.counts.left,1);
  assert.match(render(p.periods.today),/Partial polling coverage/);
});
test('verified headcount selects freshest observed Discord source, not a TMP count or preview',()=>{
  const s=summary(project(first(),Date.parse(at)));
  const o={version:1,updatedAt:next,totalStaff:13,organization:{source:'live-discord-observed-staff-organization',hierarchyStaff:13}};
  assert.equal(count(o,s,now).count,13);
  assert.equal(count({...o,totalStaff:99},s,now).count,12);
  assert.equal(count(null,{...s,mode:'preview',currentStaff:14},now),null);
  assert.equal(count(o,s,now+46*60000),null);
});
function fixture(){
  const p=project(first(),Date.parse(at));
  return {staff:{history:[]},staffSummary:{currentStaff:14,departmentCounts:{}},
    staffReports:{weeklyReports:[{key:'2026-W46',startStaff:12,endStaff:14,joined:2,left:0,roleChanges:0}],monthlyReports:[]},
    staffDiscordSummary:summary(p),awardsCatalog:catalog};
}
test('real Staff card renders current role totals, partial history, VTC separation and manual award, no personal data',()=>{
  const s=sandbox('leadership-dashboard.js');s.context.data=fixture();s.context.now=Date.parse(at);
  const embed=s.run('buildStaff(data,now)'),plain=JSON.stringify(embed);
  assert.match(plain,/Discord hierarchy Staff \*\*12\*\*/);
  assert.match(plain,/VTC-classified Staff \*\*14\*\*/);
  assert.match(plain,/Partial polling coverage/);assert.match(plain,/no verified Discord observation history/);
  assert.match(plain,/Staff of the Month/);assert.match(plain,/includes all Leadership levels/);
  assert.match(plain,/CEO final approval only/);assert.doesNotMatch(plain,/High Staff of the Month|Staff Excellence Award/);
  assert.ok(plain.length<6000);assert.ok(embed.fields.every(f=>f.value.length<=1024));
});
test('existing Staff dashboard is PATCH only, with exact owned message readback; foreign message blocks write',async()=>{
  const id='123456789012345678',bot='123456789012345679',channel='1551675877178474526';
  let stored={id,channel_id:channel,author:{id:bot},embeds:[{title:'🛡️ Kings Staff Leadership Dashboard'}]};
  const verbs=[];
  const s=sandbox('leadership-dashboard.js',{fetch:async(url,opt)=>{
    assert.ok(url.endsWith('/'+id));verbs.push(opt.method);
    if(opt.method==='PATCH'){const body=JSON.parse(opt.body);assert.deepEqual(body.allowed_mentions,{parse:[]});stored={...stored,embeds:body.embeds};}
    return new Response(JSON.stringify(stored));
  }});
  s.context.data=fixture();s.context.now=Date.parse(at);s.context.id=id;s.context.bot=bot;
  s.run('var st={messageIds:{staff:id}};var embed=buildStaff(data,now)');
  assert.equal(await s.run('syncFixedStaffDashboard(st,bot,embed)'),id);
  assert.deepEqual(verbs,['GET','PATCH','GET']);
  stored.author.id='123456789012345680';verbs.length=0;
  await assert.rejects(s.run('syncFixedStaffDashboard(st,bot,embed)'),/identity unverified/);
  assert.deepEqual(verbs,['GET']);
});

test('active Management card rejects legacy Staff counts and hides unobserved periods',()=>{
  const {activeDiscordStaffSummary:active,staffStatisticsObservation,coordinatedStaffProjection}=require('../kings-staff-statistics-source');
  const p=project(first(),Date.parse(at)),ss={...summary(p),staffWithConcretePosition:9,staffWithKnownDepartment:9,
    truckersmpCrossCheckMode:'not-applicable-discord-only',truckersmpCurrentStaff:null,crossConfirmedStaff:null,
    sourceMismatches:null,crossCheckSources:null};
  assert.equal(active(ss,now).count,12);
  for(const change of [{truckersmpCurrentStaff:12},{staffWithKnownDepartment:13},{mode:'preview'},{currentStaff:-1}])
    assert.equal(active({...ss,...change},now),null);
  assert.equal(active(ss,now+46*60000),null);
  const s=sandbox('leadership-dashboard.js');s.context.now=now;
  const organization={source:'live-discord-observed-staff-organization',hierarchyStaff:12,staffWithConcretePosition:9,staffWithKnownDepartment:9};
  const overview={version:1,totalStaff:12,organization,updatedAt:next,staffStatisticsObservation:staffStatisticsObservation(ss,organization,now)};
  assert.equal(coordinatedStaffProjection(overview,ss,now).matched,true);
  assert.equal(coordinatedStaffProjection({...overview,staffStatisticsObservation:{...overview.staffStatisticsObservation,summaryUpdatedAt:next}},ss,now).matched,false);
  assert.equal(coordinatedStaffProjection({...overview,organization:{...organization,staffWithKnownDepartment:10}},ss,now).matched,false);
  s.context.data={driver:{source:'discord-kings-driver-role',drivers:[]},driverSummary:{source:'discord-kings-driver-role'},
    staffDiscordSummary:ss,staffLiveOverview:overview,staffSummary:{currentStaff:999},eventReports:{},
    managementWeekly:{publishedWeeks:[{key:'old',currentStaff:999}]},managementMonthly:{monthlyReports:[{key:'old',staff:999}]}};
  const embed=s.run('buildManagement(data,{},{},{},{},now)'),plain=JSON.stringify(embed);
  assert.match(plain,/Discord hierarchy Staff \*\*12\*\*/);
  assert.match(plain,/Partial polling coverage/);
  assert.match(embed.fields.at(-1).value,/Unavailable/);
  assert.match(embed.fields.at(-2).value,/Unavailable/);
  assert.doesNotMatch(plain,/999|VTC Staff Classification|VTC-classified Staff|TruckersMP/);
  assert.ok(embed.fields.reduce((n,f)=>n+f.name.length+f.value.length,embed.title.length+embed.description.length+embed.footer.text.length)<6000);
  s.context.data.staffDiscordSummary={...ss,updatedAt:'2020-01-01T00:00:00.000Z'};
  const stale=s.run('buildManagement(data,{},{},{},{},now)');
  assert.match(stale.fields.find(f=>f.name.includes('Current Roles')).value,/matching refresh pending/);
  assert.match(stale.fields.find(f=>f.name.includes('Observed Changes')).value,/Unavailable/);
});

test('coordinated personnel publisher touches only fixed Driver, permission-gated HR and Management cards',async()=>{
 const sb=sandbox('leadership-dashboard.js',{env:{KINGS_HR_DECISIONS_CHANNEL_ID:'1383508442857340969'}});
 const {staffStatisticsObservation}=require('../kings-staff-statistics-source');
 const p=project(first(),Date.parse(at)),ss={...summary(p),staffWithConcretePosition:9,staffWithKnownDepartment:9,
   truckersmpCrossCheckMode:'not-applicable-discord-only',truckersmpCurrentStaff:null,crossConfirmedStaff:null,
   sourceMismatches:null,crossCheckSources:null};
 const organization={source:'live-discord-observed-staff-organization',hierarchyStaff:12,staffWithConcretePosition:9,staffWithKnownDepartment:9};
 const overview={version:1,totalStaff:12,organization,updatedAt:next,staffStatisticsObservation:staffStatisticsObservation(ss,organization,now)};
 const driver={version:4,source:'discord-kings-driver-role',updatedAt:at,drivers:[{current:true,discordId:'123456789012345679',joinDate:'2025-01-01'}]};
 const data={driver,driverSummary:{version:4,source:driver.source,updatedAt:at,currentDrivers:1,trialOnly:0,registeredKingsDates:1,unregisteredDrivers:0},
   staffDiscordSummary:ss,staffLiveOverview:overview,staffSummary:{},eventReports:{},managementWeekly:{},managementMonthly:{}};
 const calls=[];
 sb.context.data=data;sb.context.now=now;sb.context.at=at;
 sb.context.publish=async(state,bot,embed,key)=>{calls.push({key,embed});};
 sb.context.hr=async({channelId,botId,publish})=>{
   assert.equal(channelId,'1383508442857340969');assert.equal(botId,'bot');
   await publish(null);
   return true;
 };
 sb.run('requireFreshStaffOverviewRun(data,at,now)');
 assert.throws(()=>sb.run('requireFreshStaffOverviewRun(data,new Date(now+1).toISOString(),now)'),/not confirmed/);
 const result=await sb.run('publishPersonnelRefresh({data,state:{},botId:"bot",now,publish,publishHr:hr})');
 assert.ok(Object.values(result).every(Boolean));
 assert.deepEqual(calls.map(x=>x.key),['driver','hr','management']);
 assert.equal(calls[0].embed.fields[0].value,calls[1].embed.fields[0].value);
 assert.equal(calls[0].embed.fields[0].value,calls[2].embed.fields.find(x=>x.name.includes('Discord Drivers — Live')).value);
 calls.length=0;sb.context.hr=async()=>false;
 const blocked=await sb.run('publishPersonnelRefresh({data,state:{},botId:"bot",now,publish,publishHr:hr})');
 assert.equal(blocked.hr,false);assert.deepEqual(calls.map(x=>x.key),['driver','management']);
});

test('a later Staff poll does not replace the exact fresh source already published by the canonical overview',()=>{
  const {staffStatisticsObservation,coordinatedStaffProjection}=require('../kings-staff-statistics-source');
  const organization={source:'live-discord-observed-staff-organization',hierarchyStaff:12,staffWithConcretePosition:9,staffWithKnownDepartment:9};
  const verified=p=>({...summary(p),staffWithConcretePosition:9,staffWithKnownDepartment:9,
    truckersmpCrossCheckMode:'not-applicable-discord-only',truckersmpCurrentStaff:null,crossConfirmedStaff:null,sourceMismatches:null,crossCheckSources:null});
  const old=verified(project(first(),Date.parse(at)));
  old.discordStatistics.privateIdentity='never copied';
  old.discordStatistics.periods.today.privateIdentity='never copied';
  const receipt=staffStatisticsObservation(old,organization,now);
  assert.doesNotMatch(JSON.stringify(receipt),/privateIdentity|never copied/);
  const overview={version:1,totalStaff:12,updatedAt:'2026-12-20T04:20:05.000Z',organization,staffStatisticsObservation:receipt};
  const latest=verified(project(record(first(),{at:next,priorAt:at,previousStaff:12,currentStaff:12,counts:{...z,positionChanges:1}}),now));
  const result=coordinatedStaffProjection(overview,latest,now);
  assert.equal(result.matched,true);assert.equal(result.observation.observedAt,at);
  assert.equal(result.statistics.periods.today.counts.positionChanges,0);
  assert.equal(latest.discordStatistics.periods.today.counts.positionChanges,1);
  assert.equal(coordinatedStaffProjection(overview,{...latest,staffWithKnownDepartment:10},now).matched,false);
  assert.equal(coordinatedStaffProjection(overview,latest,now+46*60000).matched,false);
  assert.equal(coordinatedStaffProjection({...overview,staffStatisticsObservation:{...receipt,observedAt:next}},latest,now).matched,false);
  assert.equal(coordinatedStaffProjection({...overview,staffStatisticsObservation:{...receipt,statistics:undefined}},latest,now).matched,false);
});
