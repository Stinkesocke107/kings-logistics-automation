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
  embeds:[{title:'👑 '+def.title,description:def.description.join('. '),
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
 assert.match(section,/KINGS_LEADERSHIP_AUDIT_SCOPE: non-event/);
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
