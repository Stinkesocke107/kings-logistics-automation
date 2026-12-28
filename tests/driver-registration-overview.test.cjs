'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {TITLE,buildRegistrationEmbed,publishRegistrationOverview,consolidatedRegistration,isRegistrationOverviewCandidate}=require('../driver-registration-overview');
const now=new Date('2026-12-02T08:03:00.000Z');
const earlier=new Date('2026-11-21T01:21:00.000Z');
const daily={type:'audit-driver-only',counts:{currentDrivers:74,registered:74,missingRecords:0,platformLinksPresent:74}};
const full={type:'audit',counts:{...daily.counts,linkedVtc:74,missingTmp:0,notOnVtc:0,identityConflicts:0}};
const field=(e,n)=>e.fields.find(f=>f.name===n).value;
test('Discord-only registration drops a prior external verification field without touching the original register',()=>{
  const past={embeds:[{title:TITLE,fields:[{name:'TruckersMP Verification',value:'Last checked: 2026-11-21'}]}]};
  const e=buildRegistrationEmbed(daily,past,now);
  assert.match(field(e,'Driver Registration'),/74\/74/);
  assert.doesNotMatch(JSON.stringify(e),/TruckersMP|VTC|platform ID|2026-11-21/i);
  assert.equal(field(e,'Last Registration Check'),now.toISOString());
});
test('Discord-only registration does not require platform counts and invalid counts fail closed',()=>{
  const {platformLinksPresent,...counts}=daily.counts;
  assert.match(field(buildRegistrationEmbed({...daily,counts},null,now),'Driver Registration'),/COMPLETE/);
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

test('current registered membership categories reconcile and only aggregates enter the existing embed',()=>{
 const membership={totalRecords:79,currentDrivers:74,activeRegistered:74,missingActive:0,
   withoutDriverRole:5,stillOnGuild:3,notOnGuild:2,currentTrialOnly:2,registeredTrialOnly:1,
   unregisteredTrialOnly:1,stillOnGuildWithoutDriverOrTrial:2};
 const result={...daily,membership};
 const value=field(buildRegistrationEmbed(result,null,now),'Driver Identity Register');
 assert.match(value,/Stored original records: \*\*79\*\*/);
 assert.match(value,/Trial \*\*1\*\*/);
 assert.match(value,/On Discord, no Driver\/Trial \*\*2\*\*/);
 assert.match(value,/Not in Discord roster \*\*2\*\*/);
 assert.match(value,/no confirmed departure date or return decision/);
 assert.match(value,/Keep original records/);
 assert.match(field(buildRegistrationEmbed(daily,null,now),'Driver Identity Register'),/Membership status: Unavailable/);
 assert.match(field(buildRegistrationEmbed({type:'audit-diagnostics',counts:{invalidMessages:1},membership},null,now),'Driver Identity Register'),/Unavailable/);
 assert.throws(()=>buildRegistrationEmbed({...result,membership:{...membership,notOnGuild:1}},null,now),/Invalid private membership comparison/);
});


test('consolidated field retains exact historical partition, coverage and source timing',()=>{
 const m={totalRecords:79,currentDrivers:74,activeRegistered:74,missingActive:0,withoutDriverRole:5,stillOnGuild:3,notOnGuild:2,currentTrialOnly:2,registeredTrialOnly:1,unregisteredTrialOnly:1,stillOnGuildWithoutDriverOrTrial:2};
 const v={drivers:74,registered:74,missing:0,trials:2,at:now.getTime()};
 const c={version:1,source:'discord-private-register-comparison',observedAt:now.toISOString(),counts:m};
 const rendered=consolidatedRegistration(c,v);
 assert.match(rendered,/Missing registrations \*\*0\*\* · Complete/);
 assert.match(rendered,/Stored original records: \*\*79\*\*/);
 assert.match(rendered,/On Discord, no Driver\/Trial \*\*2\*\*/);
 assert.match(rendered,/Not in Discord roster \*\*2\*\*/);
 for(const patch of [{observedAt:earlier.toISOString()},{counts:{...m,notOnGuild:1}},{counts:{...m,currentTrialOnly:1}},{source:'external-platform'}])assert.equal(consolidatedRegistration({...c,...patch},v),null);
});
test('only the exact registration overview shape is identifiable, not a title or a foreign message alone',()=>{
 const m={id:Q,channel_id:CHANNEL,author:{id:BOT},content:'',embeds:[buildRegistrationEmbed(daily,null,now)],attachments:[],components:[]};
 assert.equal(isRegistrationOverviewCandidate(m,BOT,CHANNEL),true);
 for(const patch of [{author:{id:H}},{channel_id:H},{content:'other'},{attachments:[{}]},{webhook_id:H},{embeds:[{...m.embeds[0],fields:m.embeds[0].fields.slice(0,3)}]}])assert.equal(isRegistrationOverviewCandidate({...m,...patch},BOT,CHANNEL),false);
});
