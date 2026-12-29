'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {SOURCE,observedPeriods}=require('../driver-role-period-observations');
const {sandbox}=require('./sandbox.cjs');
const now=Date.parse('2026-12-29T12:00:00Z');
const history={version:2,initializedAt:'2026-09-17T22:19:52.000Z',updatedAt:'2026-12-29T10:00:00.000Z',events:[
 {type:'join',occurredAt:'2026-12-22T00:00:00.000Z'},
 {type:'join',occurredAt:'2026-12-21T00:00:00.000Z',source:SOURCE},
 {type:'leave',occurredAt:'2026-12-27T23:59:59.999Z',source:SOURCE},
 {type:'join',occurredAt:'2026-12-28T00:00:00.000Z',source:SOURCE},
 {type:'role_transition',occurredAt:'2026-11-30T23:59:59.999Z',source:SOURCE}
]};
test('closed UTC periods exclude legacy records and start/end boundaries; not HR admissions',()=>{
 const result=observedPeriods(history,now);
 assert.match(result.week,/2026-12-21 UTC · Observed role additions \*\*1\*\* · removals \*\*1\*\*/);
 assert.match(result.month,/2026-11 UTC.*Driver\/Trial transitions \*\*1\*\*/);
 assert.match(result.week,/coverage unverified.*Not HR admissions/);
});
test('missing, untagged, future or malformed tagged history cannot create a verified zero',()=>{
 assert.match(observedPeriods(null,now).week,/Unavailable/);
 assert.match(observedPeriods({...history,events:history.events.slice(0,1)},now).week,/totals unavailable, not zero/);
 for(const event of [{type:'join',occurredAt:'2030-01-01',source:SOURCE},{type:'join',occurredAt:'2026-12-22',source:SOURCE,memberId:'private'}])
  assert.match(observedPeriods({...history,events:[event]},now).week,/Unavailable/);
});
test('live producer tags only the Discord-only path without retaining personal fields',()=>{
 const s=sandbox('driver-updates.js');
 const rows=s.run('var history={events:[]};appendAnonymousEvents(history,"join",1,"2026-12-22",true);appendAnonymousEvents(history,"leave",1,"2026-12-22");JSON.stringify(history.events)');
 assert.deepEqual(JSON.parse(rows),[{type:'join',occurredAt:'2026-12-22',source:SOURCE},{type:'leave',occurredAt:'2026-12-22'}]);
});
test('fixed Management dashboard renders three departmental periods and keeps HR evidence private',()=>{
 const sb=sandbox('leadership-dashboard.js');
 const d={driver:{source:'discord-kings-driver-role',drivers:[]},driverSummary:{source:'discord-kings-driver-role'},driverHistory:history,
 staffSummary:{},managementWeekly:{},managementMonthly:{},eventReports:{},staffDiscordSummary:null,staffLiveOverview:null};
 sb.context.data=d;sb.context.now=now;
 const dashboard=sb.run('buildManagement(data,null,null,null,null,now)');
 const field=name=>dashboard.fields.find(f=>f.name.includes(name)).value;
 assert.match(field('Last Completed Week — Driver role'),/role additions \*\*1\*\*/);
 assert.match(field('Last Completed Month — Event source'),/Unavailable/);
 assert.match(field('Last Completed Week — Discord Staff'),/Unavailable/);
 assert.match(field('HR — Live'),/private HR Leadership only/);
 assert.ok(dashboard.fields.length<=25);
 assert.ok(dashboard.fields.reduce((n,f)=>n+f.name.length+f.value.length,0)+dashboard.title.length+dashboard.description.length+dashboard.footer.text.length<6000);
});

test('Management shares the encrypted Event ledger projection, never raw event details; stale period fails closed',()=>{
 const {mergeHistory,periodDashboard}=require('../event-durable-history');
 const G='1114967437788577792',F='1550619824005062697';
 const row={source:'convoy-center',threadId:'777777777777777001',eventId:'1',eventDate:'2026-12-24',
  departureAtUtc:'2026-12-24T18:00:00Z',eventType:'Partner Convoy',status:'Completed',confirmedKingsSlot:true,name:'PRIVATE ORIGINAL EVENT'};
 const report={mode:'READ_ONLY',guildId:G,forumId:F,threads:[{threadId:row.threadId,eventId:row.eventId,status:row.status,validation:{parsed:{departureAtUtc:row.departureAtUtc}}}],
  generatedAt:new Date(now-300000).toISOString(),finalization:{finalizedAt:new Date(now-120000).toISOString()},summary:{totalThreads:1,actualConvoys:1}};
 const overview={guildId:G,forumId:F,generatedAt:new Date(now-60000).toISOString(),overall:{realConvoySubmissions:1,convoyReadErrors:0,legacyImportedConvoys:0,legacyDuplicatesSuppressed:0},registeredConvoys:[row]};
 const state={durableEventHistory:mergeHistory(null,report,overview,now)};
 const sb=sandbox('leadership-dashboard.js');
 sb.context.data={driver:{source:'discord-kings-driver-role',drivers:[]},driverSummary:{},staffSummary:{},managementWeekly:{},managementMonthly:{},eventReports:state};
 sb.context.now=now;
 const dashboard=sb.run('buildManagement(data,null,null,null,null,now)');
 const field=dashboard.fields.find(f=>f.name.includes('Last Completed Week — Event source'));
 assert.equal(field.value,periodDashboard(state,now).week);
 assert.match(field.value,/Registered past \*\*1\*\*/);
 assert.doesNotMatch(JSON.stringify(dashboard),/PRIVATE ORIGINAL EVENT|777777777777777001/);
 sb.context.now=now+37*3600000;
 assert.match(sb.run('buildManagement(data,null,null,null,null,now)').fields.find(f=>f.name.includes('Last Completed Week — Event source')).value,/Unavailable/);
});

test('Driver Leadership and Management share identical anonymous closed periods without archived or private HR inputs',()=>{
 const sb=sandbox('leadership-dashboard.js');
 sb.context.data={driver:{source:'discord-kings-driver-role',drivers:[]},driverSummary:{source:'discord-kings-driver-role'},driverHistory:history,
  eventReports:{},staffDiscordSummary:null,staffLiveOverview:null};
 sb.context.now=now;
 const driver=sb.run('buildDriver(data,now)'),management=sb.run('buildManagement(data,null,null,null,null,now)');
 for(const label of ['Last Completed Week — Driver role observations','Last Completed Month — Driver role observations']){
  const a=driver.fields.find(f=>f.name.includes(label)),b=management.fields.find(f=>f.name.includes(label));
  assert.ok(a&&b);assert.equal(a.value,b.value);assert.match(a.value,/coverage unverified/);
 }
 assert.doesNotMatch(JSON.stringify(driver),/Confirmed first admissions|Recruiter of the Month/);
 sb.context.data.driverHistory=null;
 for(const view of [sb.run('buildDriver(data,now)'),sb.run('buildManagement(data,null,null,null,null,now)')])
  assert.match(view.fields.find(f=>f.name.includes('Last Completed Week — Driver role observations')).value,/Unavailable/);
});
test('real active dashboard loader ignores malformed retired private state and report archives without reading or rewriting them',()=>{
 const crypto=require('node:crypto');
 const at='2026-12-29T11:00:00.000Z',source='discord-kings-driver-role';
 const state={version:4,source,updatedAt:at,drivers:[{current:true,discordId:'123456789012345678',joinDate:'2025-01-01'}]};
 const summary={version:4,source,updatedAt:at,currentDrivers:1,trialOnly:0,registeredKingsDates:1,unregisteredDrivers:0};
 const key=crypto.createHash('sha256').update('kings-driver-management-v1\0'+'x'.repeat(32)).digest();
 const iv=Buffer.alloc(12,1),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
 const encrypted=Buffer.concat([cipher.update(JSON.stringify(state),'utf8'),cipher.final()]);
 const files={'data/driver-management.json':JSON.stringify({encrypted:true,algorithm:'aes-256-gcm',iv:iv.toString('base64'),
  authTag:cipher.getAuthTag().toString('base64'),ciphertext:encrypted.toString('base64')}),
  'data/driver-management-summary.json':JSON.stringify(summary),'data/driver-history.json':JSON.stringify(history)};
 const archives=['hr-probation.json','staff-management.json','staff-management-summary.json','driver-leadership-report-state.json',
  'driver-weekly-summary-state.json','hr-leadership-report-state.json','hr-weekly-summary-state.json','staff-leadership-report-state.json',
  'management-weekly-overview-state.json','management-monthly-report-state.json'];
 for(const file of archives)files['data/'+file]='invalid retired archive; must not read';
 const sb=sandbox('leadership-dashboard.js',{files});
 sb.context.now=now;
 const result=sb.run('var data=loadAll();({data,driver:buildDriver(data,now),management:buildManagement(data,null,null,null,null,now)})');
 for(const view of [result.driver,result.management]){
  assert.match(JSON.stringify(view),/Discord Kings Drivers \*\*1\*\*/);
  assert.match(JSON.stringify(view),/Observed role additions \*\*1\*\*/);
  assert.doesNotMatch(JSON.stringify(view),/123456789012345678|invalid retired archive/);
 }
 for(const field of ['hr','staff','staffSummary','driverReports','driverWeekly','hrReports','hrWeekly','staffReports','managementWeekly','managementMonthly'])
  assert.equal(Object.hasOwn(result.data,field),false,field);
 assert.deepEqual([...sb.files.entries()].sort(),Object.entries(files).sort());
 assert.equal(sb.calls.length,0);
 const missing=sandbox('leadership-dashboard.js',{files:{'data/hr-probation.json':'invalid'}});
 assert.throws(()=>missing.run('loadAll()'),/Discord Driver membership source not established/);
 assert.equal(missing.calls.length,0);
});
