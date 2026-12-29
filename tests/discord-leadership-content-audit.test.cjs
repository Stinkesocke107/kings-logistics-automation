'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
process.env.DISCORD_BOT_TOKEN='isolated-test-token';
const {CONTRACTS,verifyEmbed,audit,stateIds}=require('../discord-leadership-content-audit');
const botId='1404524559214051499';
const ids=Object.fromEntries(CONTRACTS.map((c,i)=>[c.key,(1500000000000000000n+BigInt(i)).toString()]));
function msg(def,id=ids[def.key]){
 return {
  id,channel_id:def.channel,author:{id:botId},
  embeds:[{title:'👑 '+def.title,color:0x182dff,description:def.description.join('. '),
   fields:def.fields.map(name=>({name:'👑 '+name,value:'**verified testing value**'})),
   footer:{text:def.footer},timestamp:new Date().toISOString()}]
 };
}
test('all five CURRENT Leadership dashboards have distinct explicit policy contracts',()=>{
 assert.deepEqual(CONTRACTS.map(x=>x.key),['driver','hr','staff','event','management']);
 assert.equal(new Set(CONTRACTS.map(x=>x.channel)).size,5);
 for(const def of CONTRACTS)assert.equal(verifyEmbed(msg(def),def,botId,ids[def.key]),null);
});
test('current source qualification and sections cannot silently disappear',()=>{
 const def=CONTRACTS.find(x=>x.key==='management'),message=msg(def);
 message.embeds[0].description='Drivers and staff count are always the same';
 assert.equal(verifyEmbed(message,def,botId,ids.management),'dashboard-source-qualification-missing');
 message.embeds[0].description=def.description.join('. ');
 message.embeds[0].fields=[];
 assert.equal(verifyEmbed(message,def,botId,ids.management),'dashboard-required-fields-missing');
});
test('invalid timestamp or footer fails without making a missing dashboard look verified',()=>{
 const def=CONTRACTS[0],message=msg(def);
 message.embeds[0].footer.text='Foreign Publisher';
 assert.equal(verifyEmbed(message,def,botId,ids.driver),'dashboard-footer-unexpected');
 message.embeds[0].footer.text=def.footer;
 message.embeds[0].timestamp='n/a';
 assert.equal(verifyEmbed(message,def,botId,ids.driver),'dashboard-source-timestamp-invalid');
});
test('wrong message, channel or bot identity is unverified',()=>{
 const def=CONTRACTS[1],message=msg(def);
 assert.equal(verifyEmbed({...message,id:'1999999999999999999'},def,botId,ids.hr),'message-identity-unverified');
 assert.equal(verifyEmbed({...message,author:{id:'1999999999999999999'}},def,botId,ids.hr),'message-identity-unverified');
 assert.equal(verifyEmbed({...message,channel_id:'1999999999999999999'},def,botId,ids.hr),'message-identity-unverified');
});
test('read-only audit requests only the bot identity and exact five stored message IDs',async()=>{
 const calls=[];
 const transport=async(url,init)=>{
  calls.push({url,method:init.method});
  if(url.endsWith('/users/@me'))return new Response(JSON.stringify({id:botId}),{status:200});
  const def=CONTRACTS.find(d=>url.includes('/channels/'+d.channel+'/messages/'+ids[d.key]));
  return new Response(JSON.stringify(def?msg(def):{}),{status:def?200:404});
 };
 const results=await audit(transport,ids);
 assert.equal(results.length,5);
 assert.ok(results.every(r=>r.status==='VERIFIED'));
 assert.equal(calls.length,6);
 assert.ok(calls.every(c=>c.method==='GET'));
});
test('read errors and bot identity failure stay fail-closed; no repair attempts',async()=>{
 const calls=[];
 const unavailable=async(url,init)=>{
  calls.push(init.method);
  if(url.endsWith('/users/@me'))return new Response(JSON.stringify({id:botId}),{status:200});
  return new Response('{}',{status:404});
 };
 const results=await audit(unavailable,ids);
 assert.equal(results.filter(x=>x.status==='UNVERIFIED').length,5);
 assert.ok(calls.every(x=>x==='GET'));
 await assert.rejects(()=>audit(async()=>new Response('{}',{status:401}),ids),/bot-identity-unverified/);
});
test('a missing state is unavailable rather than a fabricated empty dashboard proof',async()=>{
 let requested=false;
 await assert.rejects(()=>audit(async()=>{requested=true;throw Error('no network expected');},null),/dashboard-state-not-readable/);
 assert.equal(requested,false);
 const missing=stateIds('/nonexistent-kings-test-data-dir');
 assert.equal(missing,null);
});
test('auditor cannot write or log private user data and exposes no message body',()=>{
 const code=fs.readFileSync(path.join(__dirname,'../discord-leadership-content-audit.js'),'utf8');
 assert.doesNotMatch(code,/method:\s*['"](?:POST|PATCH|PUT|DELETE)['"]/);
 assert.doesNotMatch(code,/(?:writeFileSync|appendFileSync|unlinkSync)\(/);
 assert.doesNotMatch(code,/console\.log\([^\n]*(?:message\.embeds|message\.content|message\.author|botId)/);
 const def=CONTRACTS[0],message=msg(def);
 message.embeds[0].description+=' PRIVATE-DRIVER-NAME';
 const reason=verifyEmbed(message,def,botId,ids.driver);
 assert.equal(reason,null);
 assert.ok(!JSON.stringify({key:def.key,status:'VERIFIED',reason}).includes('PRIVATE-DRIVER-NAME'));
});

test('post-publication non-Event audit reads exactly four current stored dashboards',async()=>{
 const calls=[];
 const transport=async(url,init)=>{
  calls.push({url,method:init.method});
  if(url.endsWith('/users/@me'))return new Response(JSON.stringify({id:botId}),{status:200});
  const def=CONTRACTS.find(d=>url.includes('/channels/'+d.channel+'/messages/'+ids[d.key]));
  return new Response(JSON.stringify(def?msg(def):{}),{status:def?200:404});
 };
 const rows=await audit(transport,ids,'non-event');
 assert.deepEqual(rows.map(x=>x.key),['driver','hr','staff','management']);
 assert.ok(rows.every(x=>x.status==='VERIFIED'));
 assert.equal(calls.length,5);
 assert.ok(calls.every(x=>x.method==='GET'&&!x.url.includes(CONTRACTS.find(d=>d.key==='event').channel)));
 await assert.rejects(()=>audit(transport,ids,'unknown'),/dashboard-audit-scope-invalid/);
 assert.equal(calls.length,5);
});
test('post-publication workflow uses only successful trusted main producer and never cancels separate full audit',()=>{
 const yaml=fs.readFileSync(path.join(__dirname,'../.github/workflows/leadership-dashboard-verification.yml'),'utf8');
 assert.match(yaml,/workflow_run:\s*\n\s*workflows: \["Kings Consolidated Leadership Dashboard"\]/);
 const section=yaml.slice(yaml.indexOf('  post-publication-readback:'));
 assert.match(section,/conclusion == 'success'/);
 assert.match(section,/head_branch == 'main'/);
 assert.match(section,/head_repository.full_name == github.repository/);
 assert.match(section,/ref: main/);
 assert.match(section,/persist-credentials: false/);
 assert.match(section,/KINGS_LEADERSHIP_AUDIT_SCOPE: .*coordinated-personnel.*non-event/);
 assert.match(yaml,/kings-leadership-post-publication-readback' \|\| 'kings-leadership-dashboard-verification'/);
 assert.match(yaml,/verify:\s*\n\s*if: github.event_name != 'workflow_run'/);
});

test('active Driver, HR and Management cards must not reintroduce retired leave or online status',()=>{
 for(const def of CONTRACTS.filter(d=>d.retiredDriver)){
  const message=msg(def);
  message.embeds[0].fields.push({name:'Active LOA',value:'**0**'});
  assert.equal(verifyEmbed(message,def,botId,ids[def.key]),'retired-driver-content-present');
  message.embeds[0].fields.pop();
  message.embeds[0].fields.push({name:'Old status',value:'VTC Drivers **1** • Online **1**'});
  assert.equal(verifyEmbed(message,def,botId,ids[def.key]),'retired-driver-content-present');
 }
});


test('canonical Staff overview requires compact Staff sections, and rejects retired VTC metrics',()=>{
 const def=CONTRACTS.find(x=>x.key==='staff'),message=msg(def);
 assert.equal(verifyEmbed(message,def,botId,ids.staff),null);
 message.embeds[0].fields.push({name:'VTC Staff Classification',value:'**15**'});
 assert.equal(verifyEmbed(message,def,botId,ids.staff),'retired-staff-content-present');
 message.embeds[0].fields.pop();
 message.embeds[0].fields=message.embeds[0].fields.filter(f=>!f.name.includes('Staff statistics (UTC)'));
 assert.equal(verifyEmbed(message,def,botId,ids.staff),'dashboard-required-fields-missing');
});
test('canonical Staff pointer overrides old stored Staff dashboard and missing pointer is unverified',()=>{
 const os=require('node:os'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'kings-staff-audit-'));
 try{
   fs.writeFileSync(path.join(dir,'leadership-dashboard-state.json'),JSON.stringify({messageIds:ids}));
   assert.equal(stateIds(dir).staff,null);
   const canonical='1999999999999999999';
   fs.writeFileSync(path.join(dir,'staff-leadership-live-overview.json'),JSON.stringify({version:1,channelId:CONTRACTS.find(d=>d.key==='staff').channel,messageId:canonical}));
   assert.equal(stateIds(dir).staff,canonical);
   assert.equal(stateIds(dir).driver,ids.driver);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('the regular consolidated dashboard no longer invokes a Staff writer',()=>{
 const code=fs.readFileSync(path.join(__dirname,'../leadership-dashboard.js'),'utf8');
 const main=code.slice(code.indexOf('async function main()'));
 assert.match(main,/for \(const key of \['driver','hr','event','management'\]\)/);
 assert.doesNotMatch(main,/staff: buildStaff\(data\)/);
});

test('active Management auditor rejects old Staff classification even when all other sections are present',()=>{
 const def=CONTRACTS.find(x=>x.key==='management'),message=msg(def);
 assert.equal(verifyEmbed(message,def,botId,ids.management),null);
 message.embeds[0].fields.push({name:'VTC Staff Classification',value:'**15**'});
 assert.equal(verifyEmbed(message,def,botId,ids.management),'retired-staff-content-present');
});

test('read-only coordinated audit requires matching live Driver and Staff aggregate observations',async()=>{
 const epoch=Math.floor(Date.now()/1000);
 const messages=Object.fromEntries(CONTRACTS.map(def=>[def.key,msg(def)]));
 const set=(key,name,value)=>messages[key].embeds[0].fields.find(f=>f.name.includes(name)).value=value;
 const live='Discord Kings Drivers **71** • Trials **1** • Original records **60/71**\nSource <t:'+epoch+':R>.';
 set('driver','Current Drivers',live);
 set('hr','Discord Driver & HR Overview',live);
 set('management','Discord Drivers — Live',live);
 set('staff','Total unique Staff hierarchy members','**12**');
 set('staff','Staff statistics (UTC)','Observed history\nSource: <t:'+epoch+':R> UTC.');
 set('management','Discord Staff — Current Roles','Discord hierarchy Staff **12** · Statistics source <t:'+epoch+':R>.');
 const transport=async(url,init)=>{
   assert.equal(init.method,'GET');
   if(url.endsWith('/users/@me'))return new Response(JSON.stringify({id:botId}));
   const def=CONTRACTS.find(d=>url.includes('/channels/'+d.channel+'/messages/'+ids[d.key]));
   assert.ok(def&&def.key!=='event');
   return new Response(JSON.stringify(messages[def.key]));
 };
 const check=async()=> (await audit(transport,ids,'coordinated-personnel')).find(r=>r.key==='management');
 assert.equal((await check()).reason,'coordinated-personnel-generations-match');
 set('hr','Discord Driver & HR Overview',live.replace('**71**','**72**'));
 assert.equal((await check()).reason,'driver-live-source-not-coordinated');
 set('hr','Discord Driver & HR Overview',live);
 set('management','Last Completed Week — Driver role observations','Different source projection');
 assert.equal((await check()).reason,'driver-period-projection-not-coordinated');
 set('management','Last Completed Week — Driver role observations','**verified testing value**');
 set('management','Discord Staff — Current Roles','Discord hierarchy Staff **12** · Statistics source <t:'+(epoch-60)+':R>.');
 assert.equal((await check()).reason,'staff-statistics-generation-not-coordinated');
});

test('all fixed cards require Kings blue, one embed and unique valid fields',()=>{
 for(const def of CONTRACTS){
  const m=msg(def),e=m.embeds[0];
  e.color=0;assert.equal(verifyEmbed(m,def,botId,ids[def.key]),'dashboard-brand-color-unexpected');
  e.color=0x182dff;
  m.embeds.push({...e,title:'Old secondary embed'});assert.equal(verifyEmbed(m,def,botId,ids[def.key]),'dashboard-title-missing-or-ambiguous');
  m.embeds.pop();e.fields.push({...e.fields[0]});
  assert.equal(verifyEmbed(m,def,botId,ids[def.key]),'dashboard-field-layout-invalid');
  e.fields.pop();e.fields[0].value='x'.repeat(1025);
  assert.equal(verifyEmbed(m,def,botId,ids[def.key]),'dashboard-field-layout-invalid');
 }
});
test('bounded Leadership inventory counts other owned embeds without exposing contents or certifying them',async()=>{
 const {inventoryOwnedEmbeds}=require('../discord-leadership-content-audit');
 const guide='1500000000000000010',other='1500000000000000020',external='1500000000000000030';
 const calls=[];
 const rows=await inventoryOwnedEmbeds(async(url,init)=>{
  calls.push(init.method);assert.equal(init.method,'GET');
  if(url.endsWith('/users/@me'))return new Response(JSON.stringify({id:botId}));
  const def=CONTRACTS.find(d=>url.includes('/channels/'+d.channel+'/messages?'));
  assert.ok(def);
  const old=msg(def,other);old.embeds[0].description='PRIVATE EVENT NAME';
  const foreign=msg(def,external);foreign.author.id='1500000000000000040';
  const messages=[foreign,old];
  if(def.key==='event')messages.push(msg(def,guide));
  messages.push(msg(def));
  return new Response(JSON.stringify(messages));
 },{...ids,eventGuide:guide});
 assert.equal(rows.length,5);assert.ok(rows.every(r=>r.status==='VERIFIED'&&r.otherOwnedMessages===1&&r.duplicateDashboardCandidates===1));
 assert.equal(rows.find(r=>r.key==='event').ownedEmbeds,3);
 assert.doesNotMatch(JSON.stringify(rows),/PRIVATE EVENT NAME|1500000000000000020/);
 assert.equal(calls.length,6);
});

test('operational Event contract never accepts the restricted review-code fields',()=>{
 const def=CONTRACTS.find(d=>d.key==='event'),message=msg(def);
 assert.equal(verifyEmbed(message,def,botId,ids.event),null);
 message.embeds[0].fields.push({name:'Event Operations — Private Review Codes',value:'restricted'});
 assert.equal(verifyEmbed(message,def,botId,ids.event),'restricted-event-field-present');
});

test('named Leadership category is uniquely bound to known channels; extra text channels are inventoried without leaking private names or IDs',async()=>{
 const {discoverLeadershipCategory,inventoryOwnedEmbeds}=require('../discord-leadership-content-audit');
 const cat='1800000000000000000',extra='1800000000000000001',forum='1800000000000000002',unknown='1800000000000000003',guild='1114967437788577792';
 const channels=[{id:cat,type:4,name:'👑 Leadership Systems 👑'},...CONTRACTS.map(d=>({id:d.channel,parent_id:cat,type:0})),{id:extra,parent_id:cat,type:0,name:'🔧︱development-leadership'},{id:forum,parent_id:cat,type:15,name:'Private Forum'},{id:unknown,parent_id:cat,type:0,name:'Private Unmapped Name'}];
 const transport=async(url,init)=>{
  assert.equal(init.method,'GET');
  if(url.endsWith('/guilds/'+guild+'/channels'))return new Response(JSON.stringify(channels));
  if(url.endsWith('/users/@me'))return new Response(JSON.stringify({id:botId}));
  const cid=url.includes(extra)?extra:unknown;
  return new Response(JSON.stringify([{id:'1800000000000000010',channel_id:cid,author:{id:botId},embeds:[{title:'PRIVATE TITLE',color:1}]},{id:'1800000000000000009',channel_id:cid,author:{id:unknown},embeds:[{title:'FOREIGN PRIVATE'}]}]));
 };
 const info=await discoverLeadershipCategory(transport);
 assert.equal(info.mapped,5);
 const decorated=channels.map(c=>c.id===cat?{...c,name:'👑 𝓛𝓮𝓪𝓭𝓮𝓻𝓼𝓱𝓲𝓹'}:c);
 assert.equal((await discoverLeadershipCategory(async()=>new Response(JSON.stringify(decorated)))).mapped,5);assert.equal(info.children,8);assert.equal(info.extra,3);assert.equal(info.unsupported,1);
 assert.deepEqual(info.defs.map(d=>d.key),['development-leadership','additional-channel-2']);
 const rows=await inventoryOwnedEmbeds(transport,ids,3,info.defs);
 assert.ok(rows.every(r=>r.otherOwnedMessages===1&&r.otherOwnedStyleReview===1&&r.foreignEmbedMessages===1));
 assert.doesNotMatch(JSON.stringify(rows),/PRIVATE TITLE|FOREIGN PRIVATE|Private Unmapped Name|1800000000000000001/);
 await assert.rejects(()=>discoverLeadershipCategory(async()=>new Response(JSON.stringify([...channels,{id:'1800000000000000099',type:4,name:'Leadership Systems'}]))),/not-unique/);
});

test('pinned technical alert history is not a duplicate-dashboard style fault; unrelated messages remain review items',async()=>{
 const {discoverLeadershipCategory,inventoryOwnedEmbeds,isTechnicalAlert}=require('../discord-leadership-content-audit');
 const {confirmedChannelTarget}=require('../kings-discord-channel-source');
 const alerts=confirmedChannelTarget('system-alerts').id,monitor=confirmedChannelTarget('system-monitor').id;
 const guild='1114967437788577792',cat='1800000000000000000';
 const channels=[{id:cat,type:4,name:'Leadership Systems'},...CONTRACTS.map(d=>({id:d.channel,parent_id:cat,type:0})),{id:alerts,parent_id:cat,type:0,name:'renamed'},{id:monitor,parent_id:cat,type:0,name:'renamed too'}];
 const alert={title:'⚠️ Kings System Alert — Warning',color:0xfee75c,description:'PRIVATE DETAILS',footer:{text:'Kings Logistics • System Monitoring • Technical only'},fields:[{name:'Action',value:'Technical review is required.'}],timestamp:'2026-12-27T18:00:00Z'};
 assert.equal(isTechnicalAlert(alert),true);
 assert.equal(isTechnicalAlert({...alert,color:0x182dff}),false);
 assert.equal(isTechnicalAlert({...alert,footer:{text:'other'}}),false);
 const transport=async(url,init)=>{
  assert.equal(init.method,'GET');
  if(url.endsWith('/guilds/'+guild+'/channels'))return new Response(JSON.stringify(channels));
  if(url.endsWith('/users/@me'))return new Response(JSON.stringify({id:botId}));
  const cid=url.includes(alerts)?alerts:monitor;
  const make=(id,embeds,content='')=>({id,channel_id:cid,author:{id:botId},embeds,content});
  return new Response(JSON.stringify(cid===alerts?
   [make('1800000000000000012',[alert]),make('1800000000000000011',[{...alert,color:1}])]:
   [make('1800000000000000012',[],'👑 **Kings Systems — Live Monitor**\nPRIVATE DETAILS'),make('1800000000000000011',[alert])]));
 };
 const info=await discoverLeadershipCategory(transport);
 assert.deepEqual(info.defs.map(d=>d.key),['system-alerts','system-monitor']);
 const rows=await inventoryOwnedEmbeds(transport,ids,3,info.defs);
 assert.equal(rows[0].technicalAlertHistory,1);
 assert.equal(rows[0].otherOwnedStyleReview,1);
 assert.equal(rows[0].unclassifiedOwnedMessages,1);
 assert.equal(rows[1].monitorMessageCandidates,1);
 assert.equal(rows[1].technicalAlertHistory,0);
 assert.equal(rows[1].otherOwnedStyleReview,1);
 assert.doesNotMatch(JSON.stringify(rows),/PRIVATE DETAILS|1800000000000000012/);
});
test('Driver inventory identifies the registration overview without exposing historical details or treating it as a title duplicate',async()=>{
 const {inventoryOwnedEmbeds}=require('../discord-leadership-content-audit');
 const {buildRegistrationEmbed}=require('../driver-registration-overview');
 const def=CONTRACTS.find(d=>d.key==='driver');
 const extra='1590000000000000001';
 const card={id:extra,channel_id:def.channel,author:{id:botId},content:'',embeds:[buildRegistrationEmbed({type:'audit-driver-only',counts:{currentDrivers:72,registered:72,missingRecords:0}},null,new Date())]};
 const rows=await inventoryOwnedEmbeds(async(url,init)=>{
  assert.equal(init.method,'GET');
  if(url.endsWith('/users/@me'))return new Response(JSON.stringify({id:botId}));
  return new Response(JSON.stringify([card,msg(def)]));
 },ids,3,[def]);
 assert.equal(rows[0].registrationOverviewCandidates,1);
 assert.equal(rows[0].duplicateDashboardCandidates,0);
 assert.equal(rows[0].unclassifiedOwnedMessages,0);
 assert.doesNotMatch(JSON.stringify(rows),/1590000000000000001|Driver Identity Register/);
});

test('independent HR fixed-message contract requires the added private weekly evidence field',()=>{
 const def=CONTRACTS.find(x=>x.key==='hr'),message=msg(def);
 assert.equal(verifyEmbed(message,def,botId,ids.hr),null);
 message.embeds[0].fields=message.embeds[0].fields.filter(f=>!f.name.includes('Last Completed Week — HR evidence'));
 assert.equal(verifyEmbed(message,def,botId,ids.hr),'dashboard-required-fields-missing');
});

test('Driver fixed-message contract now requires both closed-period role observation sections',()=>{
 const def=CONTRACTS.find(x=>x.key==='driver');
 for(const period of ['Week','Month']){
  const message=msg(def);
  message.embeds[0].fields=message.embeds[0].fields.filter(f=>!f.name.includes('Last Completed '+period+' — Driver role observations'));
  assert.equal(verifyEmbed(message,def,botId,ids.driver),'dashboard-required-fields-missing');
 }
});
