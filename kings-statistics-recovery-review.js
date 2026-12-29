'use strict';
// Offline recovery candidate inspection. No network, writes, synthetic data,
// publication, or claims of authenticated provenance.
const fs=require('node:fs');
const {validateStatisticsDocument}=require('./statistics-source-provenance');
const {statisticsPeriod,expectedDates}=require('./monthly-report-verifier');
function daysOfMonth(month){
  if(typeof month!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))throw Error('Invalid UTC month');
  const [y,m]=month.split('-').map(Number);
  if(y<2020||y>2100)throw Error('Unsupported UTC month');
  return Array.from({length:new Date(Date.UTC(y,m,0)).getUTCDate()},(_,i)=>new Date(Date.UTC(y,m-1,i+1)).toISOString().slice(0,10));
}
function canonical(value){
  if(Array.isArray(value))return value.map(canonical);
  if(value!==null&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])]));
  return value;
}
function fingerprint(day){
  // Order of sampled UTC hours has no semantic meaning, unlike values.
  return JSON.stringify(canonical({...day,sampledHours:[...day.sampledHours].sort()}));
}
function reviewRecovery(month,current,candidates=[],{now=new Date()}={}){
  const calendar=daysOfMonth(month);
  if(!(now instanceof Date)||!Number.isFinite(now.getTime()))throw Error('Invalid review UTC time');
  const [year,number]=month.split('-').map(Number);
  const period={start:new Date(Date.UTC(year,number-1,1)),end:new Date(Date.UTC(year,number,1))};
  // Use exactly the existing Monthly Report's approved reporting boundary.
  // A recovery review concerns completed UTC days only: the current day is
  // provisional, and future days cannot have missing historical observations.
  const reportingStart=statisticsPeriod(period).start.toISOString().slice(0,10);
  const today=now.toISOString().slice(0,10);
  const due=expectedDates(period,now,false);
  const days=due.filter(date=>date<today);
  if(!Array.isArray(candidates)||candidates.length>30)throw Error('Invalid candidate count');
  const existing=new Map(validateStatisticsDocument(current).map(day=>[day.date,day]));
  const sources=candidates.map(doc=>new Map(validateStatisticsDocument(doc).map(day=>[day.date,day])));
  const missing=[],conflicts=[],candidateDates=[],unavailable=[];
  for(const date of days){
    const original=existing.get(date);
    const variants=new Set(sources.filter(source=>source.has(date)).map(source=>fingerprint(source.get(date))));
    if(original){
      if([...variants].some(v=>v!==fingerprint(original)))conflicts.push(date);
      continue;
    }
    missing.push(date);
    if(variants.size>1)conflicts.push(date);
    else if(variants.size===1)candidateDates.push(date);
    else unavailable.push(date);
  }
  return {month,asOfUtc:now.toISOString(),reportingStart,scope:'completed-utc-days',
    expectedDays:days.length,originalDays:days.length-missing.length,
    excludedBeforeReportingStartDates:calendar.filter(date=>date<reportingStart),
    futureDates:calendar.filter(date=>date>=reportingStart&&date>today),
    currentDay:due.includes(today)?today:null,
    currentDayPending:due.includes(today)&&!existing.has(today),
    currentDayObserved:due.includes(today)&&existing.has(today),
    candidateDocuments:candidates.length,missingDates:missing,unavailableDates:unavailable,
    candidateDates,conflictDates:conflicts,
    status:!days.length?'NO_COMPLETED_DAYS':conflicts.length?'CONFLICT_REVIEW_REQUIRED':unavailable.length?'ORIGINAL_SOURCES_MISSING':
      missing.length?'CANDIDATE_PROVENANCE_REVIEW_REQUIRED':'CURRENT_DATE_COVERAGE_PRESENT',
    sourceAuthenticityVerified:false,readyToPublish:false,filesWritten:0};
}
function loadDocument(path){
  return JSON.parse(fs.readFileSync(path,'utf8'));
}
if(require.main===module){
  try{
    const [month,current,...candidates]=process.argv.slice(2);
    if(!current)throw Error('Current file required');
    const result=reviewRecovery(month,loadDocument(current),candidates.map(loadDocument));
    console.log(JSON.stringify(result,null,2));
    if(result.status!=='CURRENT_DATE_COVERAGE_PRESENT')process.exitCode=2;
  }catch{
    console.error('Kings statistics recovery review: INPUT_INVALID_OR_UNAVAILABLE');
    process.exitCode=1;
  }
}
module.exports={daysOfMonth,reviewRecovery};

