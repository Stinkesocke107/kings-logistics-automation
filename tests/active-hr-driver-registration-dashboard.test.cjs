'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {sandbox}=require('./sandbox.cjs');

const AT='2026-11-21T17:05:00Z';
function source(overrides={}){
  return {
    source:'management-private-kings-date-register',registrationChannelActive:true,
    updatedAt:'2026-11-21T16:56:09.702Z',
    currentDrivers:74,registeredKingsDates:74,unregisteredDrivers:0,
    identitySourceCoverage:{
      status:'complete',activeDrivers:74,registered:74,missing:0,
      platformLinksPresent:74,authority:'management-approved-private-discord'
    },
    ...overrides
  };
}
function state(loyalty) {
  return {
    driver:{drivers:[{current:true,joinDate:'2025-01-01'}]},
    driverSummary:{currentDrivers:1,activity:{},tenure:{}},
    driverLoyaltySummary:loyalty,
    loa:{leaves:[]},hr:{reviews:[]},
    hrWeekly:{publishedWeeks:[]},hrReports:{monthlyReports:[]},
    driverWeekly:{publishedWeeks:[]},driverReports:{monthlyReports:[]},
    staff:{history:[]},staffSummary:{currentStaff:3},
    staffReports:{weeklyReports:[],monthlyReports:[]},
    eventReports:{lastSnapshot:[]},
    managementWeekly:{publishedWeeks:[]},managementMonthly:{monthlyReports:[]}
  };
}

test('active fixed HR embed shows verified Discord Driver registration beside separate VTC totals',()=>{
  const s=sandbox('leadership-dashboard.js');
  const built=s.run('buildHr('+JSON.stringify(state(source()))+','+Date.parse(AT)+')');
  const live=built.fields.find(f=>f.name==='🔵 VTC Driver & HR Overview');
  assert.ok(live.value.includes('VTC Drivers **1**'));
  const register=built.fields.find(f=>f.name==='🗂️ Kings Driver Registration — HR Review');
  assert.ok(register);
  assert.ok(register.value.includes('Active Discord Kings Drivers registered **74/74**'));
  assert.ok(register.value.includes('Needs HR registration review **0**'));
  assert.ok(register.value.includes('Original Kings dates and rejoin decisions require human Management confirmation'));
  assert.ok(register.value.length<1024,'Discord embed field size');
  assert.ok(!register.value.includes('discord_id:'));
});

test('two missing original Kings registrations are flagged in fixed HR embed without personal records',()=>{
  const s=sandbox('leadership-dashboard.js');
  const summary=source({
    registeredKingsDates:72,unregisteredDrivers:2,
    identitySourceCoverage:{...source().identitySourceCoverage,status:'incomplete',registered:72,missing:2}
  });
  const built=s.run('buildHr('+JSON.stringify(state(summary))+','+Date.parse(AT)+')');
  const text=built.fields.find(f=>f.name.includes('Kings Driver Registration')).value;
  assert.ok(text.includes('72/74'));
  assert.ok(text.includes('Needs HR registration review **2**'));
  assert.ok(!text.includes('123456789012345678'));
});

test('source absent or stale never presents zero pending or an invented date in live HR embed',()=>{
  const s=sandbox('leadership-dashboard.js');
  for(const candidate of [null,
    source({updatedAt:'2026-10-11T01:00:00Z'}),
    source({source:'discord-guild-joined_at'}),
    source({currentDrivers:111}),
    source({registrationChannelActive:false})]){
    const rendered=s.run('buildHr('+JSON.stringify(state(candidate))+','+Date.parse(AT)+')');
    const text=rendered.fields.find(f=>f.name.includes('Kings Driver Registration')).value;
    assert.ok(text.includes('Unavailable / stale'));
    assert.ok(!text.includes('74/74'));
    assert.ok(!text.includes('Needs HR registration review **0**'));
  }
});

test('active Leadership workflow imports read-only authoritative source and uses existing fixed HR message',()=>{
  const root=path.resolve(__dirname,'..');
  const sourceCode=fs.readFileSync(path.join(root,'leadership-dashboard.js'),'utf8');
  assert.match(sourceCode,/assessHrDriverRegistration\(data\.driverLoyaltySummary,now\)/);
  assert.match(sourceCode,/driver-loyalty-roles-summary\.json/);
  assert.match(sourceCode,/hr: buildHr\(data\)/);
  const workflow=fs.readFileSync(path.join(root,'.github','workflows','leadership-dashboard.yml'),'utf8');
  assert.match(workflow,/node leadership-dashboard\.js/);
  assert.match(workflow,/node --check hr-driver-register-status\.js/);
  assert.doesNotMatch(workflow,/node hr-leadership\.js/);
});

test('fixed HR and Driver views use the same verified aggregate and mark legacy periods as historical',()=>{
  const sb=sandbox('leadership-dashboard.js');
  const data=state(source());
  data.driverWeekly.publishedWeeks=[{key:'2026-W43',currentDrivers:99,joined:2,left:1,netGrowth:1,openReviews:1,restored:0}];
  data.hrWeekly.publishedWeeks=[{key:'2026-W43',currentDrivers:99,joined:2,left:1,netGrowth:1,hrReviews30d:1}];
  for(const name of ['buildDriver','buildHr']){
    const result=sb.run(name+'('+JSON.stringify(data)+','+Date.parse(AT)+')');
    const printed=JSON.stringify(result);
    assert.match(printed,/Active Discord Kings Drivers registered \*\*74\/74\*\*/);
    assert.match(printed,/Historical VTC report \(not a current recruiting statistic\)/);
    assert.match(printed,/current period is unverified/);
    const stale=sb.run(name+'('+JSON.stringify(state(null))+','+Date.parse(AT)+')');
    assert.match(JSON.stringify(stale),/Unavailable \/ stale/);
    assert.doesNotMatch(JSON.stringify(stale),/Needs HR registration review \*\*0\*\*/);
  }
});


test('private recruiting field separates current and closed UTC periods, limits rows and never grants awards',()=>{
  const sb=sandbox('leadership-dashboard.js');
  const data=JSON.stringify(state(source()));
  const embed=sb.run(`buildHr(${data},${Date.parse(AT)},{
    current:{period:'2026-11',firstAdmissions:8,returns:2,authority:'confirmed-records-only',
      conflictingTickets:1,conflictingFirstIdentities:2,unattributedFirst:0,unverifiedFirstMembership:0,unverifiedReturnMembership:0,conflictingReturns:0,
      byRecruiter:new Map(Array.from({length:8},(_,i)=>[String(123456789012345670n+BigInt(i)),1]))},
    closed:{period:'2026-10',firstAdmissions:0,returns:4,authority:'confirmed-records-only',
      byRecruiter:new Map(),conflictingTickets:1,conflictingFirstIdentities:2,unattributedFirst:0,unverifiedFirstMembership:0,unverifiedReturnMembership:0,conflictingReturns:0}
  })`);
  const field=embed.fields.find(f=>f.name.includes('Confirmed Recruiting'));
  assert.match(field.value,/2026-11 UTC.*First admissions \*\*8\*\*.*Returns \(separate\) \*\*2\*\*/);
  assert.match(field.value,/2026-10 UTC.*First admissions \*\*0\*\*.*Returns \(separate\) \*\*4\*\*/);
  assert.match(field.value,/<@123456789012345670>/);
  assert.match(field.value,/\+2 other recruiters/);
  assert.match(field.value,/no automatic award/);
  assert.match(field.value,/Evidence conflict \/ missing proof; review required/);
  assert.ok(field.value.length<=1024);
  assert.doesNotMatch(JSON.stringify(sb.run('buildHr('+data+')')),/123456789012345670/);
  assert.doesNotMatch(JSON.stringify(sb.run('buildDriver('+data+')')),/123456789012345670/);
});

test('private publishing blocks missing, mismatched and unverified source or bot and only invokes one verified delivery',async()=>{
  const sb=sandbox('leadership-dashboard.js');
  const result=await sb.run(`(async()=>{
    let audits=0,writes=0;
    const c=CHANNELS.hr,bot='123456789012345678';
    const options={botId:bot,log:()=>{},publish:async()=>{writes++;}};
    const audit=async({channelId,privateRecruitingSink})=>{
      audits++;await privateRecruitingSink({sourceChannelId:channelId,botId:bot});
      return {status:'partial-evidence'};
    };
    const results=[];
    results.push(await publishPrivateHr({...options,channelId:'',audit}));
    results.push(await publishPrivateHr({...options,channelId:'123456789012345679',audit}));
    results.push(await publishPrivateHr({...options,channelId:c,audit:async()=>{throw Error('denied');}}));
    results.push(await publishPrivateHr({...options,channelId:c,audit:async({privateRecruitingSink})=>{
      await privateRecruitingSink({sourceChannelId:c,botId:'123456789012345679'});
    }}));
    results.push(await publishPrivateHr({...options,channelId:c,audit}));
    return {results,audits,writes};
  })()`);
  assert.deepEqual(JSON.parse(JSON.stringify(result)),{results:[false,false,false,false,true],audits:1,writes:1});
});

test('closed recruiting period flags ties, one candidate, zero and unresolved proof without selecting an award',()=>{
  const sb=sandbox('leadership-dashboard.js');
  const results=sb.run(`(()=>{
    const period=(entries,overrides={})=>({period:'2026-11',authority:'confirmed-records-only',
      firstAdmissions:entries.reduce((n,[,v])=>n+v,0),returns:0,byRecruiter:new Map(entries),
      conflictingTickets:0,conflictingFirstIdentities:0,unattributedFirst:0,unverifiedFirstMembership:0,
      unverifiedReturnMembership:0,conflictingReturns:0,...overrides});
    const a='123456789012345670',b='123456789012345671';
    const current=period([]);
    return [period([[a,2],[b,2]]),period([[a,2],[b,1]]),period([]),
      period([[a,2]],{unverifiedFirstMembership:1})].map(closed=>renderPrivateRecruiting({current,closed}));
  })()`);
  assert.match(results[0],/Tie: 2 leading recruiters/);
  assert.match(results[1],/One leading candidate; CEO review required/);
  assert.match(results[2],/No confirmed candidate/);
  assert.match(results[3],/Evidence conflict \/ missing proof; review required/);
});

test('Discord-only fixed HR card shows the verified closed week separately without recruiter identities or shared HR evidence',()=>{
  const sb=sandbox('leadership-dashboard.js');
  const data=state(source());data.driver.source='discord-kings-driver-role';data.driverSummary.source='discord-kings-driver-role';
  sb.context.data=data;
  const result=sb.run(`(()=>{
    const now=Date.parse('2027-01-04T12:00:00Z');
    const period=(key,overrides={})=>({period:key,authority:'confirmed-records-only',
      firstAdmissions:0,returns:0,byRecruiter:new Map(),conflictingTickets:0,conflictingFirstIdentities:0,
      unattributedFirst:0,unverifiedFirstMembership:0,unverifiedReturnMembership:0,conflictingReturns:0,...overrides});
    const week=period('2026-12-28',{firstAdmissions:2,returns:1,unattributedFirst:1,conflictingReturns:1,
      conflictingTickets:2,byRecruiter:new Map([['123456789012345670',2]])});
    const projection={checkedAt:'2027-01-04T12:00:00Z',week,current:period('2027-01'),closed:period('2026-12')};
    const embed=buildHr(data,now,projection);
    const weekly=embed.fields.find(f=>f.name.includes('Last Completed Week — HR evidence')).value;
    return {weekly,monthly:embed.fields.find(f=>f.name.includes('Confirmed Recruiting')).value,
      noSource:renderPrivateRecruitingWeek(null,now),
      stale:renderPrivateRecruitingWeek({...projection,checkedAt:'2027-01-04T10:00:00Z'},now),
      driver:buildDriver(data,now),management:buildManagement(data,null,null,null,null,now),
      badPeriod:()=>renderPrivateRecruitingWeek({...projection,week:{...week,period:'2027-01-04'}},now),
      badCount:()=>renderPrivateRecruitingWeek({...projection,week:{...week,firstAdmissions:3}},now)};
  })()`);
  assert.match(result.weekly,/2026-12-28 – 2027-01-03 UTC.*Confirmed first admissions \*\*2\*\*.*Confirmed returns \(separate\) \*\*1\*\*/);
  assert.match(result.weekly,/Pending evidence review: first \*\*1\*\* \/ returns \*\*1\*\*/);
  assert.match(result.weekly,/historical coverage not guaranteed/);
  assert.doesNotMatch(result.weekly,/123456789012345670|Recruiter of the Month/);
  assert.match(result.monthly,/Recruiter of the Month \(closed\)/);
  assert.match(result.noSource,/Unavailable/);
  assert.match(result.stale,/Unavailable/);
  assert.throws(result.badPeriod,/period does not reconcile/);
  assert.throws(result.badCount,/totals do not reconcile/);
  assert.doesNotMatch(JSON.stringify([result.driver,result.management]),/Confirmed first admissions|123456789012345670/);
});
