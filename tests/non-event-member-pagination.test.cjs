'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {readCompleteGuildMembers}=require('../kings-discord-member-pagination');
const {sandbox}=require('./sandbox.cjs');
const G='1114967437788577792';
const member=(i,extra={})=>({user:{id:String(900000000000000000n+BigInt(i)),bot:false},roles:[],...extra});
const full=()=>Array.from({length:1000},(_,i)=>member(i+1));
test('complete Discord member scan reads a second page with the largest exact string ID',async()=>{
 const first=full().reverse(),calls=[];
 const result=await readCompleteGuildMembers(async route=>{
  calls.push(route);return calls.length===1?first:[member(1001)];
 },G);
 assert.equal(result.length,1001);assert.equal(calls.length,2);
 assert.match(calls[1],/after=900000000000001000/);
});
test('a full final page at safe limit is incomplete, never an accepted roster',async()=>{
 await assert.rejects(readCompleteGuildMembers(async()=>full(),G,{maxPages:1}),/pagination limit/);
});
test('repeated or overlapping member pages fail before any result is returned',async()=>{
 let i=0;
 await assert.rejects(readCompleteGuildMembers(async()=>++i===1?full():[member(999)],G),/duplicate member/);
});
test('malformed, duplicate, overlarge or unexpectedly empty first page fails closed',async()=>{
 for(const page of [[],[member(1),member(1)],[member(1,{roles:null})],[{user:{id:123},roles:[]}],Array.from({length:1001},(_,i)=>member(i+1))])
  await assert.rejects(readCompleteGuildMembers(async()=>page,G),/Discord guild member/);
});
test('a complete scan may end with an empty page after an exact multiple of 1000',async()=>{
 let i=0;const r=await readCompleteGuildMembers(async()=>++i===1?full():[],G);
 assert.equal(r.length,1000);assert.equal(i,2);
});
test('Driver Updates does not accept a partial roster and redacts private API payloads',async()=>{
 const s=sandbox('driver-updates.js',{fetch:async()=>new Response(JSON.stringify([member(1),member(1)]),{status:200})});
 await assert.rejects(s.run('listDiscordMembers()'),/duplicate member/);
 const err=sandbox('driver-updates.js',{fetch:async()=>new Response('PRIVATE_DRIVER_DATA',{status:403})});
 await assert.rejects(err.run('discordGet("/guilds/"+DISCORD_GUILD_ID+"/members")'),e=>e.message.includes('HTTP 403')&&!e.message.includes('PRIVATE_DRIVER_DATA'));
});
test('all five non-Event personnel sources use the bounded complete roster reader',()=>{
 for(const f of ['driver-updates.js','driver-loyalty-roles.js','driver-welcome-register-review.js','driver-tmp-vtc-register-review.js','hr-driver-decision-audit.js']){
  const s=fs.readFileSync(path.join(__dirname,'..',f),'utf8');
  assert.match(s,/require\('\.\/kings-discord-member-pagination'\)/);
  assert.match(s,/readCompleteGuildMembers\(/);
 }
});
