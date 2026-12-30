'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {FILES,readLiveBundleFromGit,retryLiveReadback}=require('../live-publication-audit-source');
const {inspectLiveBundle}=require('../discord-publication-content-audit');
const SHA='a'.repeat(40);
test('latest main live audit reads only allowlisted aggregate files from a single immutable Git tree',()=>{
 const calls=[];
 const bundle=readLiveBundleFromGit(args=>{
   calls.push(args);
   if(args[0]==='fetch')return '';
   if(args[0]==='rev-parse')return SHA+'\n';
   if(args[0]==='show')return JSON.stringify({source:args[1]});
   throw Error('unexpected command');
 });
 assert.equal(bundle.revision,SHA);
 assert.deepEqual(calls.slice(0,2),[['fetch','--no-tags','--no-recurse-submodules','origin','refs/heads/main'],['rev-parse','FETCH_HEAD']]);
 assert.deepEqual(calls.slice(2),Object.values(FILES).map(f=>['show',SHA+':data/'+f]));
 assert.equal(bundle.statistics.source,SHA+':data/statistics.json');
 assert.throws(()=>readLiveBundleFromGit(()=>{throw Error('fetch failed');}),/current-main-source-unavailable/);
 assert.throws(()=>readLiveBundleFromGit(args=>args[0]==='rev-parse'?'bad-ref':''),/current-main-source-unavailable/);
});
test('readback retries a complete newer generation, not a combination of successful individual panels',async()=>{
 const labels=['tracker','statistics','overview'];
 const toRows=failed=>labels.map(key=>({key,status:key===failed?'UNVERIFIED':'VERIFIED'}));
 let count=0;const batches=[toRows('tracker'),toRows('statistics'),toRows(null)],waits=[];
 const result=await retryLiveReadback({load:()=>++count,inspect:n=>batches[n-1],wait:async ms=>waits.push(ms)});
 assert.equal(count,3);assert.equal(waits.length,2);assert.ok(result.every(x=>x.status==='VERIFIED'));
 count=0;
 const failed=await retryLiveReadback({load:()=>++count,inspect:n=>toRows(labels[n-1]),wait:async()=>{}});
 assert.equal(count,3);assert.equal(failed.find(x=>x.key==='overview').status,'UNVERIFIED');
 const unavailable=await retryLiveReadback({load:()=>{throw Error('read failed');},inspect:()=>{throw Error('not called');},wait:async()=>{}});
 assert.equal(unavailable,null);
});
test('missing current bundle delivery cannot be certified by a legacy outage message',async()=>{
 const id='123456789123456789';
 const snapshot={discordMessageId:id},state={messageId:id};
 const rows=await inspectLiveBundle({revision:SHA,tracker:snapshot,statistics:state,overview:state},{
   now:Date.parse('2026-12-30T00:00:00Z'),
   readMessage:async cfg=>({id,embeds:[{title:cfg.title,description:'temporarily unavailable. No one is being marked online or offline.',
    fields:[{name:'Current online count',value:'Unavailable — not zero'}]}]})
 });
 assert.equal(rows.length,3);assert.ok(rows.every(x=>x.status==='UNVERIFIED'&&x.reason==='current-live-source-proof-unverified'));
});
test('production verifier requests fresh main evidence without git checkout or Discord writing',()=>{
 const w=fs.readFileSync(path.join(__dirname,'../.github/workflows/leadership-dashboard-verification.yml'),'utf8');
 const s=fs.readFileSync(path.join(__dirname,'../live-publication-audit-source.js'),'utf8');
 assert.match(w,/KINGS_PUBLICATION_AUDIT_FRESH_MAIN: 'true'/);
 assert.doesNotMatch(s,/\['(?:checkout|reset|push|commit|add)'/);
});
