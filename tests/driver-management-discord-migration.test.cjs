'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {decodeState,statusOfLeave,planLegacyLeaveMigration,partitionDriverMembership,previewMigration}=require('../driver-management-discord-migration');
const {currentDrivers,DRIVER_ROLE_ID}=require('../driver-welcome-register-review');
const now=Date.parse('2026-12-23T12:00:00Z');
const D1='123456789012345678',D2='123456789012345679';
const records=(rows)=>new Map(rows.map(([id,tmp])=>[id,{userId:id,platformIds:{truckersmp:tmp}}]));
const leave=(id,tmpId,startAt='2026-12-22T00:00:00Z',endAt='2026-12-24T00:00:00Z',closedAt=null)=>({id,tmpId,startAt,endAt,closedAt});
const loa=leaves=>({version:1,lastProcessedMessageId:'123456789012345680',leaves});
test('migration considers only active/scheduled leaves, preserves identity and never mutates old data',()=>{
 const old=loa([leave('active',123),leave('scheduled',456,'2026-12-24T00:00:00Z','2026-12-25T00:00:00Z'),
 leave('ended',789,'2026-11-30T00:00:00Z','2026-12-01T00:00:00Z')]);
 const before=JSON.stringify(old);
 const p=planLegacyLeaveMigration(old,records([[D1,'123'],[D2,'456']]),now);
 assert.deepEqual(p.counts,{total:3,active:1,scheduled:1,ended:1,exactExistingRecord:2,held:0});
 assert.deepEqual(p.transferable,[{leaveId:'active',discordId:D1,status:'active'},{leaveId:'scheduled',discordId:D2,status:'scheduled'}]);
 assert.equal(JSON.stringify(old),before);
});
test('unmapped, ambiguous and overlapping approved leave block automatic migration',()=>{
 const old=loa([leave('one',123),leave('two',456),leave('three',789),leave('four',789)]);
 const p=planLegacyLeaveMigration(old,records([[D1,'123'],[D2,'123']]),now);
 assert.equal(p.held.length,4);assert.equal(p.transferable.length,0);
 const duplicate=planLegacyLeaveMigration(loa([leave('one',123),leave('two',123)]),records([[D1,'123']]),now);
 assert.deepEqual(duplicate.held,['one','two']);assert.equal(duplicate.transferable.length,0);
});
test('a closed future leave stays ended, invalid date or duplicate identity fails closed',()=>{
 assert.equal(statusOfLeave(leave('x',123,'2026-12-24T00:00:00Z','2026-12-25T00:00:00Z','2026-12-22T00:00:00Z'),now),'ended');
 assert.throws(()=>statusOfLeave(leave('x',123,'bad'),now),/legacy-leave-date-invalid/);
 assert.throws(()=>planLegacyLeaveMigration(loa([leave('same',123),leave('same',123)]),records([]),now),/legacy-loa-state-invalid/);
});
test('decrypt only authenticated existing state, failed authentication never contacts Discord',async()=>{
 const secret='x'.repeat(40),domain='kings-driver-management-v1';
 const iv=crypto.randomBytes(12),key=crypto.createHash('sha256').update(domain+'\0').update(secret).digest();
 const cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
 const content={version:3,drivers:[]};
 const data=Buffer.concat([cipher.update(JSON.stringify(content)),cipher.final()]);
 const container={encrypted:true,algorithm:'aes-256-gcm',iv:iv.toString('base64'),authTag:cipher.getAuthTag().toString('base64'),ciphertext:data.toString('base64')};
 assert.deepEqual(decodeState(container,secret,domain),content);
 assert.throws(()=>decodeState(container,'z'.repeat(40),domain),/encrypted-state-invalid/);
 let calls=0;
 await assert.rejects(previewMigration({token:'test',secret,managementContainer:container,loaContainer:null,
   transport:async()=>{calls++;throw Error('network');},now:new Date(now)}),/encrypted-state-invalid/);
 assert.equal(calls,0);
});
test('existing workflow has one membership-only writer, no leave persistence or receipt processing',()=>{
 const yaml=fs.readFileSync(path.join(__dirname,'../.github/workflows/driver-management.yml'),'utf8');
 assert.match(yaml,/node driver-management-discord\.js/);
 assert.doesNotMatch(yaml,/driver-loa\.js|data\/driver-loa\.json|KINGS_DISCORD_MANAGEMENT_MODE: deliver/);
 assert.match(yaml,/Persist protected Driver membership and aggregate summary[\s\S]*git-safe-push\.sh main/);
 assert.equal((yaml.match(/schedule:/g)||[]).length,1);
});

test('Management and register use one authoritative Driver/Trial membership partition',()=>{
 const trialRole='123456789012345690';
 const roles=[{id:DRIVER_ROLE_ID,name:'| Kings Driver'},{id:trialRole,name:'Kings Trial'}];
 const active={user:{id:D1},roles:[DRIVER_ROLE_ID,trialRole]};
 const trial={user:{id:D2},roles:[trialRole]};
 const former={user:{id:'123456789012345680'},roles:[]};
 const bot={user:{id:'123456789012345681',bot:true},roles:[DRIVER_ROLE_ID]};
 const active2={user:{id:'123456789012345682'},roles:[DRIVER_ROLE_ID]};
 const members=[active2,trial,bot,former,active];
 const before=JSON.stringify(members);
 const scope=partitionDriverMembership(roles,members);
 assert.deepEqual(scope.current,[active2,active]);
 assert.deepEqual(scope.trials,[trial]);
 assert.deepEqual(currentDrivers(roles,members,{requireTrial:true}),[
   {discordId:D1,role:'Driver'},{discordId:D2,role:'Trial'},{discordId:active2.user.id,role:'Driver'}
 ]);
 assert.equal(JSON.stringify(members),before);
 // The verified role source rejects missing/ambiguous roles and invalid rosters.
 assert.throws(()=>partitionDriverMembership(roles.slice(0,1),members),/Trial role unavailable/);
 assert.throws(()=>partitionDriverMembership([...roles,{id:'123456789012345691',name:'Kings Trial'}],members),/Ambiguous Kings Trial/);
 assert.throws(()=>partitionDriverMembership(roles,[active,active]),/Duplicate Kings Discord/);
 assert.throws(()=>partitionDriverMembership(roles,[active,{user:{id:'invalid'},roles:[]}]),/Incomplete Kings Discord/);
 assert.throws(()=>partitionDriverMembership(roles,[trial,former,bot]),/discord-driver-roster-empty/);
 assert.deepEqual(currentDrivers(roles.slice(0,1),[active]),[{discordId:D1,role:'Driver'}],
   'Welcome review compatibility when Trial is absent is preserved');
});
