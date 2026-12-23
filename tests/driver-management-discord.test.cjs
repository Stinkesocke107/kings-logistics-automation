'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {SOURCE,encrypt,migrate,parseId,dateAt,commandResult,project,processCommands}=require('../driver-management-discord');
const {decodeState}=require('../driver-management-discord-migration');
const now=new Date('2026-12-23T12:00:00Z'),D='123456789012345678',H='123456789012345679',CMD='123456789012345680',CHANNEL='1551675577226887229';
const oldManagement={version:3,drivers:[{tmpId:123,current:true,joinDate:'2020-01-01'}]};
const oldLoa={version:1,lastProcessedMessageId:'123456789012345677',leaves:[]};
test('cutover preserves full prior encrypted history and never promotes VTC data to current Discord data',()=>{
 const original=JSON.stringify([oldManagement,oldLoa]);
 const next=migrate(oldManagement,oldLoa,new Map(),now);
 assert.equal(next.migrated,true);
 assert.deepEqual(next.management.legacyArchive,oldManagement);
 assert.deepEqual(next.loa.legacyArchive,oldLoa);
 assert.deepEqual(next.management.drivers,[]);
 assert.equal(next.loa.lastProcessedMessageId,oldLoa.lastProcessedMessageId);
 assert.equal(JSON.stringify([oldManagement,oldLoa]),original);
 const secret='x'.repeat(40),payload=encrypt(next.management,secret,'kings-driver-management-v1',4);
 assert.deepEqual(decodeState(payload,secret,'kings-driver-management-v1'),next.management);
 assert.ok(!JSON.stringify(payload).includes('tmpId'));
 assert.equal(migrate(next.management,next.loa,new Map(),now).migrated,false);
});
test('unresolved open historical leave blocks cutover rather than disappearing',()=>{
 const old={...oldLoa,leaves:[{id:'one',tmpId:123,startAt:'2026-12-22T00:00:00Z',endAt:'2026-12-24T00:00:00Z',closedAt:null}]};
 assert.throws(()=>migrate(oldManagement,old,new Map(),now),/human review/);
 const n=migrate(oldManagement,old,new Map([[D,{userId:D,platformIds:{truckersmp:'123'}}]]),now);
 assert.deepEqual(n.loa.legacyArchive,old);
 assert.equal(n.loa.leaves[0].discordId,D);assert.equal(n.loa.leaves[0].tmpId,undefined);
});
test('Discord ID and mention only; dates strict; LOA commands affect only authorized leaves',()=>{
 assert.equal(parseId(D),D);assert.equal(parseId('<@!'+D+'>'),D);assert.equal(parseId('123'),null);
 assert.equal(dateAt('2026-02-29'),null);
 const n=migrate(oldManagement,oldLoa,new Map(),now);
 const action=content=>commandResult({message:{id:CMD,author:{id:H},content},loa:n.loa,activeIds:new Set([D]),now});
 assert.match(action('!loa add 123 2026-12-24'),/not a platform/);
 assert.match(action('!loa add '+D+' 2026-12-24'),/recorded/);
 assert.equal(n.loa.leaves[0].discordId,D);assert.match(action('!loa add '+D+' 2026-12-24'),/already exists/);
 assert.match(action('!loa remove '+D),/ended/);
 assert.equal(n.loa.leaves[0].closedAt,now.toISOString());
});
test('actual Discord role roster plus protected original dates determines current counts without guessed join dates',()=>{
 const n=migrate(oldManagement,oldLoa,new Map(),now);
 const scope={current:[{user:{id:D}},{user:{id:H}}],trials:[],register:{records:new Map([[D,new Date('2023-01-01T00:00:00Z')]])}};
 const s=project(n.management,n.loa,scope,now);
 assert.equal(s.source,SOURCE);assert.equal(s.currentDrivers,2);assert.equal(s.unregisteredDrivers,1);
 assert.equal(n.management.drivers.find(d=>d.discordId===H).joinDate,null);
 assert.equal(s.onlineNow,null);assert.equal(s.activity.info7Days,undefined);
 assert.ok(!JSON.stringify(s).includes(D));assert.ok(!JSON.stringify(s).includes('tmpId'));
});
test('private command cursor rejects edited, unauthorized and bot commands, leaves durable receipt for real authorized command',async()=>{
 const n=migrate(oldManagement,oldLoa,new Map(),now);
 const command={id:CMD,channel_id:CHANNEL,author:{id:H},content:'!loa add '+D+' 2026-12-24',edited_timestamp:null};
 const unauthorized={...command,id:'123456789012345681',author:{id:D}};
 const edited={...command,id:'123456789012345682',edited_timestamp:now.toISOString()};
 const bot={...command,id:'123456789012345683',author:{id:H,bot:true}};
 const count=await processCommands({get:async()=>[bot,edited,unauthorized,command],
   command:{authorizedIds:[H]},current:[{user:{id:D}}]},n.loa,now);
 assert.equal(count,1);assert.equal(n.loa.leaves.length,1);assert.equal(n.loa.pending[0].commandId,CMD);
 assert.equal(n.loa.lastProcessedMessageId,bot.id);
});

test('Driver and HR dashboards use only fresh verified Discord counts after cutover',()=>{
 const {sandbox}=require('./sandbox.cjs');
 const n=migrate(oldManagement,oldLoa,new Map(),now);
 const scope={current:[{user:{id:D}}],trials:[],register:{records:new Map([[D,new Date('2023-01-01T00:00:00Z')]])}};
 const summary=project(n.management,n.loa,scope,now);
 const data={driver:n.management,loa:n.loa,driverSummary:summary,
   driverLoyaltySummary:null,driverWeekly:{publishedWeeks:[]},driverReports:{monthlyReports:[]},hrWeekly:{publishedWeeks:[]},hrReports:{monthlyReports:[]}};
 const sb=sandbox('leadership-dashboard.js');
 for(const name of ['buildDriver','buildHr']){
   const view=JSON.stringify(sb.run(name+'('+JSON.stringify(data)+','+now.getTime()+')'));
   assert.match(view,/Discord Kings Drivers \*\*1\*\*/);
   assert.doesNotMatch(view,/VTC Drivers|First 7d \(VTC|Activity: Active/);
   const stale=JSON.stringify(sb.run(name+'('+JSON.stringify(data)+','+(now.getTime()+4*3600000)+')'));
   assert.match(stale,/Discord Driver Management source not fresh and verified/);
 }
});
