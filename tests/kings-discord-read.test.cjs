'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createDiscordGet,discordRetryWait}=require('../kings-discord-read');
const ok=()=>new Response('{}',{status:200});
const limited=(seconds,header)=>new Response(JSON.stringify({retry_after:seconds}),{status:429,headers:header===undefined?{}:{'retry-after':String(header)}});
test('honors larger server-specified delay and serializes parallel callers',async()=>{
 let active=0,maximum=0;const calls=[],waits=[];
 const get=createDiscordGet({token:'synthetic',userAgent:'test',wait:async ms=>waits.push(ms),transport:async(url,opts)=>{
   assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');
   calls.push(url);maximum=Math.max(maximum,++active);await new Promise(r=>setImmediate(r));active--;
   return calls.length===1?limited(1.25,2):ok();
 }});
 await Promise.all([get('/guilds/123/roles'),get('/guilds/123/members')]);
 assert.equal(maximum,1);assert.deepEqual(waits,[2250]);assert.equal(calls.length,3);assert.equal(calls[0],calls[1]);
});
test('long, invalid and repeated 429 stop the entire reader without early retries',async()=>{
 for(const response of [()=>limited(60,30),()=>limited('unknown')]){
  let calls=0,waits=0;
  const get=createDiscordGet({token:'synthetic',userAgent:'test',wait:async()=>waits++,transport:async()=>{calls++;return response();}});
  const results=await Promise.allSettled([get('/guilds/123/roles'),get('/guilds/123/members')]);
  assert.ok(results.every(x=>x.status==='rejected'));assert.equal(calls,1);assert.equal(waits,0);
 }
 let calls=0,waits=0;const get=createDiscordGet({token:'synthetic',userAgent:'test',wait:async()=>waits++,transport:async()=>{calls++;return limited(1);}});
 await assert.rejects(get('/guilds/123/roles'),/deferred/);await assert.rejects(get('/guilds/123/members'),/deferred/);assert.equal(calls,2);assert.equal(waits,1);
});
test('permission errors do not retry and transient GET failure has one bounded retry',async()=>{
 let calls=0,waits=[];const get=createDiscordGet({token:'synthetic',userAgent:'test',wait:async n=>waits.push(n),transport:async()=>{calls++;return calls===1?new Response('{}',{status:503}):calls===2?ok():new Response('{}',{status:403});}});
 assert.deepEqual(await get('/channels/123'),{});await assert.rejects(get('/channels/123'),/403/);assert.deepEqual(waits,[1000]);assert.equal(calls,3);
 await assert.rejects(get('https://example.com'),/route invalid/);assert.equal(calls,3);
});
test('retry timing accepts fractional Discord seconds, never treats missing data as zero',async()=>{
 assert.equal(await discordRetryWait(limited(.5)),750);
 assert.equal(await discordRetryWait(limited(undefined)),null);
 assert.equal(await discordRetryWait(limited(0)),250);
});
test('health tracking records only the actual queued operation, not blocked follow-up requests',async()=>{
 let tracked=0,calls=0;
 const get=createDiscordGet({token:'synthetic',userAgent:'test',trackOperation:async op=>{tracked++;return op();},transport:async()=>{calls++;return limited(60);}});
 await Promise.allSettled([get('/guilds/123/roles'),get('/guilds/123/members')]);
 assert.equal(tracked,1);assert.equal(calls,1);
});
test('provider response parsing failures do not expose private content to health logs',async()=>{
 const get=createDiscordGet({token:'synthetic',userAgent:'test',transport:async()=>new Response('PRIVATE-RESPONSE',{status:200})});
 await assert.rejects(get('/guilds/123/roles'),e=>e.message==='Discord GET response invalid; source unverified.');
});
