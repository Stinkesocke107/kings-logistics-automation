'use strict';
// GET-only Git refresh: read a single immutable current-main tree, never
// checkout fresh executable code or copy state into the running workspace.
const {execFileSync}=require('node:child_process');
const root=__dirname;
const FILES=Object.freeze({
 delivery:'live-systems-delivery.json',official:'live-tracker-official.json',
 tracker:'live-tracker-snapshot.json',statistics:'statistics.json',
 overview:'central-overview.json',milestones:'milestones.json'
});
function git(args){
 return execFileSync('git',args,{cwd:root,encoding:'utf8',timeout:30000,maxBuffer:16*1024*1024,stdio:['ignore','pipe','pipe']});
}
function readLiveBundleFromGit(run=git){
 let sha;
 try{
  run(['fetch','--no-tags','--no-recurse-submodules','origin','refs/heads/main']);
  sha=String(run(['rev-parse','FETCH_HEAD'])).trim();
  if(!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha))throw Error('invalid ref');
 }catch{throw Error('current-main-source-unavailable');}
 const bundle={revision:sha};
 for(const [key,file] of Object.entries(FILES)){
   try{bundle[key]=JSON.parse(run(['show',sha+':data/'+file]));}
   catch{bundle[key]=null;}
 }
 return bundle;
}
function readLocalLiveBundle(read){
 return Object.fromEntries(Object.entries(FILES).map(([key,file])=>[key,read(file)]));
}
// Retry a coherent source/readback pass, not individual stale fields. Each
// attempt is checked against one generation; failure remains failure.
async function retryLiveReadback({load,inspect,wait=ms=>new Promise(r=>setTimeout(r,ms)),maxAttempts=3}){
 let result;
 for(let attempt=0;attempt<maxAttempts;attempt++){
   try{result=await inspect(await load());}
   catch{result=null;}
   if(Array.isArray(result)&&result.length===3&&result.every(x=>x.status==='VERIFIED'))return result;
   if(attempt+1<maxAttempts)await wait(8000);
 }
 return result;
}
module.exports={FILES,readLiveBundleFromGit,readLocalLiveBundle,retryLiveReadback};
