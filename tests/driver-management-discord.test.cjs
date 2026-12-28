'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {SOURCE,encrypt,migrateMembership,projectMembership,runMembership}=require('../driver-management-discord');
const {decodeState}=require('../driver-management-discord-migration');
const now=new Date('2026-12-23T12:00:00Z'),D='123456789012345678',H='123456789012345679';
const secret='x'.repeat(40),domain='kings-driver-management-v1';
const old={version:3,drivers:[{tmpId:123,current:true,joinDate:'2020-01-01'}]};
const X='123456789012345680',Y='123456789012345681';
const driver={user:{id:D},roles:[]},trial={user:{id:H},roles:[]},former={user:{id:X},roles:[]};
const registrationRows=new Map([[D,new Date('2023-01-01T00:00:00Z')],[X,new Date('2024-01-01T00:00:00Z')],[Y,new Date('2023-02-01T00:00:00Z')]]);
const scope={current:[driver],trials:[trial],members:[driver,trial,former],register:{enabled:true,channelId:'1572736232969084948',records:registrationRows,identities:new Map([...registrationRows].map(([id])=>[id,{}]))}};
test('membership cutover preserves complete encrypted historical Driver state without LOA input',()=>{
 const before=JSON.stringify(old);
 const next=migrateMembership(old,now);
 assert.equal(next.migrated,true);
 assert.deepEqual(next.management.legacyArchive,old);
 assert.deepEqual(next.management.drivers,[]);
 assert.equal(JSON.stringify(old),before);
 const payload=encrypt(next.management,secret);
 assert.deepEqual(decodeState(payload,secret,domain),next.management);
 assert.ok(!JSON.stringify(payload).includes('tmpId'));
 assert.equal(migrateMembership(next.management,now).migrated,false);
 assert.throws(()=>migrateMembership({version:4,source:SOURCE,drivers:[]},now),/state invalid/);
});
test('Discord role roster and original register are the only Driver aggregates; leave placeholders are retired zeroes',()=>{
 const n=migrateMembership(old,now);
 const s=projectMembership(n.management,scope,now);
 assert.equal(s.source,SOURCE);assert.equal(s.currentDrivers,1);assert.equal(s.trialOnly,1);
 assert.equal(s.registeredKingsDates,1);assert.equal(s.unregisteredDrivers,0);
 assert.equal(s.loaRetired,true);
 assert.equal(s.activeLoa,0);assert.equal(s.scheduledLoa,0);
 assert.deepEqual(s.activity,{approvedLeave:0,unknown:1});
 assert.equal(s.onlineNow,null);
 assert.ok(!JSON.stringify(s).includes(D));assert.ok(!JSON.stringify(s).includes('tmpId'));
 assert.equal(n.management.registrationComparison.counts.totalRecords,3);
 assert.equal(n.management.registrationComparison.counts.withoutDriverRole,2);
 assert.equal(n.management.registrationComparison.counts.stillOnGuildWithoutDriverOrTrial,1);
 assert.equal(n.management.registrationComparison.counts.notOnGuild,1);
 assert.ok(!JSON.stringify(n.management.registrationComparison).includes(X));
 assert.equal(s.registrationComparison,undefined,'private counts must remain encrypted');
});
test('missing original date remains unknown; invalid duplicate and Trial overlap stop publication',()=>{
 const n=migrateMembership(old,now);
 const s=projectMembership(n.management,{...scope,register:{...scope.register,records:new Map(),identities:new Map()}},now);
 assert.equal(s.unregisteredDrivers,1);assert.equal(n.management.drivers[0].joinDate,null);
 assert.throws(()=>projectMembership(n.management,{...scope,trials:scope.current},now),/state invalid/);
});
test('production writer reads only management state, requests no command channel and never writes the archive',async()=>{
 const archive='original encrypted leave archive bytes';
 const files=new Map([['driver-management.json',encrypt(old,secret,domain,3)],['driver-loa.json',archive]]);
 const reads=[],writes=[];
 const read=name=>{reads.push(name);return files.get(name);};
 const write=(name,value)=>{writes.push(name);files.set(name,value);};
 const scopeReader=async(token,transport,options)=>{assert.deepEqual(options,{includeCommandScope:false});return scope;};
 const result=await runMembership({mode:'apply',token:'test-only',secret,read,write,scopeReader,now});
 assert.deepEqual(reads,['driver-management.json']);
 assert.deepEqual(writes,['driver-management.json','driver-management-summary.json']);
 assert.equal(files.get('driver-loa.json'),archive);
 assert.equal(result.loaArchiveWrites,0);assert.equal(result.stateWrites,2);
 reads.length=writes.length=0;
 const preview=await runMembership({mode:'preview',token:'test-only',secret,read,write,scopeReader,now});
 assert.equal(preview.stateWrites,0);assert.equal(writes.length,0);
 await assert.rejects(runMembership({mode:'deliver',token:'test-only',secret,read,write,scopeReader,now}),/state invalid/);
});
test('fixed Discord Driver and HR dashboards require no LOA state and advertise no leave commands',()=>{
 const {sandbox}=require('./sandbox.cjs');
 const n=migrateMembership(old,now);
 const summary=projectMembership(n.management,scope,now);
 const data={driver:n.management,driverSummary:summary,
   driverLoyaltySummary:null,driverWeekly:{publishedWeeks:[]},driverReports:{monthlyReports:[]},hrWeekly:{publishedWeeks:[]},hrReports:{monthlyReports:[]}};
 const sb=sandbox('leadership-dashboard.js');
 for(const name of ['buildDriver','buildHr']){
   const view=JSON.stringify(sb.run(name+'('+JSON.stringify(data)+','+now.getTime()+')'));
   assert.match(view,/Discord Kings Drivers \*\*1\*\*/);
   if(name==='buildDriver')assert.match(view,/Stored original records: \*\*3\*\*/);
   assert.doesNotMatch(view,/\bLOA\b|approved leave|!loa|VTC Drivers|Activity: Active/i);
   const stale=JSON.stringify(sb.run(name+'('+JSON.stringify(data)+','+(now.getTime()+4*3600000)+')'));
   assert.match(stale,/Discord Driver Management source not fresh and verified/);
 }
});
test('archived CLI is inert; the actual active Dashboard loader never opens leave data',async()=>{
 const {sandbox}=require('./sandbox.cjs');
 const archived=sandbox('driver-loa.js');
 await archived.run('main()');
 assert.equal(archived.calls.length,0);assert.equal(archived.files.size,0);
 const src=fs.readFileSync(path.join(__dirname,'../leadership-dashboard.js'),'utf8');
 assert.doesNotMatch(src,/driver-loa\.json|decryptFile\(FILES\.loa/);
 assert.doesNotMatch(fs.readFileSync(path.join(__dirname,'../driver-management-discord.js'),'utf8'),/readNewCommands|processCommands\(|method:\s*['"]POST|driver-loa\.json/);
});

test('legacy Driver/HR report entrypoints no longer open leave archives on Discord-only state',()=>{
 for(const file of ['driver-leadership-reports.js','driver-weekly-summary.js','hr-leadership-reports.js','hr-weekly-summary.js']){
   const src=fs.readFileSync(path.join(__dirname,'..',file),'utf8');
   const main=src.slice(src.lastIndexOf('async function '+(file==='hr-weekly-summary.js'?'createWeeklySummary()':'main()')));
   assert.ok(main.includes("source==='discord-kings-driver-role'"));
   assert.ok(main.indexOf("source==='discord-kings-driver-role'")<main.indexOf(file.startsWith('hr-')?'const loaState = loadEncrypted':'const loaState = readLoaState'));
   assert.match(main,/retired for Discord-only membership/);
 }
});

test('complete private roster and matching identities are required; no false historical zeros',()=>{
 const n=migrateMembership(old,now);
 assert.throws(()=>projectMembership(n.management,{...scope,members:undefined},now),/Complete private register/);
 assert.throws(()=>projectMembership(n.management,{...scope,register:{...scope.register,identities:new Map()}},now),/state invalid/);
});
