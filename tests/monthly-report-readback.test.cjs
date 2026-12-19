'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const branding=require('../kings-branding');
const source=fs.readFileSync(path.join(__dirname,'../monthly-report-v2.js'),'utf8');
const channel='123456789123456789',webhook='123456789123456788',id='123456789123456787';
const period={label:'November 2026',end:new Date('2026-12-01T00:00:00Z')};
const content='👑📊 **Kings Logistics — November 2026 Monthly Report**\nActual report';
const stored={id,channel_id:channel,webhook_id:webhook,content:branding.brandMessageContent(content)};
function setup(history, message=stored){
  const calls=[];
  const script=source.slice(0,source.lastIndexOf('\ncreateMonthlyReport().then'));
  const ctx=vm.createContext({
    require(name){
      if(name==='./kings-branding')return {...branding,installDiscordBranding(){}};
      if(name==='path')return path;
      if(name==='./monthly-report-verifier')return require('../monthly-report-verifier');
      return {};
    },
    __dirname:'/isolated',
    process:{env:{MONTHLY_REPORT_DISCORD_WEBHOOK_URL:'https://discord.com/api/webhooks/'+webhook+'/mock',DISCORD_BOT_TOKEN:'test-only'}},
    console,URL,AbortSignal,
    async fetch(url,options){
      calls.push({url:String(url),method:options.method});
      const p=new URL(url).pathname;
      const body=p.includes('/webhooks/')?{id:webhook,channel_id:channel}:p.endsWith('/messages')?history:message;
      return {ok:true,text:async()=>JSON.stringify(body)};
    }
  });
  vm.runInContext(script,ctx);
  ctx.period=period;ctx.content=content;ctx.stored=stored;
  return {calls,run:expr=>vm.runInContext(expr,ctx)};
}
test('Monthly duplicate lookup rejects invalid, duplicate and incomplete recent history',async()=>{
  for(const [history,error] of [[{},/history unavailable/],[[stored,stored],/Duplicate official/],
    [Array.from({length:100},()=>({timestamp:'2026-12-02T00:00:00Z'})),/does not cover month close/],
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
  for(const message of [{...stored,content:'wrong'},{...stored,channel_id:'wrong'},{...stored,webhook_id:'wrong'}]){
    const s=setup([],message);
    await assert.rejects(s.run(expr),/readback mismatch/);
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
