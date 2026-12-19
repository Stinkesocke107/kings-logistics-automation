'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {
  readStatisticsDocument,validateStatisticsDocument,validDay,validateStatisticsLiveSnapshot
}=require('../statistics-source-provenance');
const root=path.resolve(__dirname,'..');

function fixture(t,content){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kings-stat-provenance-'));
  t.after(()=>fs.rmSync(dir,{force:true,recursive:true}));
  const file=path.join(dir,'statistics.json');
  if(content!==undefined)fs.writeFileSync(file,content,'utf8');
  return file;
}
function hour(date,h=12){return date+'T'+String(h).padStart(2,'0')+':00:00.000Z';}
function original(date='2026-11-18'){
  return {date,startMembers:110,members:110,peakOnline:2,peakETS2:2,peakATS:0,
    activitySamples:1,ets2PlayerSamples:2,atsPlayerSamples:0,
    serverPlayerSamples:{'ETS2 — Simulation 1':2},sampledHours:[hour(date)]};
}
test('last known published production Kings statistics history has genuine UTC hourly evidence',()=>{
  const file=path.join(root,'data/statistics.json');
  const raw=readStatisticsDocument(file);
  assert.ok(validateStatisticsDocument(raw).length>30);
  assert.ok(typeof raw.updatedAt==='string');
  assert.ok(raw.history.every(x=>x.activitySamples===x.sampledHours.length));
});
test('missing first-run Statistics state stays empty, while monthly requirement fails closed',t=>{
  const file=fixture(t);
  assert.deepEqual(readStatisticsDocument(file,{allowMissing:true}),{history:[]});
  assert.throws(()=>readStatisticsDocument(file),/verified history is missing/);
});
test('corrupt saved statistics may never be converted to a fake empty reset',t=>{
  for(const raw of ['{bad','null','[]','{}','{"history":null}','{"history":[{}]}']){
    assert.throws(()=>readStatisticsDocument(fixture(t,raw)),/unreadable|invalid structure|lacks|invalid UTC day/);
  }
});
test('no empty or synthetic day may close the monthly calendar with a fabricated zero',t=>{
  for(const bad of [
    {...original(),sampledHours:[],activitySamples:0},
    {...original(),sampledHours:[],activitySamples:1},
    {...original(),sampledHours:[hour('2026-11-17')]},
    {...original(),sampledHours:[hour('2026-11-18'),hour('2026-11-18')],activitySamples:2},
    {...original(),sampledHours:[hour('2026-11-18',24)]},
    {...original(),activitySamples:-1},
    {...original(),peakOnline:null},
    {...original(),serverPlayerSamples:{x:-1}},
  ]){
    assert.throws(()=>readStatisticsDocument(fixture(t,JSON.stringify({history:[bad]}))),
      /lacks original|invalid or duplicated|unverified/);
  }
});
test('UTC invalid dates and duplicate existing dates are never accepted',t=>{
  for(const bad of ['2026-02-30','2026-13-01','2026-00-10','2026-11-31','n/a'])
    assert.equal(validDay(bad),false,bad);
  const duplicated={history:[original(),original()]};
  assert.throws(()=>readStatisticsDocument(fixture(t,JSON.stringify(duplicated))),/duplicate UTC day/);
});
test('monthly publisher and independent verifier consume the same validated source, without webhook URL logs',()=>{
  for(const file of ['statistics.js','monthly-report-v2.js','monthly-report-verifier.js']){
    const code=fs.readFileSync(path.join(root,file),'utf8');
    assert.ok(code.includes("require('./statistics-source-provenance')"),file);
    assert.ok(code.includes('readStatisticsDocument('),file);
  }
  const verifier=fs.readFileSync(path.join(root,'monthly-report-verifier.js'),'utf8');
  assert.doesNotMatch(verifier,/GET \$\{url\}/);
  assert.doesNotMatch(verifier,/console\.error\(\s*error\s*\)/);
  const stats=fs.readFileSync(path.join(root,'statistics.js'),'utf8');
  assert.doesNotMatch(stats,/console\.error\(\s*error\s*\)/);
});

test('verified Tracker snapshot must have real bounded totals and complete server coverage',()=>{
  const now=Date.now();
  const valid={version:2,updatedAt:new Date(now-10000).toISOString(),
    members:110,online:2,ets2Online:1,atsOnline:1,
    activeServers:[
      {game:'ETS2',name:'Simulation 1',online:1,isEvent:false},
      {game:'ATS',name:'US Simulation',online:1,isEvent:false}
    ]};
  assert.equal(validateStatisticsLiveSnapshot(valid,now),valid);
  for(const bad of [
    {...valid,online:null},{...valid,online:0},
    {...valid,online:3},{...valid,online:111},
    {...valid,atsOnline:null},{...valid,activeServers:[]},
    {...valid,activeServers:undefined},
    {...valid,activeServers:[valid.activeServers[0],valid.activeServers[0],valid.activeServers[1]]},
    {...valid,activeServers:[{...valid.activeServers[0],online:null},valid.activeServers[1]]},
    {...valid,updatedAt:new Date(now+10*60000).toISOString()},
    {...valid,updatedAt:new Date(now-30*60000).toISOString()}
  ])assert.throws(()=>validateStatisticsLiveSnapshot(bad,now),
    /unverified|disagree|missing|invalid|counted twice|stale|coverage/);
});


test('deep integrity reports missing daily observations even if member totals agree',()=>{
  const {checkStatistics}=require('../data-integrity');
  const rows=[original('2026-11-18'),original('2026-12-19')];
  const issues=[],checks=[];
  checkStatistics({statistics:{history:rows,allTime:{peakOnline:2,peakETS2:2,peakATS:0}}},issues,checks);
  assert.deepEqual(issues.find(x=>x.id==='integrity-statistics-history-gaps')?.details,{missingDays:30,gapCount:1});
  assert.equal(issues.some(x=>x.id==='integrity-statistics-continuity'),false);
  assert.equal(checks.find(x=>x.check==='statistics-history-gaps').ok,false);
});
test('deep integrity differentiates a gap from inconsistent adjacent member totals',()=>{
  const {checkStatistics}=require('../data-integrity');
  const rows=[original('2026-11-18'),{...original('2026-12-19'),startMembers:109,members:109},{...original('2026-12-20'),startMembers:108,members:108}];
  const issues=[],checks=[];
  const before=JSON.stringify(rows);
  checkStatistics({statistics:{history:rows,allTime:{peakOnline:2,peakETS2:2,peakATS:0}}},issues,checks);
  assert.equal(issues.filter(x=>x.id==='integrity-statistics-history-gaps').length,1);
  assert.equal(issues.filter(x=>x.id==='integrity-statistics-continuity').length,1);
  assert.equal(JSON.stringify(rows),before);
  const onlyGap=[],gapChecks=[];
  checkStatistics({statistics:{history:rows.slice(0,2),allTime:{peakOnline:2,peakETS2:2,peakATS:0}}},onlyGap,gapChecks);
  assert.equal(onlyGap.some(x=>x.id==='integrity-statistics-continuity'),false);
});
test('deep integrity rejects invalid calendar dates, without inferring gaps from invalid dates',()=>{
  const {checkStatistics}=require('../data-integrity');
  const issues=[],checks=[];
  checkStatistics({statistics:{history:[original('2026-02-30'),original('2026-03-01')],allTime:{peakOnline:2,peakETS2:2,peakATS:0}}},issues,checks);
  assert.equal(issues.find(x=>x.id==='integrity-statistics-date-series')?.severity,'critical');
  assert.equal(checks.find(x=>x.check==='statistics-history-gaps').ok,false);
  assert.equal(issues.some(x=>x.id==='integrity-statistics-history-gaps'),false);
});
