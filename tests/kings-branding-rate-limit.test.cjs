'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {discordResilientFetch,installDiscordBranding}=require('../kings-branding');
const {createDiscordGet}=require('../kings-discord-read');
const url='https://discord.com/api/v10/test';
const rate=(retry_after,header)=>new Response(JSON.stringify({retry_after,message:'private'}),{status:429,headers:header===undefined?{}:{'retry-after':String(header)}});
test('shared branded transport never cuts a long or unknown 429 wait short',async()=>{
 for(const [body,header] of [[120,0],[undefined,120],[undefined,undefined]]){
  let calls=0;
  const res=await discordResilientFetch(async()=>{calls++;return rate(body,header);},url,{method:'GET'});
  assert.equal(calls,1);assert.equal(res.status,429);assert.equal((await res.json()).message,'private');
 }
});
test('short explicit body retry stays bounded and does not retry an already aborted caller signal',async()=>{
 let calls=0;
 let res=await discordResilientFetch(async()=>++calls===1?rate(0):new Response('{}'),url,{method:'GET'});
 assert.equal(calls,2);assert.equal(res.status,200);
 const control=new AbortController();calls=0;
 res=await discordResilientFetch(async()=>{calls++;control.abort();return rate(0);},url,{method:'GET',signal:control.signal});
 assert.equal(calls,1);assert.equal(res.status,429);
 const timeout=new AbortController();calls=0;
 await assert.rejects(discordResilientFetch(async()=>{calls++;timeout.abort();throw new DOMException('aborted','AbortError');},url,{method:'GET',signal:timeout.signal}),/aborted/);
 assert.equal(calls,1);
});
test('bounded reader on branded transport has one retry, not nested retry loops',async()=>{
 const real=globalThis.fetch;let calls=0;const delays=[];
 try{
  globalThis.fetch=async(_url,init)=>{calls++;assert.equal(init[Symbol.for('kings.discord.get-once')],undefined);return rate(0);};
  installDiscordBranding();
  const get=createDiscordGet({token:'test',userAgent:'test',wait:async delay=>delays.push(delay)});
  await assert.rejects(get('/guilds/123/roles'),/deferred/);
  assert.equal(calls,2);assert.deepEqual(delays,[250]);
 }finally{globalThis.fetch=real;}
});
