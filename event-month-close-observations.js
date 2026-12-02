'use strict';
// Bounded encrypted monthly observations, not proof of complete history or
// a published report. The last visible snapshot is not the final month total.
const {summarizePeriod,monthPeriod}=require('./event-durable-history');
const {trustedInvitationObservation}=require('./event-invitation-tracker-source');
const MAX_MONTHS=120;
const MONTH=/^\d{4}-(0[1-9]|1[0-2])$/;
const COUNT_KEYS=['participated','confirmedSlots','undatedRegistered','cancelled','retained'];
const TYPE_KEYS=['kings','partner','external','unclassified'];
function fail(){throw Error('Protected Event monthly observation invalid');}
function instant(value){
  if(typeof value!=='string'||!Number.isFinite(Date.parse(value))||
    new Date(value).toISOString()!==value)fail();
  return Date.parse(value);
}
function count(n){return Number.isSafeInteger(n)&&n>=0&&n<=100000;}
function exact(x,keys){return x&&typeof x==='object'&&!Array.isArray(x)&&
  Object.keys(x).sort().join(',')===keys.slice().sort().join(',');}
function validateClose(row){
  if(!exact(row,['key','observedAt','revision','claims'])||!MONTH.test(row.key)||
    !Number.isSafeInteger(row.revision)||row.revision<1)fail();
  const time=instant(row.observedAt);
  const p=monthPeriod(row.key);
  if(time<Number(p.end))fail();
  const c=row.claims;
  if(!exact(c,[...COUNT_KEYS,'types','historyComplete','attendanceVerified'])||
    COUNT_KEYS.some(k=>!count(c[k]))||
    !exact(c.types,TYPE_KEYS)||TYPE_KEYS.some(k=>!count(c.types[k]))||
    TYPE_KEYS.reduce((n,k)=>n+c.types[k],0)!==c.participated||
    c.confirmedSlots>c.participated||c.retained>c.participated||
    c.historyComplete!==false||c.attendanceVerified!==false)fail();
  return row;
}
function validateInvitation(row){
  if(!exact(row,['key','observation'])||!MONTH.test(row.key))fail();
  const t=instant(row.observation?.observedAt);
  if(row.observation.observedAt.slice(0,7)!==row.key||
    !trustedInvitationObservation(row.observation,t))fail();
  return row;
}
function validateSeries(rows,validate){
  if(!Array.isArray(rows)||rows.length>MAX_MONTHS)fail();
  let prev='';
  for(const row of rows){
    validate(row);
    if(row.key<=prev)fail();
    prev=row.key;
  }
  return rows;
}
function validateMonthlyState(state){
  if(state.eventMonthClosures!==undefined)validateSeries(state.eventMonthClosures,validateClose);
  if(state.invitationMonthObservations!==undefined)validateSeries(state.invitationMonthObservations,validateInvitation);
}
function upsert(rows,row){
  const next=rows.filter(x=>x.key!==row.key).concat(row).sort((a,b)=>a.key.localeCompare(b.key));
  // Do not silently drop old evidence at the retention boundary.
  if(next.length>MAX_MONTHS)fail();
  return next;
}
function nextMonthClosures(previous,ledger){
  const rows=validateSeries(previous??[],validateClose);
  const now=instant(ledger.observedAt);
  const d=new Date(now);
  const key=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()-1,1)).toISOString().slice(0,7);
  const keys=[...new Set([...rows.map(x=>x.key),key])].sort();
  let result=rows;
  for(const k of keys){
    const old=rows.find(x=>x.key===k);
    if(old&&instant(old.observedAt)>now)fail();
    const p=summarizePeriod(ledger,monthPeriod(k),now);
    const claims=Object.fromEntries([...COUNT_KEYS,'types','historyComplete','attendanceVerified'].map(field=>[field,p[field]]));
    if(old&&JSON.stringify(old.claims)===JSON.stringify(claims))continue;
    const record=validateClose({key:k,observedAt:ledger.observedAt,revision:(old?.revision??0)+1,claims});
    result=upsert(result,record);
  }
  return validateSeries(result,validateClose);
}
function nextInvitationMonths(previous,observation){
  const rows=validateSeries(previous??[],validateInvitation);
  const key=observation?.observedAt?.slice(0,7);
  const row=validateInvitation({key,observation});
  const time=instant(observation.observedAt);
  const last=rows.at(-1);
  if(last&&time<instant(last.observation.observedAt))fail();
  if(last&&time===instant(last.observation.observedAt)){
    if(JSON.stringify(last.observation)!==JSON.stringify(observation))fail();
    return rows;
  }
  return validateSeries(upsert(rows,row),validateInvitation);
}
module.exports={validateMonthlyState,nextMonthClosures,nextInvitationMonths};
