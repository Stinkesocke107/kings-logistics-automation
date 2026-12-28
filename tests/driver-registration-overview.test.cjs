'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {TITLE,buildRegistrationEmbed,publishRegistrationOverview,consolidatedRegistration,isRegistrationOverviewCandidate,canonicalRegistrationMatches,retireRegistrationOverview}=require('../driver-registration-overview');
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

const LIVE_CHANNEL='1551675577226887229',CANONICAL='100000000000000010',LEGACY='100000000000000011',HISTORICAL='100000000000000012';
const membership={totalRecords:79,currentDrivers:74,activeRegistered:74,missingActive:0,withoutDriverRole:5,stillOnGuild:3,notOnGuild:2,currentTrialOnly:2,registeredTrialOnly:1,unregisteredTrialOnly:1,stillOnGuildWithoutDriverOrTrial:2};
const audited={...daily,membership};
function retirementFixture({alterOld,alterCanonical,secondCandidate=false,failDelete=false,missing=false,alterLast=false}={}){
 const observed=now.getTime()-60000,comparison={version:1,source:'discord-private-register-comparison',observedAt:new Date(observed).toISOString(),counts:membership};
 const view={drivers:74,trials:2,registered:74,missing:0,at:observed};
 const canonical={id:CANONICAL,channel_id:LIVE_CHANNEL,author:{id:BOT},content:'',embeds:[{
  title:'🚛 Kings Driver Leadership Dashboard',color:0x182dff,footer:{text:'Kings Logistics • Driver Leadership • Advisory only'},timestamp:new Date(observed+1000).toISOString(),
  fields:[{name:'🔵 Current Drivers',value:'Discord Kings Drivers **74** • Trials **2** • Original records **74/74**\nSource <t:'+Math.floor(observed/1000)+':R>.'},{name:'🎯 Register Review',value:consolidatedRegistration(comparison,view)}]
 }]};
 if(alterCanonical)alterCanonical(canonical);
 const legacy={id:LEGACY,channel_id:LIVE_CHANNEL,author:{id:BOT},content:'',attachments:[],components:[],embeds:[buildRegistrationEmbed(audited,null,earlier)]};
 if(alterOld)alterOld(legacy);
 const historical={id:HISTORICAL,channel_id:LIVE_CHANNEL,author:{id:BOT},content:'historical text',embeds:[]};
 const messages=new Map([[CANONICAL,canonical],[HISTORICAL,historical]]);
 if(!missing)messages.set(LEGACY,legacy);
 if(secondCandidate)messages.set('100000000000000013',{...legacy,id:'100000000000000013'});
 const actions=[];
 const transport=async(url,o)=>{
  const path=new URL(url).pathname,id=path.split('/').at(-1);actions.push([o.method,id]);
  if(path.endsWith('/users/@me'))return new Response(JSON.stringify({id:BOT}));
  if(o.method==='GET'&&id==='messages')return new Response(JSON.stringify([...messages.values()].sort((a,b)=>a.id>b.id?-1:1)));
  if(o.method==='DELETE'){
   assert.equal(id,LEGACY);
   if(!failDelete)messages.delete(id);
   return new Response(null,{status:204});
  }
  if(messages.has(id)){
   const m=messages.get(id);
   return new Response(JSON.stringify(alterLast&&id===LEGACY?{...m,content:'changed'}:m));
  }
  return new Response(JSON.stringify({code:10008}),{status:404});
 };
 return {actions,messages,transport,canonical};
}
const retirementArgs={token:'test-only',channelId:LIVE_CHANNEL,canonicalId:CANONICAL,result:audited,now:now.getTime()};
test('exact canonical field and current independent register audit permit only a single redundant registration deletion',async()=>{
 const f=retirementFixture();
 assert.equal(canonicalRegistrationMatches(f.canonical,CANONICAL,BOT,audited,now.getTime()),true);
 const result=await retireRegistrationOverview({...retirementArgs,transport:f.transport});
 assert.deepEqual(result,{status:'removed',removed:1});
 assert.deepEqual(f.actions.filter(a=>a[0]!=='GET'),[['DELETE',LEGACY]]);
 assert.equal(f.messages.has(CANONICAL),true);assert.equal(f.messages.has(HISTORICAL),true);
 assert.equal((await retireRegistrationOverview({...retirementArgs,transport:f.transport})).status,'already-absent');
 assert.equal(f.actions.filter(a=>a[0]!=='GET').length,1);
});
test('retirement never edits, creates or deletes on stale, mismatched, foreign or ambiguous evidence',async()=>{
 const variants=[
  {alterCanonical:m=>m.embeds[0].fields[1].value='Unavailable'},
  {alterCanonical:m=>m.embeds[0].timestamp='2026-01-01T00:00:00Z'},
  {alterOld:m=>m.author.id=H},{alterOld:m=>m.content='other'},
  {alterOld:m=>m.embeds[0].fields[2].value+=' other'},
  {secondCandidate:true},{alterLast:true}
 ];
 for(const opts of variants){
  const f=retirementFixture(opts);
  const r=await retireRegistrationOverview({...retirementArgs,transport:f.transport});
  assert.match(r.status,/^deferred-/);
  assert.ok(f.actions.every(a=>a[0]==='GET'));
 }
 const f=retirementFixture({missing:true,alterCanonical:m=>m.embeds[0].fields[1].value='Unavailable'});
 assert.equal((await retireRegistrationOverview({...retirementArgs,transport:f.transport})).status,'deferred-canonical-readback');
 assert.ok(f.actions.every(a=>a[0]==='GET'));
});
test('unverified source never deletes; ambiguous delete response is not repeated',async()=>{
 const f=retirementFixture();
 assert.equal((await retireRegistrationOverview({...retirementArgs,result:{type:'audit-diagnostics'},transport:f.transport})).status,'deferred-unverified-source');
 assert.deepEqual(f.actions,[]);
 const uncertain=retirementFixture({failDelete:true});
 await assert.rejects(retireRegistrationOverview({...retirementArgs,transport:uncertain.transport}),/not confirmed/);
 assert.equal(uncertain.actions.filter(a=>a[0]==='DELETE').length,1);
});
