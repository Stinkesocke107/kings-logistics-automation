'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {TITLE,buildRegistrationEmbed,publishRegistrationOverview}=require('../driver-registration-overview');
const now=new Date('2026-12-02T08:03:00.000Z');
const earlier=new Date('2026-11-21T01:21:00.000Z');
const daily={type:'audit-driver-only',counts:{currentDrivers:74,registered:74,missingRecords:0,platformLinksPresent:74}};
const full={type:'audit',counts:{...daily.counts,linkedVtc:74,missingTmp:0,notOnVtc:0,identityConflicts:0}};
const field=(e,n)=>e.fields.find(f=>f.name===n).value;
test('combined registration embed retains previous VTC observation without claiming a fresh check',()=>{
  const past={embeds:[buildRegistrationEmbed(full,null,earlier)]};
  const e=buildRegistrationEmbed(daily,past,now);
  assert.match(field(e,'Driver Registration'),/74\/74/);
  assert.match(field(e,'TruckersMP Verification'),/2026-11-21.*\nRegistered VTC links: \*\*74\/74\*\*/);
  assert.match(field(e,'TruckersMP Verification'),/Historical \/ refresh required/);
  assert.equal(field(e,'Last Registration Check'),now.toISOString());
});
test('daily registration never manufactures VTC verification and invalid counts fail closed',()=>{
  assert.match(field(buildRegistrationEmbed(daily,null,now),'TruckersMP Verification'),/Unavailable/);
  assert.throws(()=>buildRegistrationEmbed({...daily,counts:{...daily.counts,registered:73}},null,now),/Invalid registration/);
  assert.match(field(buildRegistrationEmbed({type:'audit-diagnostics',counts:{invalidMessages:2}},null,now),'Driver Registration'),/Unavailable/);
});
const BOT='100000000000000001',CHANNEL='100000000000000002',Q='100000000000000003',A='100000000000000004',H='100000000000000005';
const mk=(id,content,author=BOT)=>({id,author:{id:author},content,embeds:[]});
function fixture({badReadback=false,duplicate=false}={}){
  const messages=new Map([
    [Q,mk(Q,'👑 **Kings Driver Registration Queue | Summary**\nold')],
    [A,mk(A,'👑 **Kings Driver Register Audit | Summary**\nold')],
    [H,mk(H,'👑 **Kings Driver Register Audit | Summary**\nhuman','100000000000000099')]
  ]);
  if(duplicate){for(const id of [Q,A])messages.get(id).embeds=[buildRegistrationEmbed(full,null,earlier)];}
  const actions=[];let patched=false;
  const json=x=>new Response(JSON.stringify(x));
  const transport=async(url,o)=>{
    const p=new URL(url).pathname;const id=p.split('/').at(-1);actions.push([o.method,id]);
    if(p.endsWith('/users/@me'))return json({id:BOT});
    if(o.method==='GET'&&id==='messages')return json([...messages.values()]);
    if(o.method==='PATCH'){patched=true;const m={...messages.get(id),...JSON.parse(o.body)};messages.set(id,m);return json(m);}
    if(o.method==='GET'&&messages.has(id)){
      const m=messages.get(id);
      return json(badReadback&&patched&&id===Q?{...m,content:'wrong'}:m);
    }
    if(o.method==='DELETE'){messages.delete(id);return new Response(null,{status:204});}
    throw Error('Unexpected mocked operation');
  };
  return {messages,actions,transport};
}
test('migration edits existing queue ID and deletes only verified old bot summary after readback; next update same ID',async()=>{
  const f=fixture();const args={token:'test',channelId:CHANNEL,result:full,transport:f.transport,now};
  const first=await publishRegistrationOverview(args);
  assert.equal(first.messageId,Q);assert.equal(first.removed,1);
  assert.equal(f.messages.get(Q).embeds[0].title,TITLE);assert.equal(f.messages.get(Q).content,'');
  assert.equal(f.messages.has(A),false);assert.equal(f.messages.has(H),true);
  const again=await publishRegistrationOverview({...args,result:daily});
  assert.equal(again.messageId,Q);assert.equal(again.removed,0);
  assert.ok(f.actions.every(([method])=>method!=='POST'));
});
test('failed stored message verification never deletes either legacy summary',async()=>{
  const f=fixture({badReadback:true});
  await assert.rejects(publishRegistrationOverview({token:'test',channelId:CHANNEL,result:daily,transport:f.transport,now}),/did not match/);
  assert.equal(f.messages.has(A),true);assert.ok(f.actions.every(([m])=>m!=='DELETE'));
});
test('duplicate new overview refuses mutation',async()=>{
  const f=fixture({duplicate:true});
  await assert.rejects(publishRegistrationOverview({token:'test',channelId:CHANNEL,result:daily,transport:f.transport,now}),/Multiple/);
  assert.ok(f.actions.every(([m])=>m==='GET'));
});
