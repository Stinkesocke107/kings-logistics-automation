'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {extractRoleGrants}=require('./driver-discord-role-evidence');
const roleId='1204836048845410405', target_id='100000000000000001';
const date=new Date('2025-01-01T12:34:56Z');
const id=((BigInt(date.getTime())-1420070400000n)<<22n).toString();
const event={id,target_id,action_type:25,changes:[{key:'$add',new_value:[{id:roleId}]}]};
const base={entries:[event],roleId,complete:true};
test('uses actual role grant event time',()=>assert.equal(extractRoleGrants(base).get(target_id).toISOString(),date.toISOString()));
test('ignores removal and unrelated roles',()=>assert.equal(extractRoleGrants({...base,entries:[{...event,changes:[{key:'$remove',new_value:[{id:roleId}]}]}]}).size,0));
test('rejects incomplete or duplicate history',()=>{assert.throws(()=>extractRoleGrants({...base,complete:false}));assert.throws(()=>extractRoleGrants({...base,entries:[event,event]}));});

const {fetchRoleAuditWindow}=require('./driver-discord-role-evidence');
const guildId='100000000000000009';
test('fetches complete short audit page',async()=>{
 const result=await fetchRoleAuditWindow(async path=>{
  assert.match(path,/audit-logs\?action_type=25&limit=100/);
  return {audit_log_entries:[event]};
 },guildId,{since:new Date('2024-12-31')});
 assert.deepEqual(result,{entries:[event],complete:true});
});
test('rejects repeated pagination IDs',async()=>{
 await assert.rejects(fetchRoleAuditWindow(async()=>({audit_log_entries:[event,event]}),guildId,{since:new Date('2024-12-31')}));
});
test('rejects truncated audit window',async()=>{
 const batch=Array.from({length:100},(_,i)=>({...event,id:(BigInt(id)-BigInt(i)).toString()}));
 await assert.rejects(fetchRoleAuditWindow(async()=>({audit_log_entries:batch}),guildId,{since:new Date('2024-12-31'),maxPages:1}),/pagination limit/);
});

test('only verified first memberships produce new register entries',()=>{
 const {planFromAudit}=require('./driver-discord-role-evidence');
 const input={roster:{activeIds:[target_id],previouslyActiveIds:[],identities:new Map(),complete:true},audit:base,roleId};
 assert.equal(planFromAudit({...input,firstMembershipIds:new Set([target_id])}).create.length,1);
 assert.deepEqual(planFromAudit({...input,firstMembershipIds:new Set()}).review,[target_id]);
});
