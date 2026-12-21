const {test}=require('node:test');
const assert=require('node:assert/strict');
const {keyOf,pending}=require('../convoy-planning-alerts');
test('threshold alerts deduplicate despite changing convoy totals',()=>{
 const one={code:'external-month-threshold',period:'2026-11',threshold:20,count:20};
 const two={...one,count:21};
 assert.equal(keyOf(one),keyOf(two));
 assert.equal(pending([two],{sent:[keyOf(one)]}).length,0);
});
test('separate monthly thresholds remain independently alertable',()=>{
 const a={code:'external-month-threshold',period:'2026-11',threshold:20,count:30};
 const b={...a,threshold:25};
 assert.notEqual(keyOf(a),keyOf(b));
});
test('duplicate departure pair is order-independent',()=>{
 const a={code:'departure-under-two-hours',first:'event:7',second:'event:9',period:'2026-11-01',minutesApart:60};
 assert.equal(keyOf(a),keyOf({...a,first:'event:9',second:'event:7',minutesApart:65}));
});

test('partner monthly warning thresholds are deduplicated independently from External',()=>{
  const partner={code:'partner-month-threshold',period:'2027-03',threshold:20,count:22};
  const partnerRaised={...partner,count:24};
  const external={...partner,code:'external-month-threshold'};
  assert.equal(keyOf(partner),keyOf(partnerRaised));
  assert.notEqual(keyOf(partner),keyOf(external));
  assert.notEqual(keyOf(partner),keyOf({...partner,threshold:25}));
  assert.equal(pending([partnerRaised],{sent:[keyOf(partner)]}).length,0);
});

test('global 3/day warning applies across all types without auto-denying a confirmed convoy',()=>{
  const {describe}=require('../convoy-planning-alerts');
  const message=describe({code:'total-day-over-limit',period:'2027-03-20',count:4,limit:3});
  assert.match(message,/4\/3/);
  assert.match(message,/Staff review required/);
  assert.match(message,/no automatic refusal or reschedule/);
  assert.doesNotMatch(message,/External Convoys exceed daily limit|Partner Convoys exceed daily limit/);
});

test('under-two-hours departure separation remains only a review warning',()=>{
  const {describe}=require('../convoy-planning-alerts');
  const message=describe({
    code:'departure-under-two-hours',period:'2027-03-20',
    first:'event:1',second:'event:2',minutesApart:75
  });
  assert.match(message,/WARNING ONLY/);
  assert.match(message,/not automatic refusal/);
  assert.equal(keyOf({code:'total-day-over-limit',period:'2027-03-20',count:4}),
    keyOf({code:'total-day-over-limit',period:'2027-03-20',count:5}));
});

test('daily Event source triage groups unresolved categories and dates without exposing Event details',()=>{
  const {sourceTriageNotices,describe}=require('../convoy-planning-alerts');
  const privateMarker='DO_NOT_PUBLISH_PRIVATE_EVENT_NAME';
  const source={
    version:2,mode:'advisory-only',sourceClaimsOnly:true,
    freeSlotsCertified:false,undatedSourceClaims:3,
    unknownTypes:[{threadId:'777777777777777777',name:privateMarker},
      {eventId:'123456',name:privateMarker}],
    missingDepartures:[{threadId:'888888888888888888',name:privateMarker}]
  };
  const notices=sourceTriageNotices(source,'2026-11-25T21:00:00Z');
  assert.equal(notices.length,1);
  const n=notices[0];
  assert.equal(n.code,'event-source-triage');
  assert.equal(n.period,'2026-11-25');
  assert.equal(n.unknownTypes,2);
  assert.equal(n.missingDepartures,1);
  assert.equal(n.undatedSourceClaims,3);
  assert.equal(keyOf(n),keyOf({...n,unknownTypes:5,missingDepartures:4}),
    'Only one private source review alert per UTC day');
  assert.notEqual(keyOf(n),keyOf({...n,period:'2026-11-26'}));
  const message=describe(n);
  assert.match(message,/2.*unclassified Event type/);
  assert.match(message,/1.*missing verified UTC departure/);
  assert.match(message,/3.*without a valid planning date/);
  assert.match(message,/Staff source review/);
  assert.match(message,/not an Event approval, capacity release or booking/);
  for(const marker of [privateMarker,'777777777777777777','888888888888888888','123456']){
    assert.ok(!JSON.stringify(n).includes(marker));
    assert.ok(!message.includes(marker));
  }
  assert.equal(pending([n],{sent:[keyOf(n)]}).length,0);
});

test('Event source triage is silent for clean data and rejects obsolete/unverified summaries',()=>{
  const {sourceTriageNotices}=require('../convoy-planning-alerts');
  const clean={version:2,mode:'advisory-only',
    sourceClaimsOnly:true,freeSlotsCertified:false,undatedSourceClaims:0,
    unknownTypes:[],missingDepartures:[]};
  assert.equal(sourceTriageNotices(clean,'2026-11-25T21:00:00Z').length,0);
  for(const bad of [
    {...clean,version:1,unknownTypes:[{}]},
    {...clean,freeSlotsCertified:true,unknownTypes:[{}]},
    {...clean,mode:'booking',unknownTypes:[{}]},
    {...clean,sourceClaimsOnly:false,unknownTypes:[{}]},
    {...clean,unknownTypes:null},
    {...clean,missingDepartures:null},
    {...clean,undatedSourceClaims:null},
    {...clean,undatedSourceClaims:-1}
  ]){
    assert.equal(sourceTriageNotices(bad,'2026-11-25T21:00:00Z').length,0);
  }
  assert.equal(sourceTriageNotices({...clean,unknownTypes:[{}]},'bad date').length,0);
});

test('Event triage reuses durable Staff alert deduplication and never publishes private source in dry-run logs',()=>{
  const fs=require('node:fs'),path=require('node:path');
  const source=fs.readFileSync(path.join(__dirname,'..','convoy-planning-alerts.js'),'utf8');
  assert.match(source,/pending\(\[\.\.\.activeWarnings,\.\.\.sourceTriageNotices\(report\)\],existing\)/);
  assert.match(source,/private event details withheld/);
  assert.match(source,/CONVOY_DRY_RUN/);
  assert.match(source,/Convoy Alert Key/);
});

test('only authenticated bot-owned complete-history markers recover sent alerts',()=>{
  const {botOwnedAlertKeys}=require('../convoy-planning-alerts');
  const botId='111111111111111111';
  const key='abcdefabcdefabcdefabcdef';
  const content='Private notice\nConvoy Alert Key: '+key;
  const human={author:{id:'222222222222222222',bot:false},content};
  const webhook={author:{id:'333333333333333333',bot:true},content};
  const bot={author:{id:botId,bot:true},content};
  assert.equal(botOwnedAlertKeys([human,webhook],botId).size,0);
  assert.deepEqual([...botOwnedAlertKeys([human,webhook,bot],botId)],[key]);
  assert.equal(botOwnedAlertKeys([{...bot,content:content+'\nEdited'}],botId).size,0);
  assert.throws(()=>botOwnedAlertKeys(new Array(100).fill(human),botId),/incomplete/);
  assert.throws(()=>botOwnedAlertKeys(null,botId),/incomplete/);
});

test('Discord acknowledgment is not publication proof until exact stored bot message is read',()=>{
  const {validAlertDelivery}=require('../convoy-planning-alerts');
  const expected={id:'123456789012345678',botId:'111111111111111111',
    channelId:'333333333333333333',content:'Hello'};
  const saved={id:expected.id,channel_id:expected.channelId,
    author:{id:expected.botId,bot:true},content:expected.content};
  assert.equal(validAlertDelivery(saved,expected),true);
  for(const changed of [
    {...saved,content:'Modified'}, {...saved,author:{id:'999999999999999999',bot:true}},
    {...saved,channel_id:'555555555555555555'}, {...saved,author:{id:expected.botId,bot:false}}
  ])assert.equal(validAlertDelivery(changed,expected),false);
  assert.equal(validAlertDelivery(null,expected),false);
});

test('live event planning alerts and durable state require verified original sources',()=>{
  const fs=require('node:fs'),path=require('node:path');
  const workflow=fs.readFileSync(path.join(__dirname,'..','.github','workflows','convoy-checker.yml'),'utf8');
  const block=workflow.split('- name: Notify Event Leadership about new planning conflicts')[1]
    ?.split('- name: Persist sent planning alert keys')[0]||'';
  for(const stage of ['convoy_stage_0','convoy_stage_1','convoy_stage_2',
    'convoy_completeness','convoy_stage_8'])
    assert.ok(block.includes('steps.'+stage+'.outcome == \'success\''),stage);
  const persist=workflow.split('- name: Persist sent planning alert keys')[1]
    ?.split('- name: Send private Kings Operations Notices')[0]||'';
  assert.match(persist,/steps\.convoy_planning_alerts\.outcome == 'success'/);
  const source=fs.readFileSync(path.join(__dirname,'..','convoy-planning-alerts.js'),'utf8');
  assert.doesNotMatch(source,/await res\.text\(\)/);
  assert.match(source,/validAlertDelivery\(saved,/);
  assert.match(source,/scanAlertHistory\(call,channel,bot\.id,notices\)/);
});

test('duplicate-source alert is private, stable, source-only and never certifies free capacity',()=>{
  const {describe,keyOf}=require('../convoy-planning-alerts');
  const w={code:'duplicate-source-claim',period:'2027-04-02',count:1};
  const text=describe(w);
  assert.match(text,/duplicate source claim/);
  assert.match(text,/Staff reconciliation/);
  assert.match(text,/no capacity is released/);
  assert.equal(keyOf(w),keyOf({...w,count:3}));
  assert.doesNotMatch(text,/123456789012345678|PRIVATE_EVENT_MARKER/);
});


test('independent 30/month warning text and staged 20,25,30 review thresholds remain advisory-only',()=>{
 const {describe}=require('../convoy-planning-alerts');
 for(const category of ['partner','external']){
   for(const threshold of [20,25,30]){
     const notice={code:category+'-month-threshold',period:'2027-05',threshold,count:30};
     const text=describe(notice);
     assert.match(text,new RegExp('30/30'));
     assert.match(text,new RegExp('review threshold '+threshold+'/30'));
     assert.match(text,/not automatic approval/);
   }
   const above=describe({code:category+'-month-over-limit',period:'2027-05',count:31,limit:30});
   assert.match(above,/31\/30/);
   assert.match(above,/30\/month/);
   assert.match(above,/no existing approval is displaced/);
 }
});

test('unidentified original source claims alert Staff without double-counting or leaking private records',()=>{
  const {describe,keyOf}=require('../convoy-planning-alerts');
  const notice={code:'unidentified-source-claim',period:'2027-04-09',count:2};
  const content=describe(notice);
  assert.match(content,/without a verifiable Event, Forum or Legacy ID/);
  assert.match(content,/not counted as distinct Convoys/);
  assert.match(content,/Event Staff must reconcile original records/);
  assert.match(content,/no capacity is certified or released/);
  assert.equal(keyOf(notice),keyOf({...notice,count:5}));
  assert.doesNotMatch(content,/PRIVATE_EVENT_MARKER|123456789012345678/);
});

test('undated-only source claims trigger a daily aggregate Staff warning and no private metadata',()=>{
  const {sourceTriageNotices,describe}=require('../convoy-planning-alerts');
  const base={version:2,mode:'advisory-only',sourceClaimsOnly:true,
    freeSlotsCertified:false,unknownTypes:[],missingDepartures:[],
    undatedSourceClaims:2};
  const notice=sourceTriageNotices(base,'2027-05-02T00:03:00Z');
  assert.equal(notice.length,1);
  assert.equal(notice[0].period,'2027-05-02');
  assert.equal(notice[0].unknownTypes,0);
  assert.equal(notice[0].missingDepartures,0);
  assert.equal(notice[0].undatedSourceClaims,2);
  assert.match(describe(notice[0]),/2.*without a valid planning date/);
  assert.equal(sourceTriageNotices({...base,undatedSourceClaims:0},'2027-05-02T00:03:00Z').length,0);
});


test('3/3 combined daily source claims produce a private early warning exactly once',()=>{
  const {describe,keyOf,pending}=require('../convoy-planning-alerts');
  const hit={code:'total-day-threshold',period:'2027-05-10',count:3,limit:3};
  const text=describe(hit);
  assert.match(text,/3\/3/);
  assert.match(text,/BEFORE approval/);
  assert.match(text,/not certified bookings/);
  const changed={...hit,count:4};
  assert.equal(keyOf(hit),keyOf(changed),'threshold must not spam after count changes');
  assert.equal(pending([changed],{sent:[keyOf(hit)]}).length,0);
  const above={code:'total-day-over-limit',period:hit.period,count:4,limit:3};
  assert.notEqual(keyOf(hit),keyOf(above),'true over-limit warning must remain separate');
});

test('configured warning destination uses the existing Event Leadership report channel',()=>{
  const fs=require('node:fs'),path=require('node:path');
  const workflow=name=>fs.readFileSync(path.join(__dirname,'..','.github','workflows',name),'utf8');
  const alerts=workflow('convoy-checker.yml').split('- name: Notify Event Leadership about new planning conflicts')[1]
    .split('- name: Persist sent planning alert keys')[0];
  const id=text=>text.match(/DISCORD_EVENT_LEADERSHIP_CHANNEL_ID: '(\d+)'/)?.[1];
  assert.ok(id(alerts));
  assert.equal(id(alerts),id(workflow('event-leadership-reports.yml')));
});

const {scanAlertHistory,assertHistoryAccess,atStage}=require('../convoy-planning-alerts');
const channelId='333333333333333333',botId='111111111111111111',guildId='444444444444444444';
const notice={key:'abcdefabcdefabcdefabcdef'};
const other={key:'999999999999999999999999'};
const base=900000000000000000n;
function page(count,start=0){
  return Array.from({length:count},(_,i)=>({id:String(base-BigInt(start+i)),channel_id:channelId,
    author:{id:'222222222222222222',bot:false},content:'Other staff message'}));
}
function marker(record,key=notice.key){
  return {...record,author:{id:botId,bot:true},content:'Notice\nConvoy Alert Key: '+key};
}
test('pagination recovers an authenticated bot warning from an older full-history page',async()=>{
  const first=page(100),second=page(15,100);
  second[4]=marker(second[4]);
  const calls=[];
  const result=await scanAlertHistory(async uri=>{calls.push(uri);return calls.length===1?first:second;},channelId,botId,[notice,other]);
  assert.deepEqual([...result],[notice.key]);
  assert.equal(calls.length,2);
  assert.match(calls[1],new RegExp('&before='+first[99].id+'$'));
});
test('full page with all wanted authentic keys needs no absence assumption',async()=>{
  const first=page(100);
  first[0]=marker(first[0]);
  let calls=0;
  const result=await scanAlertHistory(async()=>{calls++;return first;},channelId,botId,[notice]);
  assert.deepEqual([...result],[notice.key]);
  assert.equal(calls,1);
});
test('full history without known keys must scan to the actual end; copied markers are ignored',async()=>{
  const first=page(100),second=page(2,100);
  first[0].content='Convoy Alert Key: '+notice.key;
  second[0]={...marker(second[0]),webhook_id:'555555555555555555'};
  let calls=0;
  const result=await scanAlertHistory(async()=>++calls===1?first:second,channelId,botId,[notice]);
  assert.equal(result.size,0);
  assert.equal(calls,2);
});
test('pagination refuses absent-key publication after exhausted budget, malformed data or non-advancing cursor',async()=>{
  const first=page(100);
  await assert.rejects(scanAlertHistory(async()=>first,channelId,botId,[notice],{maxPages:1}),/incomplete/);
  await assert.rejects(scanAlertHistory(async()=>first,channelId,botId,[notice]),/cursor invalid/);
  await assert.rejects(scanAlertHistory(async()=>[...page(1),{id:'bad'}],channelId,botId,[notice]),/cursor invalid/);
  await assert.rejects(scanAlertHistory(async()=>null,channelId,botId,[notice]),/incomplete/);
  await assert.rejects(scanAlertHistory(async()=>[{...page(1)[0],channel_id:'555555555555555555'}],channelId,botId,[notice]),/cursor invalid/);
});
test('duplicate notice keys are never sent twice within the same batch',()=>{
  const warning={code:'total-day-threshold',period:'2027-01-01',count:3,limit:3};
  assert.equal(pending([warning,{...warning,count:4}],{sent:[]}).length,1);
});
test('stage diagnostics never propagate raw private errors',async()=>{
  await assert.rejects(atStage('HISTORY',()=>{throw Error('PRIVATE_EVENT_NAME');}),/Kings Convoy Planning Alerts: HISTORY_UNAVAILABLE$/);
});
test('history access requires private channel and actual bot view, send and read-history permissions',()=>{
  const rid='555555555555555555';
  const channel={permission_overwrites:[
    {id:guildId,type:0,allow:'0',deny:'1024'},
    {id:rid,type:0,allow:String(1024+2048+65536),deny:'0'}
  ]};
  const roles=[{id:guildId,permissions:'0'},{id:rid,permissions:'0'}];
  const member={user:{id:botId},roles:[rid]};
  assert.equal(assertHistoryAccess(channel,guildId,botId,member,roles),true);
  const check=(c=channel,m=member,r=roles)=>()=>assertHistoryAccess(c,guildId,botId,m,r);
  assert.throws(check({...channel,permission_overwrites:channel.permission_overwrites.slice(1)}),/Private destination/);
  assert.throws(check({...channel,permission_overwrites:[channel.permission_overwrites[0],{...channel.permission_overwrites[1],allow:'3072'}]}),/history access/);
  assert.throws(check({...channel,permission_overwrites:[...channel.permission_overwrites,{id:botId,type:1,allow:'0',deny:'65536'}]}),/history access/);
  assert.throws(check(channel,{...member,user:{id:'777777777777777777'}}),/history access/);
  assert.throws(check(channel,member,[{...roles[0],permissions:'8'},roles[1]]),/Private destination/);
});

test('all planning advisory kinds use real evaluator, independent staged thresholds and strict validation',()=>{
 const {evaluate}=require('../convoy-planning-limits');
 const {assertAdvisoryReport,validPlanningWarning,describe,sourceTriageNotices}=require('../convoy-planning-alerts');
 const rows=[];
 for(const category of ['Partner','External'])for(let i=1;i<=31;i++){
   const eventDate='2027-05-'+String(i).padStart(2,'0');
   rows.push({eventId:category==='Partner'?String(i):String(100+i),
     status:'Scheduled',eventType:category+' Convoy',eventDate,
     departureAtUtc:eventDate+'T10:00:00Z'});
 }
 rows.push({eventId:'300',eventType:'Kings Convoy',eventDate:'2027-05-01',departureAtUtc:'2027-05-01T11:00:00Z'});
 rows.push({eventId:'301',eventDate:'2027-05-01'});
 rows.push({...rows[0]});
 rows.push({eventType:'Kings Convoy',eventDate:'2027-05-02'});
 rows.push({eventId:'302',eventDate:'bad'});
 rows.push({eventId:'303',eventType:'External Convoy',eventDate:'2027-05-01',status:'Cancelled'});
 const report=evaluate(rows,{includeUnclassified:true});
 assert.equal(assertAdvisoryReport(report),report);
 for(const category of ['partner','external']){
   const list=report.warnings.filter(w=>w.code===category+'-month-threshold');
   assert.deepEqual(list.map(w=>w.threshold),[20,25,30]);
   for(const [w,label] of list.map((w,i)=>[w,['first warning','increased warning','monthly maximum reached'][i]]))
     assert.ok(describe(w).includes(label));
   assert.ok(report.warnings.some(w=>w.code===category+'-month-over-limit'));
 }
 for(const code of ['total-day-threshold','total-day-over-limit','departure-under-two-hours','duplicate-source-claim','unidentified-source-claim'])
   assert.ok(report.warnings.some(w=>w.code===code),code);
 assert.equal(sourceTriageNotices(report,'2027-05-01T12:00:00Z').length,1);
 for(const bad of [{code:'private-data',period:'2027-05-01'}, {code:'total-day-threshold',period:'2027-02-31',count:3,limit:3},
  {code:'partner-month-threshold',period:'2027-05',threshold:30,count:20}, {code:'departure-under-two-hours',period:'2027-05-01',first:'event:1',second:'event:2',minutesApart:120}]){
  assert.equal(validPlanningWarning(bad),false);
  assert.throws(()=>assertAdvisoryReport({...report,warnings:[bad]}),/Invalid advisory/);
 }
 assert.throws(()=>assertAdvisoryReport({...report,freeSlotsCertified:true}),/Invalid advisory/);
});
test('full read-only history audit counts duplicate keys even if the first page recovers all keys',async()=>{
 const first=page(100),second=page(3,100);
 first[0]=marker(first[0]);first[1]=marker(first[1]);second[0]=marker(second[0]);
 second[1]={...marker(second[1]),webhook_id:'555555555555555555'};
 let calls=0;
 const r=await scanAlertHistory(async()=>++calls===1?first:second,channelId,botId,[notice],{completeAudit:true});
 assert.equal(calls,2);assert.equal(r.duplicateKeys,1);assert.deepEqual([...r.recovered],[notice.key]);
});
test('real delivery loop handles all warning types, exact readbacks, repeat and recovery without double posting',async()=>{
 const {reconcileNotices,sourceTriageNotices}=require('../convoy-planning-alerts');
 const warnings=[];
 for(const category of ['partner','external']){
   for(const threshold of [20,25,30])warnings.push({code:category+'-month-threshold',period:'2027-05',threshold,count:31});
   warnings.push({code:category+'-month-over-limit',period:'2027-05',limit:30,count:31});
 }
 for(const [code,count] of [['total-day-threshold',3],['total-day-over-limit',4],['duplicate-source-claim',2],['unidentified-source-claim',1]])
   warnings.push({code,period:'2027-05-01',count,limit:3});
 warnings.push({code:'departure-under-two-hours',period:'2027-05-01',first:'event:1',second:'event:2',minutesApart:119});
 warnings.push(...sourceTriageNotices({version:2,mode:'advisory-only',sourceClaimsOnly:true,freeSlotsCertified:false,
  unknownTypes:[{}],missingDepartures:[{}],undatedSourceClaims:1},'2027-05-01T12:00:00Z'));
 const initial={version:1,sent:[]};let state=initial,posts=0,reads=0;
 const stored=[];
 const call=async(uri,options={})=>{
   assert.ok(uri.startsWith('/channels/'+channelId+'/messages'));
   if(options.method==='POST'){
     posts++;const body=JSON.parse(options.body);assert.deepEqual(body.allowed_mentions,{parse:[]});
     const record={id:String(base+BigInt(posts)),channel_id:channelId,author:{id:botId,bot:true},content:body.content};
     stored.unshift(record);return {id:record.id};
   }
   if(uri.includes('?limit='))return stored;
   reads++;return stored.find(m=>uri.endsWith('/'+m.id));
 };
 const save=v=>{state=JSON.parse(JSON.stringify(v));};
 const n=pending(warnings,initial);
 await reconcileNotices(call,channelId,{id:botId},n,initial,save);
 assert.equal(posts,14);assert.equal(reads,14);assert.equal(state.sent.length,14);
 assert.equal(pending(warnings,state).length,0);
 // Simulate a lost Git push: the same inputs recover bot messages rather than POST again.
 await reconcileNotices(call,channelId,{id:botId},n,initial,save);
 assert.equal(posts,14);assert.equal(reads,14);assert.equal(state.sent.length,14);
 const audit=await scanAlertHistory(call,channelId,botId,n,{completeAudit:true});
 assert.equal(audit.duplicateKeys,0);assert.equal(audit.recovered.size,n.length);
});
test('failed exact readback never persists a warning key',async()=>{
 const {reconcileNotices}=require('../convoy-planning-alerts');
 const warning={code:'total-day-threshold',period:'2027-05-01',count:3,limit:3};
 let saves=0;
 await assert.rejects(reconcileNotices(async(uri,options={})=>{
   if(uri.includes('?limit='))return [];
   if(options.method==='POST')return {id:String(base)};
   return {id:String(base),channel_id:channelId,author:{id:botId,bot:true},content:'changed'};
 },channelId,{id:botId},pending([warning],{sent:[]}),{version:1,sent:[]},()=>saves++),/READBACK_UNAVAILABLE/);
 assert.equal(saves,0);
});

test('normal planning publication fails closed before private history reads or writes on unauthorized or unavailable Event access',async()=>{
 const {reconcileAuthorizedNotices}=require('../convoy-planning-alerts');
 let calls=0,saves=0;
 for(const access of [{department:'Events',status:'review'}, {status:'unavailable'},undefined]){
   await assert.rejects(reconcileAuthorizedNotices(access,async()=>{calls++;},'123456789012345678',
     {id:'123456789012345679'},[],{version:1,sent:[]},()=>{saves++;}),/ROLE_ACCESS_(REVIEW_REQUIRED|UNAVAILABLE)/);
 }
 assert.equal(calls,0);assert.equal(saves,0);
 const fs=require('node:fs'),path=require('node:path');
 const source=fs.readFileSync(path.join(__dirname,'..','convoy-planning-alerts.js'),'utf8');
 assert.match(source,/const access=await inspectEventLeadershipAccess\(/);
 assert.match(source,/await reconcileAuthorizedNotices\(access,call,/);
});
