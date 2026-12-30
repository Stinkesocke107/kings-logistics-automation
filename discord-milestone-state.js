'use strict';
// Aggregate only. Discord humans include Drivers and Trials, but not bots;
// the second cohort requires a complete current Kings Driver register.
const SOURCE='discord-community-and-registered-drivers';
const COHORTS=Object.freeze(['community','drivers']);
const FIRST={community:600,drivers:100},STEP={community:100,drivers:50};
const ID=/^[1-9]\d{16,19}$/;
const count=n=>Number.isSafeInteger(n)&&n>=0&&n<=20000;
const instant=s=>typeof s==='string'&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
const threshold=(cohort,n)=>COHORTS.includes(cohort)&&count(n)&&n>=FIRST[cohort]&&(n-FIRST[cohort])%STEP[cohort]===0;
const key=(cohort,n)=>cohort+':'+n;
function thresholds(cohort,n){
 const values=[];for(let i=FIRST[cohort];i<=n;i+=STEP[cohort])values.push(i);return values;
}
function nextThreshold(cohort,n){return n<FIRST[cohort]?FIRST[cohort]:FIRST[cohort]+(Math.floor((n-FIRST[cohort])/STEP[cohort])+1)*STEP[cohort];}
function validateSnapshot(s){
 if(!s||!instant(s.at)||!instant(s.registerAt)||Date.parse(s.registerAt)>Date.parse(s.at)||
    Date.parse(s.at)-Date.parse(s.registerAt)>3*3600000||
    !['community','drivers','trials','bots'].every(k=>count(s[k]))||
    s.community<1||s.drivers+s.trials>s.community||s.community+s.bots>20000||
    (Object.hasOwn(s,'boosterMembers')&&s.boosterMembers!==null&&
      (!count(s.boosterMembers)||s.boosterMembers>s.community)))
   throw Error('Discord milestone observation invalid or register source stale.');
 return s;
}
function validateLegacy(s){
 if(!s||s.version!==2||!count(s.memberCountAtLastUpdate)||!Array.isArray(s.reachedMilestones)||
    s.reachedMilestones.some(n=>!Number.isSafeInteger(n)||n<150||n>1000||n%50!==0)||
    new Set(s.reachedMilestones).size!==s.reachedMilestones.length)
   throw Error('Legacy milestone state invalid; refusing reset.');
 return s;
}
function validateState(s){
 if(!s||s.version!==3||s.source!==SOURCE||!instant(s.initializedAt)||!instant(s.updatedAt)||
    !Array.isArray(s.reached)||!Object.hasOwn(s,'pending'))throw Error('Discord milestone state invalid; refusing reset.');
 validateSnapshot(s.snapshot);validateLegacy(s.legacyTruckersMP);
 if(s.recent!==undefined){if(!Array.isArray(s.recent)||s.recent.length>12)throw Error('Discord milestone observation history invalid.');let last='';for(const x of s.recent){validateSnapshot(x);if(x.at<=last||x.at>=s.snapshot.at)throw Error('Discord milestone observation order invalid.');last=x.at;}}
 if(s.initializedAt>s.updatedAt||s.snapshot.at>s.updatedAt)throw Error('Discord milestone state timestamp invalid.');
 const seen=new Set(),messages=new Set();
 for(const x of s.reached){
  if(!x||!threshold(x.cohort,x.threshold)||seen.has(key(x.cohort,x.threshold))||
     !['baseline','published'].includes(x.status)||
     (x.status==='published'&&(!ID.test(String(x.messageId))||!instant(x.publishedAt)||x.publishedAt<s.initializedAt||x.publishedAt>s.updatedAt||messages.has(x.messageId)))||
     (x.status==='baseline'&&(x.messageId||x.publishedAt)))throw Error('Discord milestone journal invalid.');
  seen.add(key(x.cohort,x.threshold));
  if(x.status==='published')messages.add(x.messageId);
 }
 if(s.pending!==null){
   const q=s.pending;
   if(!q||!threshold(q.cohort,q.threshold)||seen.has(key(q.cohort,q.threshold))||
      !/^\d+:\d+$/.test(q.claim)||!instant(q.at)||q.at>s.updatedAt)
     throw Error('Discord milestone pending claim invalid.');
 }
 return s;
}
function initialize(old,snapshot){
 validateLegacy(old);validateSnapshot(snapshot);
 return validateState({version:3,source:SOURCE,initializedAt:snapshot.at,updatedAt:snapshot.at,
   legacyTruckersMP:old,snapshot,recent:[],pending:null,
   reached:COHORTS.flatMap(cohort=>thresholds(cohort,snapshot[cohort]).map(threshold=>({cohort,threshold,status:'baseline'})))});
}
function transition(old,snapshot,claim){
 validateState(old);validateSnapshot(snapshot);
 if(snapshot.at<old.snapshot.at)throw Error('Discord milestone observation moved backwards.');
 for(const cohort of COHORTS){
   const before=old.snapshot[cohort],after=snapshot[cohort];
   if(before>=20&&(after<Math.floor(before/2)||after>before+Math.max(50,Math.ceil(before/2))))
      throw Error('Discord milestone roster count changed implausibly.');
 }
 const recent=snapshot.at===old.snapshot.at?(old.recent||[]):[...(old.recent||[]),old.snapshot].slice(-12);
 const s={...old,snapshot,recent,updatedAt:snapshot.at};
 if(s.pending)return validateState(s); // only independent readback can resolve it
 const done=new Set(s.reached.map(x=>key(x.cohort,x.threshold)));
 // At most one claim per run, even if several targets were crossed.
 const due=COHORTS.flatMap(cohort=>thresholds(cohort,snapshot[cohort]).filter(n=>!done.has(key(cohort,n))).map(threshold=>({cohort,threshold})))[0];
 if(due){if(!/^\d+:\d+$/.test(claim))throw Error('Run identity unavailable.');s.pending={...due,claim,at:snapshot.at};}
 return validateState(s);
}
function acknowledge(state,messageId,publishedAt){
 validateState(state);if(!state.pending||!ID.test(String(messageId))||!instant(publishedAt)||publishedAt<state.pending.at)throw Error('Unverified milestone receipt.');
 const {cohort,threshold}=state.pending;
 return validateState({...state,updatedAt:state.updatedAt>publishedAt?state.updatedAt:publishedAt,pending:null,
  reached:[...state.reached,{cohort,threshold,status:'published',messageId,publishedAt}]});
}
function readProgress(state,now=Date.now()){
 try{validateState(state);const s=[...(state.recent||[]),state.snapshot].filter(x=>Date.parse(x.at)<=now).at(-1);
   if(!s||now-Date.parse(s.at)>3*3600000)return null;
   const next=cohort=>{let n=nextThreshold(cohort,s[cohort]);const done=new Set(state.reached.filter(x=>x.cohort===cohort).map(x=>x.threshold));while(done.has(n))n+=STEP[cohort];return n;};
   return {community:s.community,drivers:s.drivers,trials:s.trials,bots:s.bots,at:s.at,
     nextCommunity:next('community'),nextDrivers:next('drivers')};
 }catch{return null;}
}
// No fallback to a previous count after an unverified latest observation.
// The journal persists unchanged observations at most every 20 minutes in
// normal operation; stale observations are not current Booster evidence.
function readBoosterCount(state,now=Date.now()){
 try{
   validateState(state);const s=state.snapshot,at=Date.parse(s.at);
   if(!Number.isFinite(now)||at>now||now-at>30*60000||!count(s.boosterMembers))return null;
   return {members:s.boosterMembers,at:s.at};
 }catch{return null;}
}
function formatProgress(p){
 return p?'Discord community **'+p.community+'/'+p.nextCommunity+'** • Kings Drivers **'+p.drivers+'/'+p.nextDrivers+'**\nTrials **'+p.trials+'** • Bots excluded (**'+p.bots+'**)\nMilestone source <t:'+Math.floor(Date.parse(p.at)/1000)+':R>.':
  'Discord community / Kings Driver milestones: **Unavailable — verified observation pending.**';
}
function progressText(state,now=Date.now()){
 return formatProgress(readProgress(state,now));
}
module.exports={SOURCE,COHORTS,FIRST,STEP,key,threshold,thresholds,nextThreshold,validateSnapshot,validateLegacy,validateState,initialize,transition,acknowledge,readProgress,readBoosterCount,progressText,formatProgress};
