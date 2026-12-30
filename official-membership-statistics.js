'use strict';
// Separate official membership observations from the complete player-map history.
// Store only anonymous first/last measurements, never infer missing observations.
const fs=require('fs');
const path=require('node:path');
const SOURCE='truckersmp-official-v2';
const RETENTION=730;
const DAY=86400000;
const FILE=path.join(__dirname,'data','live-tracker-official.json');

function validInstant(value){
  return typeof value==='string' && Number.isFinite(Date.parse(value)) &&
    Date.parse(value)>0 && new Date(value).toISOString()===value;
}
function validCount(value){
  return Number.isSafeInteger(value)&&value>0&&value<=20000;
}
function validateSeries(series){
  if(!series||series.version!==1||series.source!==SOURCE||
     !Array.isArray(series.days)||!series.days.length||series.days.length>RETENTION)
    throw Error('Invalid official membership observation history');
  let previous='';
  for(const entry of series.days){
    if(!entry||!validInstant(entry.firstAt)||!validInstant(entry.lastAt)||
       entry.firstAt.slice(0,10)!==entry.date||entry.lastAt.slice(0,10)!==entry.date||
       entry.date<=previous||entry.firstAt>entry.lastAt||
       !validCount(entry.firstCount)||!validCount(entry.lastCount)||
       (entry.firstAt===entry.lastAt&&entry.firstCount!==entry.lastCount))
      throw Error('Invalid official membership observation day');
    previous=entry.date;
  }
  return series;
}
function readOfficialState(){
  if(!fs.existsSync(FILE))return {};
  const data=JSON.parse(fs.readFileSync(FILE,'utf8'));
  if(!data||typeof data!=='object'||Array.isArray(data)||data.source!==SOURCE||
     data.version!==1||data.sourceMode!=='map-independent')
    throw Error('Invalid saved official Tracker state');
  if(Object.hasOwn(data,'membershipObservations'))validateSeries(data.membershipObservations);
  if(Object.hasOwn(data,'statisticsMilestoneObservation'))validateMilestoneObservation(data.statisticsMilestoneObservation,data.updatedAt);
  return data;
}
function recordMembershipObservation(previous,count,at){
  if(!validInstant(at)||!validCount(count)||Date.parse(at)>Date.now()+5*60000)
    throw Error('Invalid official membership observation');
  const days=previous===undefined?[]:validateSeries(previous).days.map(day=>({...day}));
  const last=days.at(-1),date=at.slice(0,10);
  if(last&&at<last.lastAt)throw Error('Out-of-order official membership observation');
  if(last&&at===last.lastAt&&count!==last.lastCount)throw Error('Conflicting official membership observation');
  if(last&&last.date===date){
    last.lastAt=at; last.lastCount=count;
  }else{
    days.push({date,firstAt:at,firstCount:count,lastAt:at,lastCount:count});
  }
  const cutoff=new Date(Date.parse(date+'T00:00:00.000Z')-(RETENTION-1)*DAY).toISOString().slice(0,10);
  return validateSeries({version:1,source:SOURCE,days:days.filter(day=>day.date>=cutoff)});
}
function prepareMembershipObservation(count,at){
  return recordMembershipObservation(readOfficialState().membershipObservations,count,at);
}
function saveMembershipObservation(series){
  validateSeries(series);
  const old=readOfficialState();
  const last=series.days.at(-1);
  // A full-map run must not impersonate a new official-only server snapshot.
  const base=old.source?old:{version:1,source:SOURCE,sourceMode:'map-independent',
    updatedAt:last.lastAt,vtcMemberCount:last.lastCount,kingsOnline:null,
    allTruckersMpPlayers:null,ets2AllPlayers:null,atsAllPlayers:null,activeTruckersMpServers:null};
  fs.mkdirSync(path.dirname(FILE),{recursive:true});
  fs.writeFileSync(FILE,JSON.stringify({...base,membershipObservations:series},null,2)+'\n','utf8');
}
function membershipChangeField(series){
  if(!series)return {name:'Observed VTC membership change (UTC)',value:'*Unavailable — collecting verified observations.*',inline:false};
  const days=validateSeries(series).days,last=days.at(-1);
  const today=new Date(last.date+'T00:00:00.000Z');
  const starts=[
    ['Today',today],
    ['This Week',new Date(today.getTime()-((today.getUTCDay()+6)%7)*DAY)],
    ['This Month',new Date(Date.UTC(today.getUTCFullYear(),today.getUTCMonth(),1))]
  ];
  const lines=starts.map(([label,start])=>{
    const from=start.toISOString().slice(0,10);
    const entries=days.filter(day=>day.date>=from);
    const first=entries[0],expected=(today-start)/DAY+1;
    const coverage=entries.length+'/'+expected+' UTC days observed';
    if(first.firstAt===last.lastAt)return label+': *Collecting data* ('+coverage+')';
    const delta=last.lastCount-first.firstCount;
    return label+': **'+(delta>0?'+':'')+delta+'** since <t:'+Math.floor(Date.parse(first.firstAt)/1000)+':f> ('+coverage+')';
  });
  return {name:'Observed VTC membership change (UTC)',value:lines.join('\n')+
    '\nNet count difference only; missing intervals are not reconstructed.',inline:false};
}
// The existing statistics field now projects the shared Discord milestone
// state, never the official TruckersMP membership count. The card's own
// timestamp is distinct from the milestone source timestamp.
function readMilestoneState(){
  try{return JSON.parse(fs.readFileSync(path.join(__dirname,'data','milestones.json'),'utf8'));}
  catch{return null;}
}
// Preserve the exact aggregate milestone observation used by this official
// generation, not a mutable later journal and never personal records.
function captureMilestoneObservation(at,state=readMilestoneState()){
  const {readProgress}=require('./discord-milestone-state');
  if(!validInstant(at))throw Error('Invalid milestone projection source time');
  return validateMilestoneObservation({version:1,sourceAt:at,progress:readProgress(state,Date.parse(at))},at);
}
function validateMilestoneObservation(observation,at){
  if(!observation||observation.version!==1||!validInstant(at)||observation.sourceAt!==at||
     !Object.hasOwn(observation,'progress'))throw Error('Invalid official milestone projection');
  const p=observation.progress;
  if(p===null)return observation;
  const {FIRST,STEP,nextThreshold}=require('./discord-milestone-state');
  const keys=['community','drivers','trials','bots','at','nextCommunity','nextDrivers'];
  if(!p||Object.keys(p).length!==keys.length||keys.some(k=>!Object.hasOwn(p,k))||
     !validInstant(p.at)||Date.parse(p.at)>Date.parse(at)||Date.parse(at)-Date.parse(p.at)>3*3600000||
     !['community','drivers','trials','bots'].every(k=>Number.isSafeInteger(p[k])&&p[k]>=0&&p[k]<=20000)||
     p.community<1||p.drivers+p.trials>p.community||p.community+p.bots>20000||
     ![['community','nextCommunity'],['drivers','nextDrivers']].every(([c,k])=>
       Number.isSafeInteger(p[k])&&p[k]>=nextThreshold(c,p[c])&&p[k]<=20000+STEP[c]&&(p[k]-FIRST[c])%STEP[c]===0))
    throw Error('Invalid official milestone projection');
  return observation;
}
function milestoneFieldFromObservation(observation,at){
  const {formatProgress}=require('./discord-milestone-state');
  const p=validateMilestoneObservation(observation,at).progress;
  return {name:'Next Milestone',value:formatProgress(p)+'\n\nLast updated <t:'+Math.floor(Date.parse(at)/1000)+':R>',inline:false};
}
function milestoneField(_vtcMembers,at,state){
  return milestoneFieldFromObservation(captureMilestoneObservation(at,state),at);
}
module.exports={recordMembershipObservation,prepareMembershipObservation,saveMembershipObservation,membershipChangeField,milestoneField,readOfficialState,validateSeries,captureMilestoneObservation,validateMilestoneObservation,milestoneFieldFromObservation};
