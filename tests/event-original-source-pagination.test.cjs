'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {archivedThreads,combineThreads,threadMessages}=require('../event-original-source-pagination');
const F='1550619824005062697',T='1550619824005062698';
const msg=n=>({id:String(BigInt(T)+BigInt(n)),channel_id:T});
const thread=(n,at)=>({id:msg(n).id,parent_id:F,thread_metadata:{archive_timestamp:at}});
test('read all original messages and require the true starter',async()=>{
  const first=Array.from({length:100},(_,i)=>msg(105-i));
  const tail=Array.from({length:6},(_,i)=>msg(5-i));
  const urls=[];
  const actual=await threadMessages(async url=>{urls.push(url);return urls.length===1?first:tail;},T);
  assert.equal(actual.length,106);
  assert.ok(urls[1].includes('before='+first.at(-1).id));
  await assert.rejects(threadMessages(async()=>[msg(1)],T),/incomplete/);
  await assert.rejects(threadMessages(async()=>first,T),/incomplete/);
  await assert.rejects(threadMessages(async()=>first,T,1),/incomplete/);
  await assert.rejects(threadMessages(async()=>[msg(1),{...msg(0),channel_id:F}],T),/incomplete/);
});
test('archive cursor and active/archive duplicate checks fail closed',async()=>{
  const a=thread(1,'2026-11-02T00:00:00Z'),b=thread(2,'2026-11-01T00:00:00Z');
  let i=0;
  assert.deepEqual(await archivedThreads(async()=>++i===1?{threads:[a],has_more:true}:{threads:[b],has_more:false},F),[a,b]);
  await assert.rejects(archivedThreads(async()=>({threads:[a],has_more:true}),F),/incomplete/);
  await assert.rejects(archivedThreads(async()=>({threads:[],has_more:true}),F),/incomplete/);
  await assert.rejects(archivedThreads(async()=>({threads:[a],has_more:true}),F,1),/incomplete/);
  assert.throws(()=>combineThreads([a],[a],F),/incomplete/);
  assert.equal(combineThreads([a],[b],F).size,2);
});
