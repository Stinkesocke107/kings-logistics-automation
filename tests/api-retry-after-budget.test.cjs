'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {sandbox}=require('./sandbox.cjs');
const isolated=(fetch)=>sandbox('system-monitoring.js',{fetch});
test('provider Retry-After retains full seconds and never clamps a configured wait',()=>{
 const s=isolated();
 assert.equal(s.run("require('./api-resilience').parseRetryAfter('60')"),60000);
 assert.equal(s.run("require('./api-resilience').parseRetryAfter('0.5')"),500);
 assert.equal(s.run("require('./api-resilience').parseRetryAfter(' ')"),null);
 assert.equal(s.run("require('./api-resilience').parseRetryAfter('-1')"),null);
 assert.equal(s.run("require('./api-resilience').retryDelay(1,60000)"),null);
 assert.equal(s.run("require('./api-resilience').retryDelay(1,500)"),500);
});
test('Discord 429 body longer than header prevents an early GET or POST retry',async()=>{
 for(const method of ['GET','POST']){
  const s=isolated(async()=>new Response(JSON.stringify({retry_after:120,message:'PRIVATE'}),{status:429,headers:{'retry-after':'0'}}));
  await assert.rejects(s.run(`require('./api-resilience').resilientFetch('https://discord.com/api/v10/test',{label:'safe-${method}',fetchOptions:{method:'${method}'}})`),/HTTP 429/);
  assert.equal(s.calls.length,1);
  const health=[...s.files.values()].join('\n');assert.ok(!health.includes('PRIVATE'));
 }
});
test('unspecified Discord rate limit defers; a short explicit retry may recover',async()=>{
 const unknown=isolated(async()=>new Response('{}',{status:429}));
 await assert.rejects(unknown.run("require('./api-resilience').resilientFetch('https://discord.com/api/v10/test',{label:'unknown'})"),/HTTP 429/);
 assert.equal(unknown.calls.length,1);
 let hits=0;const short=isolated(async()=>++hits===1?new Response('{"retry_after":0}',{status:429}):new Response('{}',{status:200}));
 await short.run("require('./api-resilience').resilientFetch('https://discord.com/api/v10/test',{label:'short'})");
 assert.equal(hits,2);
});
test('non-Discord explicit long Retry-After also defers within existing budget',async()=>{
 const s=isolated(async()=>new Response('{}',{status:503,headers:{'retry-after':'120'}}));
 await assert.rejects(s.run("require('./api-resilience').resilientFetch('https://invalid.test',{label:'long'})"),/HTTP 503/);
 assert.equal(s.calls.length,1);
});
test('tracked caller-owned retry operations maintain real health and circuit without extra replay',async()=>{
 const s=isolated();
 await assert.rejects(s.run("require('./api-resilience').trackApiOperation('observed',async()=>{throw Error('Discord GET rate limit deferred; source unverified.');})"),/deferred/);
 assert.ok([...s.files.values()].some(v=>String(v).includes('degraded')));
 const result=await s.run("require('./api-resilience').trackApiOperation('observed',async()=>42)");
 assert.equal(result,42);assert.ok([...s.files.values()].some(v=>String(v).includes('healthy')));
 assert.equal(s.calls.length,0);
});
