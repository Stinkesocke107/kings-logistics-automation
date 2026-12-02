'use strict';
// Offline recovery candidate inspection. No network, writes, synthetic data,
// publication, or claims of authenticated provenance.
const fs=require('node:fs');
const {validateStatisticsDocument}=require('./statistics-source-provenance');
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
function reviewRecovery(month,current,candidates=[]){
  const days=daysOfMonth(month);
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
  return {month,expectedDays:days.length,originalDays:days.length-missing.length,
    candidateDocuments:candidates.length,missingDates:missing,unavailableDates:unavailable,
    candidateDates,conflictDates:conflicts,
    status:conflicts.length?'CONFLICT_REVIEW_REQUIRED':unavailable.length?'ORIGINAL_SOURCES_MISSING':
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
