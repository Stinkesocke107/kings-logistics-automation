'use strict';
const fs=require('node:fs');
const {MAX_AGE_MINUTES}=require('./convoy-generation');
const {verifiedUtcInstant}=require('./convoy-time-utils');
const REPORT='output/convoy-check-results.json', PREVIOUS='data/convoy-completeness-state.json', OUT='output/convoy-completeness.json';
const ID=/^\d{17,22}$/;
const count=value=>Number.isSafeInteger(value)&&value>=0;
const COUNTS=['totalThreads','actualConvoys','ignoredTemplates','testThreads','activeThreads','archivedThreads','errors'];
const ageOf=(stamp,now)=>stamp===null||!Number.isFinite(now)?null:(now-stamp)/60000;
// Use the exact source age, not rounded minutes or the later verification time.
const fresh=age=>age!==null&&age>=-1&&age<=MAX_AGE_MINUTES;
function inspect(report,previous={},now=Date.now()){
 const summary=report?.summary||{};
 const current=count(summary.actualConvoys)?summary.actualConvoys:null;
 const priorCount=count(previous?.actualConvoys)?previous.actualConvoys:null;
 const stamp=verifiedUtcInstant(report?.generatedAt);
 const ageMinutes=ageOf(stamp,now);
 const issues=[];
 if(current===null)issues.push('missing-total');
 if(!fresh(ageMinutes))issues.push('stale-checker-data');
 const priorStamp=verifiedUtcInstant(previous?.updatedAt);
 // A replay of an older source must not undo newer evidence. An invalid
 // future baseline cannot permanently prevent a genuine new scan.
 if(stamp!==null&&priorStamp!==null&&priorStamp<=now+60000&&stamp<priorStamp)
   issues.push('source-generation-regressed');
 if(COUNTS.some(key=>!count(summary[key])))issues.push('invalid-summary-counts');
 const rows=report?.threads;
 const seen=new Set(), totals=Object.fromEntries(COUNTS.map(key=>[key,0]));
 let recordsValid=Array.isArray(rows);
 if(recordsValid){
   for(const row of rows){
     if(!row||typeof row.threadId!=='string'||!ID.test(row.threadId)||
        seen.has(row.threadId)||typeof row.archived!=='boolean'||
        (row.ignored!==undefined&&typeof row.ignored!=='boolean')||
        (!row.ignored&&typeof row.testThread!=='boolean')){
       recordsValid=false;break;
     }
     seen.add(row.threadId);
     totals.totalThreads++;
     totals[row.archived?'archivedThreads':'activeThreads']++;
     if(row.ignored){totals.ignoredTemplates++;continue;}
     totals.actualConvoys++;
     if(row.testThread)totals.testThreads++;
     if(row.error||row.status==='Error')totals.errors++;
   }
 }
 if(!recordsValid)issues.push('invalid-thread-records');
 if(recordsValid&&COUNTS.some(key=>summary[key]!==totals[key]))issues.push('source-summary-mismatch');
 if(summary.errors>0||totals.errors>0)issues.push('unreadable-threads');
 const drop=priorCount!==null&&priorCount>=10&&current!==null&&current<priorCount*0.7;
 if(drop)issues.push('unexpected-count-drop');
 if(current===0&&priorCount!==null&&priorCount>0)issues.push('all-threads-missing');
 return {checkedAt:new Date(now).toISOString(),sourceAt:stamp===null?null:new Date(stamp).toISOString(),
   status:issues.length?'warning':'ok',issues,actualConvoys:current,priorCount,
   totalThreads:summary.totalThreads??null,ignoredTemplates:summary.ignoredTemplates??null,
   testThreads:summary.testThreads??null,activeThreads:summary.activeThreads??null,
   archivedThreads:summary.archivedThreads??null,readErrors:summary.errors??null,ageMinutes};
}
function baselineFrom(result){
 if(result?.status!=='ok')throw Error('Convoy completeness source unverified');
 return {version:1,updatedAt:result.sourceAt,checkedAt:result.checkedAt,
   totalThreads:result.totalThreads,actualConvoys:result.actualConvoys,
   ignoredTemplates:result.ignoredTemplates,testThreads:result.testThreads,
   activeThreads:result.activeThreads,archivedThreads:result.archivedThreads};
}
function baselineHealth(state,now=Date.now()){
 const stamp=verifiedUtcInstant(state?.updatedAt), ageMinutes=ageOf(stamp,now);
 const version=state?.version===undefined?0:state.version;
 const baseValid=[state?.actualConvoys,state?.activeThreads,state?.archivedThreads].every(count)&&
   count(state.activeThreads+state.archivedThreads)&&state.actualConvoys<=state.activeThreads+state.archivedThreads;
 const checked=verifiedUtcInstant(state?.checkedAt);
 const proofValid=version===0||(version===1&&
   [state.totalThreads,state.ignoredTemplates,state.testThreads].every(count)&&
   state.totalThreads===state.activeThreads+state.archivedThreads&&
   state.totalThreads===state.actualConvoys+state.ignoredTemplates&&
   state.testThreads<=state.actualConvoys&&checked!==null&&stamp!==null&&
   checked>=stamp-60000&&checked<=now+60000&&checked-stamp<=MAX_AGE_MINUTES*60000);
 if(!baseValid||!proofValid||stamp===null)return {ok:false,reason:'invalid-snapshot'};
 if(!fresh(ageMinutes))return {ok:false,reason:'stale',ageMinutes};
 return {ok:true,ageMinutes,latestCount:state.actualConvoys,
   freshnessBasis:version===1?'source-generation':'legacy-check-timestamp',proofVersion:version};
}
function run(){
 if(!fs.existsSync(REPORT))throw Error('Convoy checker report missing');
 const report=JSON.parse(fs.readFileSync(REPORT,'utf8'));
 const previous=fs.existsSync(PREVIOUS)?JSON.parse(fs.readFileSync(PREVIOUS,'utf8')):{};
 const result=inspect(report,previous);
 fs.mkdirSync('output',{recursive:true});
 fs.writeFileSync(OUT,JSON.stringify(result,null,2));
 console.log('Convoy completeness '+result.status+': '+result.issues.join(', '));
 // Never replace a good baseline with a partial, older or unverified scan.
 // updatedAt is the original Checker's generation, not this script's clock.
 if(result.status==='ok'){
   fs.mkdirSync('data',{recursive:true});
   fs.writeFileSync(PREVIOUS,JSON.stringify(baselineFrom(result),null,2)+'\n');
 }else process.exitCode=1;
}
if(require.main===module)try{run()}catch(e){console.error(e);process.exitCode=1}
module.exports={inspect,baselineFrom,baselineHealth};
