const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const {inspect,baselineFrom,baselineHealth}=require('../convoy-completeness');
const now=Date.parse('2026-10-17T08:00:00Z');
const id=i=>String(100000000000000000n+BigInt(i));
function make(count,date='2026-10-17T07:59:00Z',errors=0){
 const threads=Array.from({length:count},(_,i)=>({threadId:id(i),archived:false,testThread:false,
   ...(i<errors?{error:'source unreadable',status:'Error'}:{})}));
 return {generatedAt:date,threads,summary:{totalThreads:count,actualConvoys:count,ignoredTemplates:0,testThreads:0,errors,activeThreads:count,archivedThreads:0}};
}
test('healthy snapshot passes',()=>{assert.equal(inspect(make(110),{actualConvoys:115},now).status,'ok')});
test('major decrease triggers warning',()=>{assert.ok(inspect(make(20),{actualConvoys:110},now).issues.includes('unexpected-count-drop'))});
test('stale data triggers warning',()=>{assert.ok(inspect(make(110,'2026-10-17T06:00:00Z'),{},now).issues.includes('stale-checker-data'))});
test('unreadable threads trigger warning',()=>{assert.ok(inspect(make(110,undefined,2),{},now).issues.includes('unreadable-threads'))});
test('zero current after previous nonzero is warned',()=>{assert.ok(inspect(make(0),{actualConvoys:110},now).issues.includes('all-threads-missing'))});
test('three missed five-minute intervals make Convoy source stale',()=>{
 assert.ok(inspect(make(110,'2026-10-17T07:43:00Z'),{},now).issues.includes('stale-checker-data'));
 assert.equal(inspect(make(110,'2026-10-17T07:49:00Z'),{},now).status,'ok');
});
test('source timestamp, not verification time, determines the exact fifteen-minute limit',()=>{
 const report=make(2,'2026-10-17T07:45:00.000Z');
 const result=inspect(report,{},now);
 assert.equal(result.status,'ok');
 const state=baselineFrom(result);
 assert.equal(state.updatedAt,'2026-10-17T07:45:00.000Z');
 assert.equal(state.checkedAt,'2026-10-17T08:00:00.000Z');
 assert.equal(baselineHealth(state,now).proofVersion,1);
 assert.equal(baselineHealth(state,now+1).reason,'stale');
 assert.equal(inspect(report,{},now+1).status,'warning');
});
test('null, numeric strings, negative and fractional count fields cannot be healthy',()=>{
 for(const bad of [null,'2',-1,2.1,undefined]){
   const report=make(2);report.summary.actualConvoys=bad;
   assert.ok(inspect(report,{},now).issues.includes('invalid-summary-counts'));
   assert.equal(baselineHealth({actualConvoys:bad,activeThreads:2,archivedThreads:0,updatedAt:report.generatedAt},now).reason,'invalid-snapshot');
 }
});
test('empty arrays, duplicates and fabricated summary counters are never a complete source',()=>{
 for(const mutate of [
   r=>{r.threads=[];},r=>{r.threads[1]=r.threads[0];},
   r=>{r.threads[0].archived=true;},r=>{r.threads[0].threadId='invalid';},
   r=>{r.threads[0].testThread=true;},r=>{delete r.threads;}
 ]){
   const report=make(2);mutate(report);
   assert.equal(inspect(report,{},now).status,'warning');
 }
});
test('hidden read errors cannot be passed by setting the report count to zero',()=>{
 const r=make(2,undefined,1);r.summary.errors=0;
 const result=inspect(r,{},now);
 assert.ok(result.issues.includes('source-summary-mismatch'));
 assert.ok(result.issues.includes('unreadable-threads'));
 assert.throws(()=>baselineFrom(result),/unverified/);
});
test('templates, tests, and archived records reconcile without changing actual Convoy counting rules',()=>{
 const report=make(2);
 report.threads[0].testThread=true;report.threads[1].archived=true;
 report.threads.push({threadId:id(2),archived:true,ignored:true});
 Object.assign(report.summary,{totalThreads:3,ignoredTemplates:1,testThreads:1,activeThreads:1,archivedThreads:2});
 const result=inspect(report,{},now);
 assert.equal(result.status,'ok');
 const state=baselineFrom(result);
 assert.equal(state.actualConvoys,2);
 assert.equal(state.totalThreads,3);
 assert.equal(baselineHealth(state,now).ok,true);
 for(const mutation of [{totalThreads:4},{testThreads:3},{checkedAt:'not-a-date'},{version:2}]){
   assert.equal(baselineHealth({...state,...mutation},now).reason,'invalid-snapshot');
 }
});
test('unparseable, overly future and regressed original generations do not refresh the baseline',()=>{
 for(const date of ['2026-02-31T12:00:00Z','2026-10-17T08:01:00.001Z','2026-10-17T07:58:00']){
   assert.ok(inspect(make(2,date),{},now).issues.includes('stale-checker-data'));
 }
 const prior={updatedAt:'2026-10-17T07:59:30Z',actualConvoys:2};
 assert.ok(inspect(make(2),prior,now).issues.includes('source-generation-regressed'));
});
test('legacy persisted baseline remains distinguishable during migration; impossible counts never pass',()=>{
 const state={updatedAt:'2026-10-17T07:59:00Z',actualConvoys:40,activeThreads:8,archivedThreads:33};
 assert.equal(baselineHealth(state,now).freshnessBasis,'legacy-check-timestamp');
 assert.equal(baselineHealth({...state,actualConvoys:42},now).ok,false);
 assert.equal(baselineHealth({...state,updatedAt:'2026-10-17T08:01:01Z'},now).ok,false);
});
test('real CLI keeps the last baseline byte-for-byte on invalid input, then records exact fresh source time',t=>{
 const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'kings-convoy-complete-'));
 t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}));
 fs.mkdirSync(path.join(cwd,'output'));fs.mkdirSync(path.join(cwd,'data'));
 const baseline=path.join(cwd,'data/convoy-completeness-state.json'),reportPath=path.join(cwd,'output/convoy-check-results.json');
 const previous=JSON.stringify({updatedAt:new Date(Date.now()-120000).toISOString(),actualConvoys:2,activeThreads:2,archivedThreads:0})+'\n';
 fs.writeFileSync(baseline,previous);
 const run=()=>spawnSync(process.execPath,[path.join(__dirname,'../convoy-completeness.js')],{cwd,encoding:'utf8'});
 const sourceAt=new Date(Date.now()-60000).toISOString(), r=make(2,sourceAt);
 r.summary.actualConvoys=3;fs.writeFileSync(reportPath,JSON.stringify(r));
 assert.equal(run().status,1);assert.equal(fs.readFileSync(baseline,'utf8'),previous);
 r.summary.actualConvoys=2;fs.writeFileSync(reportPath,JSON.stringify(r));
 assert.equal(run().status,0);assert.equal(JSON.parse(fs.readFileSync(baseline,'utf8')).updatedAt,sourceAt);
});
