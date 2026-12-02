'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {parseDriverIdentityRecord,createPlatformIndex,addIdentityToIndex}=require('../driver-identity-register');
const {validateRegisterPage,authorizedRegisterMessage,loadRegister}=require('../driver-loyalty-register');
const {parseVtcJoinDate,parseRoster}=require('../kings-vtc-register-contract');
const {inspectRegisterMessages}=require('../driver-register-format-diagnostics');
const G='1114967437788577792',C='1572736232969084948',O='999000000000000001',B='999000000000000002',M='999000000000000003',R='999000000000000004';
const roles=[{id:R,name:'Management'}], members=[{user:{id:M,bot:false},roles:[R]}];
const channel={id:C,guild_id:G,type:0,name:'driver-loyalty-records',permission_overwrites:[{id:G,type:0,allow:'0',deny:'1024'},{id:R,type:0,allow:'1024',deny:'0'}]};
const entry=(id,tmp,haul)=>'id: '+id+'\ndatum: 1.1.2025\ntruckersmp_id: '+tmp+(haul?'\nhaulmp_id: '+haul:'');
const msg=(id,content,extra={})=>({id:String(id),content,author:{id:M},...extra});
const transport=pages=>async route=>{
 if(route==='/guilds/'+G+'/channels')return [channel];
 if(route==='/guilds/'+G)return {owner_id:O};
 if(route.startsWith('/channels/'+C+'/messages?'))return pages.shift();
 throw Error('Unexpected route');
};
test('private register rejects prototype fields rather than silently accepting unknown keys',()=>{
 assert.throws(()=>parseDriverIdentityRecord(entry('999000000000000010','42')+'\nconstructor: unexpected'),/Invalid Kings Driver identity record field/);
});
test('failed platform-index additions leave every existing mapping intact',()=>{
 const index=createPlatformIndex();
 addIdentityToIndex(index,parseDriverIdentityRecord(entry('999000000000000010','42','abc')));
 assert.throws(()=>addIdentityToIndex(index,parseDriverIdentityRecord(entry('999000000000000011','43','abc'))),/Duplicate haulmp/);
 assert.equal(index.truckersmp.has('43'),false);
});
test('register pages reject duplicate, reordered, overlarge and non-advancing IDs',()=>{
 assert.equal(validateRegisterPage([msg('900000000000000005','note'),msg('900000000000000004','note')]),'900000000000000004');
 for(const batch of [[msg('900000000000000004',''),msg('900000000000000004','')],[msg('900000000000000004',''),msg('900000000000000005','')],[msg('bad','')],Array.from({length:101},(_,i)=>msg(1000-i,''))])
   assert.throws(()=>validateRegisterPage(batch),/register message history/);
 assert.throws(()=>validateRegisterPage([msg('900000000000000004','')],'900000000000000004'),/overlapping/);
});
test('strict loader refuses overlapping second page even when it contains only non-record notes',async()=>{
 const first=Array.from({length:100},(_,i)=>msg(String(900000000000001000n-BigInt(i)),'note'));
 await assert.rejects(loadRegister(transport([first,[first.at(-1)]]),G,roles,members,B,{channelId:C}),/overlapping/);
});
test('bot or webhook messages never authorize a private register record even with owner identity',async()=>{
 const content=entry('999000000000000010','42');
 for(const m of [msg('900000000000000005',content,{author:{id:O,bot:true}}),msg('900000000000000005',content,{author:{id:M},webhook_id:'999000000000000020'})]){
  assert.equal(authorizedRegisterMessage(m,members,roles,O),false);
  await assert.rejects(loadRegister(transport([[m]]),G,roles,members,B,{channelId:C}),/non-Management/);
 }
});
test('diagnostics do not treat entries in a rejected batch as existing mappings',async()=>{
 const batch=[msg('900000000000000005',entry('999000000000000010','42','abc')),
 msg('900000000000000004',entry('999000000000000011','43','def')+'\n---\n'+entry('999000000000000012','44','abc')),
 msg('900000000000000003',entry('999000000000000011','43','def'))];
 const result=await inspectRegisterMessages(transport([batch]),roles,members,B);
 assert.equal(result.issues.length,1);assert.equal(result.validEntries,2);
});
test('VTC source rejects normalized invalid calendar dates and unsafe numeric account IDs',()=>{
 const now=new Date('2026-12-02T00:00:00Z');
 for(const s of ['2026-02-30','2026-04-31T12:00:00Z','2026-11-30T24:00:00Z','2026-11-30T12:60:00Z'])
  assert.throws(()=>parseVtcJoinDate(s,now),/Invalid/);
 assert.equal(parseVtcJoinDate('2024-02-29 12:00:00',now).toISOString(),'2024-02-29T12:00:00.000Z');
 assert.equal(parseVtcJoinDate('2026-11-30T23:00:00-03:00',now).toISOString(),'2026-12-01T02:00:00.000Z');
 assert.throws(()=>parseRoster({error:false,response:{members:[{user_id:Number.MAX_SAFE_INTEGER+2,joinDate:'2026-11-01'}]}},now),/Invalid or duplicate/);
});
