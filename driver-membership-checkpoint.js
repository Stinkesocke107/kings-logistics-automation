'use strict';
// Private, durable observations and exact Discord role audit events.
// Never infer a Kings joining/leaving date from a roster observation.
const {applyMembershipBatch}=require('./driver-membership-history');
const {LOOKBACK}=require('./driver-loyalty-return-evidence');
const ID={test:id=>typeof id==='string'&&/^[1-9]\d{16,19}$/.test(id)};
const atOf=id=>new Date(Number((BigInt(id)>>22n)+1420070400000n)).toISOString();
const iso=s=>typeof s==='string'&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
const ordered=(a,b)=>BigInt(a)<BigInt(b)?-1:BigInt(a)>BigInt(b)?1:0;
const fail=reason=>{const error=Error('Private membership checkpoint invalid or incomplete.');error.checkpointReason=reason;throw error;};
const keys=(obj,expected)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&
  Object.keys(obj).sort().join(',')===expected.split(',').sort().join(',');
function validateCheckpoint(state,roleId,now){
  if(!keys(state,'version,roleId,initializedAt,observedAt,rows')||state.version!==1||
    !ID.test(roleId)||state.roleId!==roleId||!iso(state.initializedAt)||!iso(state.observedAt)||
    state.initializedAt>state.observedAt||state.observedAt>now.toISOString()||!Array.isArray(state.rows))fail('state-shape');
  const ids=new Set(),events=new Set();
  for(const row of state.rows){
    if(!keys(row,'id,original,events,observations')||!ID.test(row.id)||ids.has(row.id)||
      !(row.original===null||(iso(row.original)&&row.original<=state.observedAt))||
      !Array.isArray(row.events)||!Array.isArray(row.observations)||!row.observations.length)fail('row-shape');
    ids.add(row.id);
    let last=null;
    for(const event of row.events){
      if(!keys(event,'id,active,at')||!ID.test(event.id)||events.has(event.id)||
        typeof event.active!=='boolean'||event.at!==atOf(event.id)||event.at>state.observedAt||
        (last&&ordered(last,event.id)>=0))fail('event-shape');
      events.add(event.id);last=event.id;
    }
    let previous=null;
    for(const o of row.observations){
      if(!keys(o,'at,status,joinedAt')||!iso(o.at)||o.at<state.initializedAt||
        o.at>state.observedAt||!['active','not-driver','absent'].includes(o.status)||
        (o.status==='absent'?o.joinedAt!==null:(!iso(o.joinedAt)||o.joinedAt>o.at))||
        (previous&&(previous.at>=o.at||(previous.status===o.status&&previous.joinedAt===o.joinedAt))))fail('observation-shape');
      previous=o;
    }
  }
  return state;
}
function advanceCheckpoint({prior=null,records,members,audit,roleId,now=new Date()}){
  if(!(records instanceof Map)||!Array.isArray(members)||!ID.test(roleId)||
    audit?.complete!==true||!Array.isArray(audit.entries)||!(now instanceof Date)||
    !Number.isFinite(now.getTime()))fail('source-shape');
  const at=now.toISOString(),since=new Date(now.getTime()-LOOKBACK).toISOString();
  if(prior){
    validateCheckpoint(prior,roleId,now);
    if(prior.observedAt<=since||prior.observedAt>=at)
      throw Error('Private membership checkpoint audit overlap unverified.');
  }
  for(const entry of audit.entries)if(!ID.test(entry?.id)||atOf(entry.id)<since)fail('audit-window');
  const recent=applyMembershipBatch({history:new Map(),cursor:null},{...audit,roleId,now}).history;
  const roster=new Map();
  for(const member of members){
    const id=member?.user?.id;
    if(!ID.test(id)||roster.has(id)||typeof member.user.bot!=='boolean'&&member.user.bot!==undefined||
      !Array.isArray(member.roles))fail('roster-shape');
    roster.set(id,member);
  }
  const oldRows=new Map((prior?.rows||[]).map(row=>[row.id,row]));
  const scope=new Set([...oldRows.keys(),...records.keys(),...recent.keys(),
    ...members.filter(m=>!m.user.bot&&m.roles.includes(roleId)).map(m=>m.user.id)]);
  const rows=[];
  for(const id of [...scope].sort(ordered)){
    if(!ID.test(id))fail('identity-shape');
    const before=oldRows.get(id);
    const member=roster.get(id);
    // Known bot role events do not constitute human Driver membership. Do not
    // silently discard any earlier human history or original register record.
    if(member?.user?.bot){
      if(before||records.has(id))fail('registered-bot-conflict');
      continue;
    }
    const date=records.get(id);
    if(records.has(id)&&(!(date instanceof Date)||!Number.isFinite(date.getTime())||date>now))fail('original-date');
    const original=date?date.toISOString():before?.original??null;
    if(before?.original&&before.original!==original)throw Error('Original membership date conflicts with private history.');
    const current=recent.get(id)?.events||[],fresh=new Map(current.map(e=>[e.id,e]));
    for(const old of before?.events||[]){
      if(old.at>=since&&(!fresh.has(old.id)||JSON.stringify(fresh.get(old.id))!==JSON.stringify(old)))
        throw Error('Private membership checkpoint lost or conflicting overlapping audit evidence.');
    }
    const events=[...(before?.events||[])];
    const saved=new Set(events.map(e=>e.id));
    for(const e of current)if(!saved.has(e.id))events.push(e);
    events.sort((a,b)=>ordered(a.id,b.id));
    const status=!member?'absent':member.roles.includes(roleId)?'active':'not-driver';
    if(member&&(typeof member.joined_at!=='string'||!Number.isFinite(Date.parse(member.joined_at))))fail('guild-join-date');
    const joinedAt=member?new Date(member.joined_at).toISOString():null;
    const observations=[...(before?.observations||[])],last=observations.at(-1);
    if(!last||last.status!==status||last.joinedAt!==joinedAt)observations.push({at,status,joinedAt});
    rows.push({id,original,events,observations});
  }
  return validateCheckpoint({version:1,roleId,initializedAt:prior?.initializedAt||at,observedAt:at,rows},roleId,now);
}
function summarizeCheckpoint(state){
  return {tracked:state.rows.length,active:state.rows.filter(r=>r.observations.at(-1).status==='active').length,
    recordedOriginals:state.rows.filter(r=>r.original!==null).length,
    verifiedRoleEvents:state.rows.reduce((n,r)=>n+r.events.length,0),
    observations:state.rows.reduce((n,r)=>n+r.observations.length,0)};
}
module.exports={advanceCheckpoint,validateCheckpoint,summarizeCheckpoint};
