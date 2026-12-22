const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const branding=require('../kings-branding');

const ROOT = path.resolve(__dirname, '..');
const SOURCE_FILE = path.join(ROOT, 'system-alerts.js');
const GUILD_ID = '1114967437788577792';
const ALERT_CHANNEL_ID = '1551676060645597255';

function response(payload, ok = true, status = 200) {
  return {
    ok,
    status,
    async text() {
      if (payload === null || payload === undefined) return '';
      return typeof payload === 'string' ? payload : JSON.stringify(payload);
    }
  };
}

function loadProductionModule(fetchImpl, env={}) {
  const original = fs.readFileSync(SOURCE_FILE, 'utf8');
  const mainBlock = `\nmain().catch((error) => {\n  console.error('Kings System Alerts failed:', error.message);\n  process.exit(1);\n});\n`;
  assert.ok(original.includes(mainBlock), 'system-alerts.js main block changed; verification loader must be reviewed');

  const source = original.replace(
    mainBlock,
    `\nmodule.exports = { discord, resolveSystemAlertsChannel, prepareDelivery, deliverOutbox, normalizeState, emptyState, batchReference, expectedPayload };\n`
  );

  const moduleObject = { exports: {} };
  const localRequire = createRequire(SOURCE_FILE);
  const sandboxRequire = (request) => {
    if (request === './kings-branding') return {...branding,installDiscordBranding() {}};
    return localRequire(request);
  };

  const sandbox = {
    module: moduleObject,
    exports: moduleObject.exports,
    require: sandboxRequire,
    __dirname: ROOT,
    __filename: SOURCE_FILE,
    console,
    process: {
      env: {
        ...process.env,
        DISCORD_BOT_TOKEN: 'verification-token',
        DISCORD_GUILD_ID: GUILD_ID,
        SYSTEM_ALERTS_CHANNEL_NAME: 'system-alerts',
        SYSTEM_ALERTS_CHANNEL_ID:'',...env
      },
      exit() { throw new Error('process.exit must not run in isolated Discord verification'); }
    },
    fetch: fetchImpl,
    AbortSignal,
    setTimeout,
    clearTimeout,
    Buffer
  };

  vm.runInNewContext(source, sandbox, { filename: SOURCE_FILE });
  return { api: moduleObject.exports, sandbox };
}

function alertIssue() {
  return {
    id: 'verification-workflow-failed',
    severity: 'critical',
    system: 'GitHub Actions',
    message: 'Controlled verification failure detected.',
    details: { controlled: true }
  };
}

const BOT_ID='1444444444444444444';
const clone=x=>JSON.parse(JSON.stringify(x));
function health(issues,checkedAt=new Date().toISOString()){
  const criticalIssues=issues.filter(x=>x.severity==='critical').length;
  return {status:criticalIssues?'UNHEALTHY':issues.length?'DEGRADED':'HEALTHY',checkedAt,issues,
    summary:{criticalIssues,warnings:issues.length-criticalIssues}};
}
function item(id,severity='critical'){return {...alertIssue(),id,severity,message:id+' detected'};}
function active(item){return {...item,firstAlertedAt:'2026-09-30T20:00:00.000Z'};}
function world(){
  const requests=[],messages=new Map();
  let durable=null,failPost=null,corrupt=false,badHistory=false,failPersist=false;
  let nextId=1555555555555555555n;
  const fetch=async(url,options={})=>{
    const u=new URL(url),pathname=u.pathname,method=String(options.method||'GET').toUpperCase();
    const body=options.body?JSON.parse(options.body):null;
    requests.push({pathname,method,body});
    if(pathname==='/api/v10/guilds/'+GUILD_ID+'/channels')return response([{id:ALERT_CHANNEL_ID,guild_id:GUILD_ID,type:0,name:'system-alerts'}]);
    const route='/api/v10/channels/'+ALERT_CHANNEL_ID+'/messages';
    if(pathname===route&&method==='GET'){
      if(badHistory)return response({not:'history'});
      return response([...messages.values()].filter(m=>!u.searchParams.get('before')||BigInt(m.id)<BigInt(u.searchParams.get('before'))).sort((a,b)=>BigInt(a.id)>BigInt(b.id)?-1:1).slice(0,100));
    }
    if(pathname===route&&method==='POST'){
      assert.ok(durable?.outbox?.batches.some(b=>b.status==='attempted'),'durable attempt must precede every post');
      assert.deepEqual(body.allowed_mentions,{parse:[]});
      assert.equal(body.enforce_nonce,true);
      assert.match(body.nonce,/^[a-f0-9]{24}$/);
      const id=String(nextId++);
      const m={id,channel_id:ALERT_CHANNEL_ID,author:{id:BOT_ID,bot:true},timestamp:new Date().toISOString(),content:'',attachments:[],mention_everyone:false,mentions:[],mention_roles:[],embeds:body.embeds};
      const fail=failPost;failPost=null;
      if(fail!=='no-delivery')messages.set(id,m);
      if(fail)throw Error('ambiguous Discord response');
      return response({id});
    }
    if(pathname.startsWith(route+'/')&&method==='GET'){
      const m=clone(messages.get(pathname.slice(route.length+1)));
      if(corrupt)m.embeds[0].description='corrupt readback';
      return response(m);
    }
    throw Error('Unexpected mocked route '+method+' '+pathname);
  };
  return {requests,messages,fetch,persist:async state=>{
    if(failPersist){failPersist=false;throw Error('durable push failed');}
    durable=clone(state);
  },get state(){return durable},setFailure(x){failPost=x;},setCorrupt(){corrupt=true;},setBadHistory(){badHistory=true;},setFailPersist(){failPersist=true;},postCount:()=>requests.filter(r=>r.method==='POST').length};
}
async function loadWorld(w){
  const {api}=loadProductionModule(w.fetch);
  const channel=await api.resolveSystemAlertsChannel();
  assert.equal(channel.id,ALERT_CHANNEL_ID);
  return api;
}
async function stage(api,w,h,previous=api.emptyState()){
  const plan=api.prepareDelivery(h,previous);
  if(plan.changed)await w.persist(plan.state);
  return plan.state;
}
function deliver(api,w,h,state=w.state){
  return api.deliverOutbox({state,health:h,channelId:ALERT_CHANNEL_ID,botId:BOT_ID,transport:api.discord,persist:w.persist});
}

test('System Alerts persists plan and attempt before POST, verifies actual stored message, then commits active state',async()=>{
  const w=world(),api=await loadWorld(w),h=health([item('new')]);
  const planned=await stage(api,w,h);
  assert.equal(planned.outbox.batches[0].status,'planned');
  assert.equal(Object.keys(planned.active).length,0);
  const final=await deliver(api,w,h);
  assert.equal(w.postCount(),1);
  assert.equal(final.active.new.severity,'critical');
  assert.equal(final.outbox,undefined);
  assert.equal(w.state.outbox,undefined);
  const posted=[...w.messages.values()][0];
  assert.match(posted.embeds[0].title,/Critical/);
  assert.match(posted.embeds[0].footer.text,/Ref: KSA-/);
  assert.equal(w.requests.filter(r=>r.pathname.endsWith('/'+posted.id)&&r.method==='GET').length,1);
  const repeat=await stage(api,w,health([item('new')]),final);
  assert.equal(repeat.outbox,undefined);
  await deliver(api,w,h,repeat);
  assert.equal(w.postCount(),1);
});

test('lost response is reconciled from actual bot-owned history without another POST',async()=>{
  const w=world(),api=await loadWorld(w),h=health([item('new')]);
  await stage(api,w,h);w.setFailure('stored');
  await assert.rejects(deliver(api,w,h),/ambiguous Discord response/);
  assert.equal(w.state.outbox.batches[0].status,'attempted');
  assert.equal(Object.keys(w.state.active).length,0);
  const recovered=await loadWorld(w);
  const final=await deliver(recovered,w,health([item('new')]));
  assert.equal(w.postCount(),1);
  assert.equal(final.active.new.severity,'critical');
  assert.equal(final.outbox,undefined);
});

test('attempted request without receipt never automatically replays, including later monitoring runs',async()=>{
  const w=world(),api=await loadWorld(w),h=health([item('new')]);
  await stage(api,w,h);w.setFailure('no-delivery');
  await assert.rejects(deliver(api,w,h),/ambiguous Discord response/);
  const fresh=await loadWorld(w);
  await assert.rejects(deliver(fresh,w,health([item('new')])),/unknown; manual review required, no replay/);
  assert.equal(w.postCount(),1);
  assert.equal(w.state.outbox.batches[0].status,'attempted');
});

test('partial alert/escalation/resolution transaction resumes only missing unattempted batches',async()=>{
  const w=world(),api=await loadWorld(w);
  const base=api.emptyState();base.active.escalate=active(item('escalate','warning'));base.active.resolve=active(item('resolve'));
  const h=health([item('new'),item('escalate')]);
  await stage(api,w,h,base);
  // Make the second request lose its response after the first verified receipt.
  const real=api.discord;
  const failing=async(route,options)=>{
    if(options?.method==='POST'&&w.postCount()===1)w.setFailure('stored');
    return real(route,options);
  };
  await assert.rejects(api.deliverOutbox({state:w.state,health:h,channelId:ALERT_CHANNEL_ID,botId:BOT_ID,transport:failing,persist:w.persist}),/ambiguous Discord response/);
  assert.deepEqual(w.state.outbox.batches.map(b=>b.status),['verified','attempted','planned']);
  assert.match(w.state.outbox.batches[0].receiptHash,/^[a-f0-9]{64}$/);
  assert.equal(w.state.outbox.batches[0].messageId,undefined);
  const next=await loadWorld(w),result=await deliver(next,w,h);
  assert.equal(w.postCount(),3);
  assert.equal(result.active.escalate.severity,'critical');
  assert.equal(result.active.resolve,undefined);
  assert.equal(result.active.new.severity,'critical');
  assert.equal(result.outbox,undefined);
  const titles=[...w.messages.values()].map(m=>m.embeds[0].title);
  assert.match(titles[0],/Critical/);assert.match(titles[1],/Escalated/);assert.match(titles[2],/Resolved/);
});

test('previously verified receipt cannot be silently replaced or republished',async()=>{
  const w=world(),api=await loadWorld(w),base=api.emptyState();
  base.active.old=active(item('old','warning'));
  const h=health([item('new'),item('old')]);
  await stage(api,w,h,base);
  const real=api.discord;
  const failing=async(route,options)=>{
    if(options?.method==='POST'&&w.postCount()===1)w.setFailure('no-delivery');
    return real(route,options);
  };
  await assert.rejects(api.deliverOutbox({state:w.state,health:h,channelId:ALERT_CHANNEL_ID,botId:BOT_ID,transport:failing,persist:w.persist}),/ambiguous/);
  const original=[...w.messages.values()][0];
  w.messages.delete(original.id);
  const replacement={...clone(original),id:String(BigInt(original.id)+100n)};
  w.messages.set(replacement.id,replacement);
  await assert.rejects(deliver(api,w,h),/receipt missing or replaced/);
  assert.equal(w.postCount(),2);
});

test('failed durable attempt commit prevents any Discord post',async()=>{
  const w=world(),api=await loadWorld(w),h=health([item('new')]);
  await stage(api,w,h);w.setFailPersist();
  await assert.rejects(deliver(api,w,h),/durable push failed/);
  assert.equal(w.postCount(),0);
  assert.equal(w.state.outbox.batches[0].status,'planned');
});

test('invalid history, corrupt readback and duplicate receipts are fail-closed',async()=>{
  const h=health([item('new')]);
  {
    const w=world(),api=await loadWorld(w);await stage(api,w,h);w.setBadHistory();
    await assert.rejects(deliver(api,w,h),/history unverified/);assert.equal(w.postCount(),0);
  }
  {
    const w=world(),api=await loadWorld(w);await stage(api,w,h);w.setCorrupt();
    await assert.rejects(deliver(api,w,h),/readback unverified/);assert.equal(w.postCount(),1);
    await assert.rejects(deliver(api,w,h),/readback unverified/);assert.equal(w.postCount(),1);
  }
  {
    const w=world(),api=await loadWorld(w);await stage(api,w,h);w.setFailure('stored');
    await assert.rejects(deliver(api,w,h),/ambiguous/);
    const original=[...w.messages.values()][0],duplicate={...clone(original),id:String(BigInt(original.id)+1n)};
    w.messages.set(duplicate.id,duplicate);
    await assert.rejects(deliver(api,w,h),/Duplicate System Alerts receipts/);assert.equal(w.postCount(),1);
  }
});

test('a later observation that no longer justifies an unattempted transition blocks a stale alert',async()=>{
  const w=world(),api=await loadWorld(w);await stage(api,w,health([item('new')]));
  await assert.rejects(deliver(api,w,health([])),/no longer matches current observation/);
  assert.equal(w.postCount(),0);
});
test('tampered outbox and wrong bot-owned message cannot authorize new writes',async()=>{
  const w=world(),api=await loadWorld(w),h=health([item('new')]);
  await stage(api,w,h);
  const state=clone(w.state);state.outbox.batches[0].embed.description='different';
  await assert.rejects(deliver(api,w,h,state),/Invalid System Alerts outbox/);assert.equal(w.postCount(),0);
  w.setFailure('stored');
  await assert.rejects(deliver(api,w,h),/ambiguous/);
  [...w.messages.values()][0].author.id='1999999999999999999';
  await assert.rejects(deliver(api,w,h),/unknown; manual review required/);assert.equal(w.postCount(),1);
});

test('Discord write guard blocks other channels and every non-POST mutation', async () => {
  const w=world(),api=await loadWorld(w);
  await assert.rejects(api.discord('/channels/999999999999/messages',{method:'POST',body:{content:'blocked'}}),/Safety guard blocked Discord write/);
  await assert.rejects(api.discord('/channels/'+ALERT_CHANNEL_ID+'/messages',{method:'PATCH',body:{content:'blocked'}}),/Safety guard blocked Discord write/);
  await assert.rejects(api.discord('/channels/'+ALERT_CHANNEL_ID+'/messages/123',{method:'DELETE'}),/Safety guard blocked Discord write/);
  assert.equal(w.postCount(),0);
});

test('existing workflow explicitly activates durable Git journal and no new publisher',()=>{
  const source=fs.readFileSync(SOURCE_FILE,'utf8');
  const yaml=fs.readFileSync(path.join(ROOT,'.github/workflows/system-monitoring.yml'),'utf8');
  assert.ok(yaml.includes("KINGS_ALERT_DURABLE_GIT: 'main'"));
  assert.ok(source.includes("await persist(copy(journal));\n      const created=await transport"));
  assert.ok(source.includes("await readVerifiedAlert"));
});

test('System Alerts resolves the verified renamed ID rather than same-name alternatives', async()=>{
 const {api}=loadProductionModule(async()=>response([
   {id:ALERT_CHANNEL_ID,guild_id:GUILD_ID,type:0,name:'renamed-confirmed-alerts'},
   {id:'999999999999999999',guild_id:GUILD_ID,type:0,name:'system-alerts'}
 ]));
 assert.equal((await api.resolveSystemAlertsChannel()).id,ALERT_CHANNEL_ID);
});
test('System Alerts rejects missing, ambiguous, wrong-guild and wrong-type target identity before writes',async()=>{
 for(const channels of [
   [{id:'999999999999999999',guild_id:GUILD_ID,type:0,name:'system-alerts'}],
   [{id:ALERT_CHANNEL_ID,guild_id:'999999999999999999',type:0,name:'system-alerts'}],
   [{id:ALERT_CHANNEL_ID,guild_id:GUILD_ID,type:15,name:'system-alerts'}],
   [{id:ALERT_CHANNEL_ID,type:0},{id:ALERT_CHANNEL_ID,type:0}]
 ]){
  const {api}=loadProductionModule(async()=>response(channels));
  await assert.rejects(api.resolveSystemAlertsChannel(),/confirmed channel unverified/);
  await assert.rejects(api.discord('/channels/'+ALERT_CHANNEL_ID+'/messages',{method:'POST',body:{content:'not approved'}}),/Safety guard blocked/);
 }
});
test('unapproved System Alerts channel override is rejected without network calls',async()=>{
 const {api}=loadProductionModule(async()=>{throw Error('Network forbidden');},{SYSTEM_ALERTS_CHANNEL_ID:'999999999999999999'});
 await assert.rejects(api.resolveSystemAlertsChannel(),/replacement channel is not approved/);
});
