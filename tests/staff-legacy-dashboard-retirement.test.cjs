'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {retire,GUILD,CHANNEL,OLD,CURRENT,AUTHORIZATION,OLD_TITLE,CURRENT_TITLE}=require('../staff-legacy-dashboard-retirement');
const {CONTRACTS}=require('../discord-leadership-content-audit');
const BOT='999999999999999999',other='888888888888888888';
function setup({oldOverride={},currentOverride={},legacyOverride={},canonicalOverride={},absent=false,deleteFailure=false,keepOld=false}={}){
 const now=Date.now(),at=new Date(now-1000).toISOString(),stamp=Math.floor(Date.parse(at)/1000);
 const def=CONTRACTS.find(x=>x.key==='staff');
 const fields=def.fields.map(name=>({name,value:name==='Total unique Staff hierarchy members'?'**12**':
   name==='Staff statistics (UTC)'?'Observed source\nSource: <t:'+stamp+':R> UTC.':'known value'}));
 const current={id:CURRENT,channel_id:CHANNEL,author:{id:BOT},embeds:[{title:CURRENT_TITLE,color:0x182dff,description:def.description.join('. '),fields,
   footer:{text:def.footer},timestamp:at}],...currentOverride};
 const old={id:OLD,channel_id:CHANNEL,author:{id:BOT},embeds:[{title:OLD_TITLE}],attachments:[],content:'',...oldOverride};
 const legacy={messageIds:{staff:OLD},...legacyOverride};
 const canonical={version:1,channelId:CHANNEL,messageId:CURRENT,totalStaff:12,updatedAt:at,
   staffStatisticsObservation:{status:'matched',observedAt:at},...canonicalOverride};
 const calls=[];let gone=absent;
 const request=async(method,route)=>{
  calls.push([method,route]);
  if(method==='GET'&&route==='/users/@me')return {status:200,body:{id:BOT,bot:true}};
  if(method==='GET'&&route==='/channels/'+CHANNEL)return {status:200,body:{id:CHANNEL,guild_id:GUILD,type:0}};
  if(method==='GET'&&route.endsWith('/'+CURRENT))return {status:200,body:current};
  if(method==='GET'&&route.endsWith('/'+OLD))return gone?{status:404,body:{code:10008}}:{status:200,body:old};
  if(method==='DELETE'&&route==='/channels/'+CHANNEL+'/messages/'+OLD){
    if(!keepOld)gone=true;if(deleteFailure)throw Error('simulated transport failure');
    return {status:204,body:null};
  }
  throw Error('unexpected route');
 };
 return {run:approval=>retire({approval,request,legacy,canonical,now}),calls};
}
test('exact CEO-approved old message is deleted once, current full replacement GET-verified twice',async()=>{
 const x=setup(),result=await x.run(AUTHORIZATION);
 assert.deepEqual(result,{status:'removed',canonicalVerified:true,otherMessagesTouched:false});
 assert.deepEqual(x.calls.filter(c=>c[0]!=='GET'),[['DELETE','/channels/'+CHANNEL+'/messages/'+OLD]]);
 assert.equal(x.calls.filter(c=>c[0]==='GET'&&c[1].endsWith('/'+CURRENT)).length,2);
});
test('wrong approval, old ownership/content, stale or wrong replacement/pointer all refuse deletion',async()=>{
 for(const [opts,approval] of [[{},'not-authorized'],[{oldOverride:{author:{id:other}}},AUTHORIZATION],
  [{oldOverride:{attachments:[{id:other}]}},AUTHORIZATION],[{oldOverride:{webhook_id:other}},AUTHORIZATION],
  [{currentOverride:{author:{id:other}}},AUTHORIZATION],[{canonicalOverride:{updatedAt:'2020-01-01T00:00:00.000Z'}},AUTHORIZATION],
  [{legacyOverride:{messageIds:{staff:CURRENT}}},AUTHORIZATION],[{canonicalOverride:{staffStatisticsObservation:{status:'mismatch'}}},AUTHORIZATION]]){
   const x=setup(opts);await assert.rejects(x.run(approval));assert.ok(x.calls.every(c=>c[0]==='GET'));
 }
});
test('already absent old message is harmless and ambiguous mutation is reconciled without a duplicate',async()=>{
 const x=setup({absent:true});assert.equal((await x.run(AUTHORIZATION)).status,'already-absent');assert.ok(x.calls.every(c=>c[0]==='GET'));
 const y=setup({deleteFailure:true});assert.equal((await y.run(AUTHORIZATION)).status,'absence-reconciled');
 assert.equal(y.calls.filter(c=>c[0]==='DELETE').length,1);
 const z=setup({keepOld:true});await assert.rejects(z.run(AUTHORIZATION),/deletion not confirmed/);
 assert.equal(z.calls.filter(c=>c[0]==='DELETE').length,1);
});
test('one-time workflow gate only on explicit trusted main push after the canonical persistence step',()=>{
 const yaml=fs.readFileSync(path.join(__dirname,'../.github/workflows/staff-leadership-live-overview.yml'),'utf8');
 const gate=yaml.slice(yaml.indexOf('      - name: Retire only'));
 assert.match(gate,/github.event_name == 'push' && contains\(github.event.head_commit.message, '\[staff-legacy-retirement-2026-12-24\]'\)/);
 assert.ok(yaml.indexOf('Save message identifier safely')<yaml.indexOf('Retire only'));
 assert.doesNotMatch(gate,/workflow_dispatch|schedule:/);
});
