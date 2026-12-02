'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {fetchCompleteStaffGuildMembers,validateStaffGuildRoleReferences,currentStaffRoleSnapshot,HIERARCHY}=require('../kings-staff-role-source');
const {sandbox}=require('./sandbox.cjs');
const member=(n,roles=[],bot=false)=>({user:{id:String(300000000000000000n+BigInt(n)),bot},roles});
const roleList=HIERARCHY.map((name,i)=>({name,id:String(400000000000000000n+BigInt(i)),position:i}));
test('Staff pagination proves exhaustion even for an exactly full last page',async()=>{
  const seen=[];
  const a=member(1),b=member(2),c=member(3),d=member(4,[],true);
  const pages=[[b,a],[c,d],[]];
  const result=await fetchCompleteStaffGuildMembers(async(after,limit)=>{
    seen.push([after,limit]);return pages.shift();
  },{pageSize:2,maxPages:3});
  assert.deepEqual(seen,[[null,2],[b.user.id,2],[d.user.id,2]]);
  assert.deepEqual(result,[b,a,c,d]);
});
test('Staff pagination refuses a full last allowed page, repeated and backwards identities',async()=>{
  const a=member(1),b=member(2),c=member(3);
  for(const pages of [[[a,b],[c,member(4)]],[[a,b],[b]],[[b,c],[a]]]){
    await assert.rejects(fetchCompleteStaffGuildMembers(async()=>pages.shift(),{pageSize:2,maxPages:2}),/limit reached|duplicate|cursor/);
  }
});
test('Staff pagination refuses malformed, oversized, empty and bot-only rosters',async()=>{
  for(const page of [null,[member(1),member(2),member(3)],[{user:{},roles:[]}],[member(1,['bad'])],[member(1,[],true)],[]]){
    await assert.rejects(fetchCompleteStaffGuildMembers(async()=>page,{pageSize:2,maxPages:2}));
  }
});
test('Staff role references must be unique and point to roles in the current guild snapshot',()=>{
  const staff=roleList[4].id;
  const valid=[member(1,[staff]),member(2,[],true)];
  assert.doesNotThrow(()=>validateStaffGuildRoleReferences(valid,roleList));
  assert.equal(currentStaffRoleSnapshot(valid,roleList).uniqueStaffRoleHolders,1);
  assert.throws(()=>validateStaffGuildRoleReferences([member(1,[staff,staff])],roleList),/invalid roles/);
  assert.throws(()=>currentStaffRoleSnapshot([member(1,['499999999999999999'])],roleList),/unknown guild role/);
  assert.throws(()=>validateStaffGuildRoleReferences(valid,[...roleList,roleList[0]]),/duplicate role IDs/);
});
for(const [script,entry] of [['staff-discord-updates.js','listGuildMembers()'],['staff-leadership-live-overview.js','allMembers()']]){
  test(script+' refuses repeated Discord member pages before writes',async()=>{
    const page=Array.from({length:1000},(_,i)=>member(i+1));
    const s=sandbox(script,{fetch:async()=>new Response(JSON.stringify(page))});
    await assert.rejects(s.run(entry),/duplicate|cursor/);
    assert.equal(s.calls.length,2);
    assert.ok(s.calls.every(call=>call.options.method==='GET'));
    assert.equal(s.files.size,0);
  });
}
