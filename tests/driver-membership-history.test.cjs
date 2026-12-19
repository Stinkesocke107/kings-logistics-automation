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

const {applyMembershipBatch}=require('../driver-membership-history');
test('complete batch sorts transitions and keeps original date and every event',()=>{
 const state={history:seedMembershipHistory(new Map(),new Map([[user,new Date('2024-01-01')]])),cursor:null};
 const add=event('1300000000000000010','$add');
 const remove=event('1300000000000000020','$remove');
 const back=event('1300000000000000030','$add');
 const batch=applyMembershipBatch(state,{entries:[back,add,remove],complete:true,roleId:role});
 assert.deepEqual(batch.history.get(user).events.map(e=>[e.id,e.active]),[[add.id,true],[remove.id,false],[back.id,true]]);
 assert.equal(batch.history.get(user).active,true);
 assert.equal(batch.history.get(user).firstJoinedAt,'2024-01-01T00:00:00.000Z');
 assert.equal(batch.cursor,back.id);
 assert.equal(state.history.get(user).events,undefined);
 assert.equal(state.cursor,null);
});
test('batch advances checkpoint for unrelated role updates without creating history',()=>{
 const unrelated={...event('1300000000000000010','$add'),changes:[{key:'$add',new_value:[{id:'100000000000000004'}]}]};
 const state={history:new Map(),cursor:null};
 const batch=applyMembershipBatch(state,{entries:[unrelated],complete:true,roleId:role});
 assert.equal(batch.history.size,0);
 assert.equal(batch.cursor,unrelated.id);
 assert.deepEqual(applyMembershipBatch(batch,{entries:[],complete:true,roleId:role}),batch);
});
test('incomplete, duplicate, overlapping or future batches fail without modifying state',()=>{
 const add=event('1300000000000000010','$add');
 const state={history:new Map(),cursor:null};
 const data={entries:[add],complete:true,roleId:role};
 assert.throws(()=>applyMembershipBatch(state,{...data,complete:false}),/Verified/);
 assert.throws(()=>applyMembershipBatch(state,{...data,entries:[add,add]}),/overlapping/);
 assert.throws(()=>applyMembershipBatch(state,{...data,now:new Date('2020-01-01')}),/overlapping/);
 const next=applyMembershipBatch(state,data);
 assert.throws(()=>applyMembershipBatch(next,data),/overlapping/);
 assert.equal(state.history.size,0);
 assert.equal(state.cursor,null);
});
test('invalid later event aborts a batch without partial history or cursor update',()=>{
 const state={history:new Map(),cursor:null};
 const add=event('1300000000000000010','$add');
 const invalid={...event('1300000000000000020','$remove'),changes:null};
 assert.throws(()=>applyMembershipBatch(state,{entries:[add,invalid],complete:true,roleId:role}),/Invalid membership event/);
 assert.equal(state.history.size,0);
 assert.equal(state.cursor,null);
});
