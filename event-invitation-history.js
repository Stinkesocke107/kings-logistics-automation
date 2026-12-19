'use strict';
// Private observed source claims. Never used as proof of a real invitation,
// attendance, Staff approval, or permission to write to Discord.
const {MODES,trustedInvitationObservation}=require('./event-invitation-tracker-source');
const ID=/^[1-9]\d{15,20}$/,EVENT=/^[1-9]\d{0,12}$/;
const responses=new Set(['accepted','declined','pending','not-recorded']);
function fail(){throw Error('Protected invitation source history unverified');}
const exact=(x,fields)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===fields.slice().sort().join(',');
function instant(v){if(typeof v!=='string'||!Number.isFinite(Date.parse(v))||new Date(v).toISOString()!==v)fail();return Date.parse(v);}
function validateRows(rows,now,history){
 if(!Array.isArray(rows)||rows.length>(history?1500:300))fail();
 const threads=new Set(),messages=new Set();let total=0;
 for(const x of rows){
  if(!exact(x,['threadId','eventId','lifecycle','centerLinked','malformedReplies','replies',...(history?['firstSeenAt','lastSeenAt']:[])])||
   typeof x.threadId!=='string'||!ID.test(x.threadId)||threads.has(x.threadId)||
   (x.eventId!==null&&(typeof x.eventId!=='string'||!EVENT.test(x.eventId)))||
   (x.lifecycle!==null&&!MODES.includes(x.lifecycle))||typeof x.centerLinked!=='boolean'||(x.centerLinked&&x.eventId===null)||
   !Number.isSafeInteger(x.malformedReplies)||x.malformedReplies<0||!Array.isArray(x.replies)||
   x.replies.length+x.malformedReplies>499)fail();
  threads.add(x.threadId);
  if(history&&(instant(x.firstSeenAt)>instant(x.lastSeenAt)||instant(x.lastSeenAt)>now))fail();
  for(const entry of x.replies){
   if(!exact(entry,['messageId','vtcId','response'])||typeof entry.messageId!=='string'||!ID.test(entry.messageId)||entry.messageId===x.threadId||messages.has(entry.messageId)||
    typeof entry.vtcId!=='string'||!EVENT.test(entry.vtcId)||!responses.has(entry.response))fail();
   messages.add(entry.messageId);if(++total>50000)fail();
  }
 }
 return rows;
}
function reconcile(rows,observation,now,legacy=false){
 if(!trustedInvitationObservation(observation,now))fail();
 const c={convoyThreads:rows.length,invitedVtcs:0,ongoingThreads:0,doneThreads:0,completedThreads:0,tagIssues:0,malformedReplies:0,duplicateVtcReplies:0,eventLinksRecorded:0,eventLinksMissing:0,duplicateConvoyEvents:0,linkedToCenter:0,recordedAccepted:0,recordedDeclined:0,recordedPending:0,replyNotRecorded:0};
 const events=new Set();
 for(const x of rows){
  if(x.lifecycle===null)c.tagIssues++;else c[['ongoingThreads','doneThreads','completedThreads'][MODES.indexOf(x.lifecycle)]]++;
  if(x.eventId===null)c.eventLinksMissing++;
  else{c.eventLinksRecorded++;if(events.has(x.eventId))c.duplicateConvoyEvents++;events.add(x.eventId);}
  if(x.centerLinked)c.linkedToCenter++;
  c.malformedReplies+=x.malformedReplies;const vtcs=new Map();
  for(const y of x.replies){
   if(vtcs.has(y.vtcId)){c.duplicateVtcReplies++;if(legacy)continue;}
   else vtcs.set(y.vtcId,new Set());
   if(legacy||y.response!=='not-recorded')vtcs.get(y.vtcId).add(y.response);
  }
  for(const labels of vtcs.values()){
   c.invitedVtcs++;
   const response=labels.size===1?[...labels][0]:'not-recorded';
   c[{accepted:'recordedAccepted',declined:'recordedDeclined',pending:'recordedPending','not-recorded':'replyNotRecorded'}[response]]++;
  }
 }
 if(Object.keys(c).some(k=>c[k]!==observation[k]))fail();
}
function validateInvitationHistory(history,observation){
 if(!exact(history,['version','observedAt','rows','sourceClaimsOnly','decisionsVerified'])||![1,2].includes(history.version)||history.sourceClaimsOnly!==true||history.decisionsVerified!==false||history.observedAt!==observation?.observedAt)fail();
 const now=instant(history.observedAt);validateRows(history.rows,now,true);
 reconcile(history.rows.filter(x=>x.lastSeenAt===history.observedAt),observation,now,history.version===1);
 return history;
}
function nextInvitationHistory(previous,previousObservation,snapshot,observation){
 if(!exact(snapshot,['version','observedAt','rows'])||snapshot.version!==1||snapshot.observedAt!==observation?.observedAt)fail();
 const now=instant(snapshot.observedAt);validateRows(snapshot.rows,now,false);reconcile(snapshot.rows,observation,now);
 if(previous){
  validateInvitationHistory(previous,previousObservation);
  if(instant(previous.observedAt)>now)fail();
 }
 const rows=new Map((previous?.rows||[]).map(x=>[x.threadId,x]));
 for(const x of snapshot.rows)rows.set(x.threadId,{...x,firstSeenAt:rows.get(x.threadId)?.firstSeenAt||snapshot.observedAt,lastSeenAt:snapshot.observedAt});
 const next={version:2,observedAt:snapshot.observedAt,sourceClaimsOnly:true,decisionsVerified:false,rows:[...rows.values()].sort((a,b)=>a.threadId.localeCompare(b.threadId))};
 if(previous?.observedAt===snapshot.observedAt&&JSON.stringify(next)!==JSON.stringify(previous))fail();
 return validateInvitationHistory(next,observation);
}
module.exports={nextInvitationHistory,validateInvitationHistory};
