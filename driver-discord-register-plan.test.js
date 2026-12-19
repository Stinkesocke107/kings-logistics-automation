'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {planRegister}=require('./driver-discord-register-plan');
const a='100000000000000001', b='100000000000000002', c='100000000000000003', d='100000000000000004';
const base={activeIds:[a,b,c],previouslyActiveIds:[d],identities:new Map([[a,{}]]),verifiedJoinDates:new Map([[b,new Date('2025-01-01')]]),complete:true,historyVerified:true};
test('plans only verified missing records, retains existing, flags departures',()=>{
 const p=planRegister(base);
 assert.deepEqual(p.retain,[a]); assert.deepEqual(p.returned,[a]);
 assert.deepEqual(p.create.map(x=>x.userId),[b]); assert.deepEqual(p.review,[c]); assert.deepEqual(p.departed,[d]);
});
test('rejects incomplete or duplicate roster',()=>{
 assert.throws(()=>planRegister({...base,complete:false}));
 assert.throws(()=>planRegister({...base,activeIds:[a,a]}));
});
test('existing record prevents duplicate creation',()=>{
 const p=planRegister({...base,identities:new Map([[a,{}],[b,{}]])});
 assert.equal(p.create.length,0);
});

test('initial inventory never infers returns or departures',()=>{
 const p=planRegister({...base,historyVerified:false});
 assert.deepEqual(p.returned,[]); assert.deepEqual(p.departed,[]);
});
test('future or invalid dates require review',()=>{
 const p=planRegister({...base,verifiedJoinDates:new Map([[b,new Date('2999-01-01')]])});
 assert.deepEqual(p.review,[b,c]); assert.deepEqual(p.create,[]);
});

const {prepareRegisterMessages}=require('./driver-discord-register-plan');
test('prepares compatible records without optional platform IDs',()=>{
 const messages=prepareRegisterMessages(planRegister(base),base.identities);
 assert.deepEqual(messages,['discord_id: '+b+'\nkings_join_date: 1.1.2025']);
});
test('rejects stale plan when register already contains identity',()=>{
 assert.throws(()=>prepareRegisterMessages(planRegister(base),new Map([[b,{}]])));
});
