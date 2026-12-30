'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const branding=require('../kings-branding');
const source=fs.readFileSync(path.join(__dirname,'../monthly-report-v2.js'),'utf8');
const channel='123456789123456789',webhook='123456789123456788',id='123456789123456787';
const period={label:'November 2026',start:new Date('2026-11-01T00:00:00Z'),end:new Date('2026-12-01T00:00:00Z')};
const content='👑📊 **Kings Logistics — November 2026 Monthly Report**\nActual report';
const stored={id,channel_id:channel,webhook_id:webhook,timestamp:'2027-01-01T10:00:00.000Z',content:branding.brandMessageContent(content)};
function setup(history, message=stored, extra={}){
  const calls=[];
  const script=source.slice(0,source.lastIndexOf('\ncreateMonthlyReport().then'));
  const ctx=vm.createContext({
    require(name){
      if(name==='./kings-branding')return {...branding,installDiscordBranding(){}};
      if(name==='path')return path;
      if(name==='./monthly-report-verifier')return require('../monthly-report-verifier');
      if(name==='./monthly-discord-proof'||name==='./discord-milestone-state')return require('../'+name.slice(2));
      if(name==='./official-membership-statistics')return {...require('../official-membership-statistics'),readOfficialState:()=>({membershipObservations:extra.series})};
      return {};
    },
    __dirname:'/isolated',
    process:{argv:extra.argv||[],env:{MONTHLY_REPORT_DISCORD_WEBHOOK_URL:'https://discord.com/api/webhooks/'+webhook+'/mock',DISCORD_BOT_TOKEN:'test-only',...extra.env}},
    console,URL,AbortSignal,
    async fetch(url,options){
      calls.push({url:String(url),method:options.method});
      const p=new URL(url).pathname;
      const body=options.method==='POST' ? (extra.onPost?.(JSON.parse(options.body)) ?? stored) : p.includes('/webhooks/')?{id:webhook,channel_id:channel}:p.endsWith('/messages')?(typeof history==='function'?history(new URL(url)):history):typeof message==='function'?message():message;
      return {ok:true,text:async()=>JSON.stringify(body)};
    }
  });
  vm.runInContext(script,ctx);
  ctx.period=period;ctx.content=content;ctx.stored=stored;
  return {calls,run:expr=>vm.runInContext(expr,ctx)};
}
test('Monthly duplicate lookup rejects invalid, duplicate and incomplete recent history',async()=>{
  for(const [history,error] of [[{},/history unavailable/],[[{...stored,id:'123456789123456790'},stored],/Duplicate official/],
    [Array.from({length:100},()=>({timestamp:'2026-12-02T00:00:00Z'})),/identity unverified/],
    [[{...stored,channel_id:'wrong'}],/identity unverified/]]){
    const s=setup(history);
    await assert.rejects(s.run('findExistingDiscordReport(period)'),error);
    assert.ok(s.calls.every(c=>c.method==='GET'));
  }
  const s=setup([stored]);
  assert.equal((await s.run('findExistingDiscordReport(period)')).existing.id,id);
});
test('Monthly publication proof independently reads exact branded content and target identity',async()=>{
  const expr='verifySentMonthlyReport(stored,{targetChannelId:stored.channel_id,webhook:{id:stored.webhook_id}},period,content)';
  const good=setup([]);
  assert.equal((await good.run(expr)).id,id);
  assert.equal(good.calls.length,1);
  assert.equal(good.calls[0].method,'GET');
  for(const message of [{...stored,content:'wrong'},{...stored,channel_id:'wrong'},{...stored,webhook_id:'wrong'},{...stored,timestamp:'2026-11-30T12:00:00Z'}]){
    const s=setup([],message);
    await assert.rejects(s.run(expr),/readback mismatch|receipt unverified/);
  }
  const s=setup([]);
  await assert.rejects(s.run("verifySentMonthlyReport(null,{},period,content)"),/identity unavailable/);
  assert.equal(s.calls.length,0);
});

test('closed-month incomplete or missing original statistics fail visibly before publication',async()=>{
 for(const [days,code] of [[[],/MONTHLY_REPORT_SOURCE_UNAVAILABLE/],[[{date:'2026-11-01'}],/MONTHLY_REPORT_INCOMPLETE_UTC_COVERAGE/]]){
  const s=setup([]);await assert.rejects(s.run("getPreviousMonth=()=>({start:new Date('2026-11-01T00:00:00Z'),end:new Date('2026-12-01T00:00:00Z'),key:'2026-11',label:'November 2026'});loadStatistics=()=>"+JSON.stringify(days)+";createMonthlyReport()"),code);
  assert.equal(s.calls.length,0);
 }
});
test('Monthly Report workflow never exposes raw private Convoy source pipeline in logs or summaries',()=>{
 const w=fs.readFileSync(path.join(__dirname,'../.github/workflows/monthly-report.yml'),'utf8');
 assert.match(w,/unset GITHUB_STEP_SUMMARY/);assert.match(w,/node "\$script" >\/dev\/null 2>&1/);assert.match(w,/MONTHLY_REPORT_CONVOY_SOURCE_UNAVAILABLE/);
});

test('December cutover preserves historical months and requires every new reporting day',()=>{
 const {expectedDates,statisticsPeriod}=require('../monthly-report-verifier');
 const make=(start,end)=>({start:new Date(start),end:new Date(end)});
 const dec=make('2026-12-01','2027-01-01');
 assert.equal(expectedDates(dec,new Date('2026-12-19'),false).join(','),'2026-12-19');
 assert.equal(expectedDates(dec,new Date('2027-01-01'),true).length,13);
 for(const [start,end,count] of [['2026-11-01','2026-12-01',30],['2027-01-01','2027-02-01',31]]){
  const p=make(start,end);assert.equal(statisticsPeriod(p).start,p.start);assert.equal(expectedDates(p,new Date(end),true).length,count);
 }
 const s=setup([]);
 const result=s.run("verifyCalendarCoverage([{date:'2026-12-19'}],statisticsPeriod({start:new Date('2026-12-01'),end:new Date('2027-01-01')}))");
 assert.equal(result.complete,false);assert.equal(result.expectedDays,13);assert.equal(result.missingDates[0],'2026-12-20');
});

const dec={start:'2026-12-01T00:00:00.000Z',end:'2027-01-01T00:00:00.000Z',key:'2026-12',label:'December 2026'};
const series={version:1,source:'truckersmp-official-v2',days:[
 {date:'2026-12-18',firstAt:'2026-12-18T12:00:00.000Z',lastAt:'2026-12-18T12:00:00.000Z',firstCount:99,lastCount:99},
 {date:'2026-12-21',firstAt:'2026-12-21T12:00:00.000Z',lastAt:'2026-12-21T20:00:00.000Z',firstCount:110,lastCount:111},
 {date:'2026-12-30',firstAt:'2026-12-30T12:00:00.000Z',lastAt:'2026-12-30T20:00:00.000Z',firstCount:115,lastCount:116},
 {date:'2027-01-01',firstAt:'2027-01-01T12:00:00.000Z',lastAt:'2027-01-01T12:00:00.000Z',firstCount:120,lastCount:120}
]};
const decExpr=`({...${JSON.stringify(dec)},start:new Date('${dec.start}'),end:new Date('${dec.end}')})`;
function configureLimited(s, days, existing=[]){
  s.run(`getPreviousMonth=()=>${decExpr};loadStatistics=()=>${JSON.stringify(days)};loadReportState=()=>({publishedMonths:${JSON.stringify(existing)}});loadDriverHistory=()=>({initializedAt:'2026-09-01',events:[{type:'join',occurredAt:'2026-12-21'},{type:'leave',occurredAt:'2026-12-22'}]});getMilestones=()=>[];getDiscordMilestones=()=>({status:'partial',events:[],initializedAt:'2026-12-28T09:00:00.000Z',observedThroughAt:'2026-12-31T23:59:00.000Z'});loadConvoyParticipation=()=>({count:3,confirmedSlotCount:2,source:'retained-verified'});var saved;saveReportState=(value)=>{saved=value}`);
}
test('prospective limited report uses only verified official observations inside the reporting period',()=>{
 const s=setup([],stored,{series});
 const out=s.run(`var p=statisticsPeriod(${decExpr});var c=verifyCalendarCoverage([{date:'2026-12-19'},{date:'2026-12-27'}],p);buildLimitedStatistics(c,p,${JSON.stringify(series)})`);
 assert.equal(out.publicationQuality,'limited');assert.equal(out.recordedDays,2);assert.equal(out.expectedDays,13);
 assert.equal(out.memberObservationDays,2);assert.equal(out.startMembers,110);assert.equal(out.endMembers,116);assert.equal(out.growth,6);
 for(const key of ['peakOnline','peakETS2','peakATS'])assert.equal(out[key],null);
 const no=s.run('buildLimitedStatistics(c,p,undefined)');
 assert.equal(no.startMembers,null);assert.equal(no.endMembers,null);assert.equal(no.growth,null);
 const one=s.run(`buildLimitedStatistics(c,p,${JSON.stringify({...series,days:[{...series.days[1],lastAt:series.days[1].firstAt,lastCount:110}]})})`);
 assert.equal(one.growth,null);
 assert.throws(()=>s.run(`buildLimitedStatistics(c,p,${JSON.stringify({...series,source:'unverified'})})`));
});
test('limited December publication is one normal identity, read back before durable state, no fabricated peaks',async()=>{
 let sent;
 const post=(p)=>{sent={...stored,content:branding.brandMessageContent(p.content)};return sent;};
 const s=setup([],()=>sent,{series,onPost:post});
 configureLimited(s,[{date:'2026-12-19'},{date:'2026-12-27'}]);
 await s.run('createMonthlyReport()');
 assert.match(sent.content,/LIMITED REPORT — incomplete map data/);
 assert.match(sent.content,/First observation: \*\*110\*\*/);
 assert.match(sent.content,/Latest observation: \*\*116\*\*/);
 assert.match(sent.content,/Verified map days: \*\*2\/13\*\*/);
 assert.match(sent.content,/Online peaks, activity and server ranking: \*\*Unavailable/);
 assert.match(sent.content,/Convoys Participated: \*\*3\*\*/);
 assert.match(sent.content,/No new verified Discord milestone publication recorded/);
 assert.doesNotMatch(sent.content,/50-member milestone/);
 assert.doesNotMatch(sent.content,/Highest Online:|End of Month:|Monthly Growth:/);
 assert.ok(sent.content.length<2000);
 const state=s.run('saved.publishedMonths[0]');
 assert.equal(state.publicationQuality,'limited');
 assert.equal(state.mapExpectedDays,13);assert.equal(state.mapRecordedDays,2);
 assert.equal(state.peakOnline,null);assert.equal(state.mostUsedServer,null);
 assert.equal(state.discordMessageId,id);assert.equal(state.driverHistoryComplete,false);
 assert.equal(state.publishedAt,stored.timestamp);assert.match(state.publicationReceipt.contentSha256,/^[a-f0-9]{64}$/);
 assert.equal(state.joined,null);assert.equal(state.recordedDriverMovement.joined,1);
 assert.deepEqual(s.calls.map(c=>c.method),['GET','GET','POST','GET']);
});
test('limited report no-map case permits independently verified sections, existing journal prevents repost, failed readback prevents state',async()=>{
 let sent;
 const post=p=>{sent={...stored,content:branding.brandMessageContent(p.content)};return sent;};
 const s=setup([],()=>sent,{onPost:post});
 configureLimited(s,[]);
 await s.run('createMonthlyReport()');
 assert.match(sent.content,/No verified membership observations available/);
 assert.match(sent.content,/Verified map days: \*\*0\/13\*\*/);
 assert.equal(s.run('saved.publishedMonths[0].growth'),null);
 const repeat=setup([],stored,{series});
 configureLimited(repeat,[],[{key:'2026-12',publicationQuality:'limited'}]);
 await repeat.run('createMonthlyReport()');assert.equal(repeat.calls.length,0);
 const wrong=setup([], {...stored,content:'wrong'},{series,onPost:post});
 configureLimited(wrong,[]);
 await assert.rejects(wrong.run('createMonthlyReport()'),/readback mismatch/);
 assert.equal(wrong.run('saved'),undefined);
});
test('limited policy is prospective and the verifier never calls it full acceptance',()=>{
 const {supportsLimitedReport,LIMITED_REPORT_MARKER}=require('../monthly-report-verifier');
 assert.equal(supportsLimitedReport({start:new Date('2026-11-01')}),false);
 assert.equal(supportsLimitedReport({start:new Date('2026-12-01')}),true);
 assert.match(LIMITED_REPORT_MARKER,/LIMITED REPORT/);
 const verifier=fs.readFileSync(path.join(__dirname,'../monthly-report-verifier.js'),'utf8');
 assert.match(verifier,/Limited Monthly Report: full statistics acceptance remains open/);
 assert.match(verifier,/healthy: issues.length === 0/);
});
test('a later retry recovers an exact existing limited message without repost',async()=>{
 let sent;
 const post=p=>{sent={...stored,content:branding.brandMessageContent(p.content)};return sent;};
 const first=setup([],()=>sent,{series,onPost:post});
 configureLimited(first,[]);await first.run('createMonthlyReport()');
 const retry=setup([sent],sent,{series});
 configureLimited(retry,[]);await retry.run('createMonthlyReport()');
 assert.ok(retry.calls.every(c=>c.method==='GET'));
 assert.equal(retry.run('saved.publishedMonths[0].recoveredFromDiscord'),true);
 assert.equal(retry.run('saved.publishedMonths[0].publicationQuality'),'limited');
 assert.deepEqual(retry.run('JSON.stringify(saved.publishedMonths[0].publicationReceipt)'),first.run('JSON.stringify(saved.publishedMonths[0].publicationReceipt)'));
 assert.equal(retry.run('saved.publishedMonths[0].publishedAt'),stored.timestamp);
});
test('fully covered December retains standard report path',async()=>{
 let sent;
 const post=p=>{sent={...stored,content:branding.brandMessageContent(p.content)};return sent;};
 const full=setup([],()=>sent,{series,onPost:post});
 const days=Array.from({length:13},(_,i)=>({date:'2026-12-'+(19+i),startMembers:110,members:111,peakOnline:4,peakETS2:4,peakATS:0,activitySamples:1,ets2PlayerSamples:4,atsPlayerSamples:0,serverPlayerSamples:{'Simulation 1':4}}));
 configureLimited(full,days);await full.run('createMonthlyReport()');
 assert.doesNotMatch(sent.content,/LIMITED REPORT/);
 assert.match(sent.content,/Highest Online: \*\*4\*\*/);
 assert.equal(full.run('saved.publishedMonths[0].peakOnline'),4);
});


test('offline December preflight separates completed, current and future days without touching Discord or state',async()=>{
 const s=setup([],stored,{series,argv:['--offline-preflight']});
 configureLimited(s,[{date:'2026-12-19'},{date:'2026-12-24'},{date:'2026-12-27'},{date:'2026-12-31'}]);
 s.run("loadConvoyParticipation=()=>{throw Error('offline must not read protected convoy source')};sendReport=()=>{throw Error('offline must not post')};var originalPreflight=buildOfflinePreflight;buildOfflinePreflight=()=>originalPreflight(new Date('2026-12-29T17:00:00Z'))");
 const r=await s.run('createMonthlyReport()');
 assert.equal(r.mode,'offline-preflight');assert.equal(r.month,'2026-12');assert.equal(r.monthClosed,false);
 assert.equal(r.scheduledPublishAt,'2027-01-01T10:00:00.000Z');
 assert.equal(r.statistics.completedDays,10);assert.equal(r.statistics.recordedCompletedDays,3);
 assert.equal(r.statistics.expectedDaysToDate,11);assert.equal(r.statistics.recordedDaysToDate,3);
 assert.equal(r.statistics.fullPeriodExpectedDays,13);assert.equal(r.statistics.currentDayPending,true);
 assert.equal(r.statistics.limitedCandidate,true);assert.equal(r.statistics.fullMapCoverageReady,false);
 assert.equal(r.membership.firstCount,110);assert.equal(r.membership.lastCount,111);assert.equal(r.membership.observedDays,1);
 assert.equal(r.driverMovement.recordedJoins,1);assert.equal(r.driverMovement.fullMonthAccepted,false);
 assert.equal(r.convoyParticipation,'pending-protected-live-source');assert.equal(r.discordUniqueness,'not-checked');
 assert.equal(r.readyToPublish,false);assert.equal(r.fullAcceptance,false);assert.equal(s.run('saved'),undefined);assert.equal(s.calls.length,0);
});
test('offline preflight on first day distinguishes a fully covered closed month from publication readiness',()=>{
 const s=setup([],stored,{series});
 configureLimited(s,Array.from({length:13},(_,i)=>({date:'2026-12-'+(19+i)})),[{key:'2026-12'}]);
 const r=s.run("buildOfflinePreflight(new Date('2027-01-01T09:00:00Z'))");
 assert.equal(r.month,'2026-12');assert.equal(r.monthClosed,true);
 assert.equal(r.statistics.fullMapCoverageReady,true);assert.equal(r.statistics.limitedCandidate,false);
 assert.equal(r.statistics.completedDays,13);assert.equal(r.journalAlreadyPublished,true);
 assert.equal(r.readyToPublish,false);assert.equal(r.fullAcceptance,false);assert.equal(s.calls.length,0);
});
test('offline preflight refuses a simultaneous Discord preview or backfill',async()=>{
 for(const env of [{MONTHLY_REPORT_PREVIEW:'true'},{MONTHLY_REPORT_CONVOY_BACKFILL:'2026-10'}]){
  const s=setup([],stored,{argv:['--offline-preflight'],env});
  await assert.rejects(s.run('createMonthlyReport()'),/cannot be combined/);assert.equal(s.calls.length,0);
 }
});

test('Monthly history checks beyond first page and fails closed on malformed or insufficient coverage',async()=>{
 const {scanMonthlyHistory}=require('../monthly-discord-proof');
 const page=Array.from({length:100},(_,i)=>({...stored,id:String(123456789123458000n-BigInt(i)),content:'Unrelated'}));
 const target={label:'November 2026',start:new Date('2026-11-01'),end:new Date('2026-12-01')};
 const routes=[];
 const get=async route=>{routes.push(route);return routes.length===1?page:[stored];};
 const found=await scanMonthlyHistory(get,channel,webhook,target);
 assert.equal(found.length,1);assert.equal(found[0].id,id);assert.match(routes[1],/before=/);
 await assert.rejects(scanMonthlyHistory(async()=>page,channel,webhook,target,1),/does not cover/);
 await assert.rejects(scanMonthlyHistory(async()=>page,channel,webhook,target,2),/cursor/);
 const both=await scanMonthlyHistory(async route=>route.includes('before=')?[stored]:[{...page[0],content:stored.content},...page.slice(1)],channel,webhook,target);
 assert.equal(both.length,2);
});
test('Monthly new receipt detects changed message, timestamp or webhook; legacy state is not rewritten',()=>{
 const {makeMonthlyReceipt,checkMonthlyReceipt}=require('../monthly-discord-proof');
 const receipt=makeMonthlyReceipt(stored,period,webhook);
 const entry={discordMessageId:id,discordChannelId:channel,publishedAt:stored.timestamp,publicationReceipt:receipt};
 assert.equal(checkMonthlyReceipt(stored,entry,webhook),null);
 for(const change of [{content:'edited'},{timestamp:'2027-01-01T10:00:01.000Z'},{id:channel},{webhook_id:id}])
  assert.equal(checkMonthlyReceipt({...stored,...change},entry,webhook),'monthly-publication-receipt-mismatch');
 assert.equal(checkMonthlyReceipt(stored,{...entry,publicationReceipt:null},webhook),'monthly-publication-receipt-invalid');
});
test('monthly Discord milestone projection excludes migration baselines, includes only published events in period',()=>{
 const S=require('../discord-milestone-state');
 const at='2026-12-28T07:00:00.000Z',at2='2026-12-29T07:00:00.000Z',at3='2026-12-29T07:01:00.000Z';
 const snap=(at,community)=>({at,registerAt:at,community,drivers:72,trials:0,bots:18});
 const baseline=S.initialize({version:2,memberCountAtLastUpdate:110,reachedMilestones:[]},snap(at,633));
 const state=S.acknowledge(S.transition(baseline,snap(at2,700),'100:1'),id,at3);
 const s=setup([]);s.run("readJson=()=>("+JSON.stringify(state)+")");
 const result=s.run('getDiscordMilestones('+decExpr+')');
 assert.equal(result.status,'partial');assert.equal(result.events.length,1);assert.equal(result.events[0].threshold,700);
 s.run("readJson=()=>("+JSON.stringify(baseline)+")");
 assert.equal(s.run('getDiscordMilestones('+decExpr+').events.length'),0);
 s.run('readJson=()=>null');assert.equal(s.run('getDiscordMilestones('+decExpr+').status'),'unavailable');
 assert.equal(s.run("getDiscordMilestones({start:new Date('2026-11-01'),end:new Date('2026-12-01')})"),null);
});
