'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {applyMembershipEvent}=require('../driver-membership-history');
const role='1204836048845410405', user='100000000000000001';
const event=(id,key)=>({id,target_id:user,action_type:25,changes:[{key,new_value:[{id:role}]}]});
test('membership departure and return preserve original date',()=>{
 const h=new Map([[user,{active:true,firstJoinedAt:'2024-01-01'}]]);
 const left=applyMembershipEvent(h,event('1300000000000000010','$remove'),role);
 const back=applyMembershipEvent(left,event('1300000000000000020','$add'),role);
 assert.equal(left.get(user).active,false);
 assert.equal(back.get(user).active,true);
 assert.equal(back.get(user).firstJoinedAt,'2024-01-01');
 assert.equal(h.get(user).active,true);
});
test('membership replay cannot undo newer state',()=>{
 const e=event('1300000000000000020','$add');
 const h=applyMembershipEvent(new Map(),e,role);
 assert.equal(applyMembershipEvent(h,event('1300000000000000010','$remove'),role),h);
 assert.equal(h.get(user).firstJoinedAt,null);
});

const {seedMembershipHistory}=require('../driver-membership-history');
test('verified register seeds history without inventing active status',()=>{
 const original=new Map();
 const date=new Date('2024-01-01T00:00:00Z');
 const h=seedMembershipHistory(original,new Map([[user,date]]));
 assert.equal(h.get(user).firstJoinedAt,date.toISOString());
 assert.equal(h.get(user).active,undefined);
 assert.equal(original.size,0);
 const left=applyMembershipEvent(h,event('1300000000000000010','$remove'),role);
 assert.equal(left.get(user).firstJoinedAt,date.toISOString());
});
test('historical seed rejects conflicting or invalid dates',()=>{
 const h=seedMembershipHistory(new Map(),new Map([[user,new Date('2024-01-01')]]));
 assert.throws(()=>seedMembershipHistory(h,new Map([[user,new Date('2025-01-01')]])),/Conflicting/);
 assert.throws(()=>seedMembershipHistory(h,new Map([[user,new Date('invalid')]])),/Invalid/);
});
