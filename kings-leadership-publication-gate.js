'use strict';
// A same-push verifier must not examine an earlier fixed Dashboard generation.
// Only read Git metadata and the GitHub Actions run list; never dispatch,
// mutate, retry a failed producer, or claim a missing run is successful.
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const PRODUCER='.github/workflows/leadership-dashboard.yml';
const NAME='Kings Consolidated Leadership Dashboard';
const SHA=/^[0-9a-f]{40}$/;
const REPO=/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const MAX_WAIT_MS=6*60000,POLL_MS=10000;
class RetryableLookup extends Error {}
function producerPushPaths(yaml){
  // The existing workflow uses only exact, single-quoted literal paths.
  // Reject unsupported pattern syntax instead of silently missing a producer.
  const lines=String(yaml).split(/\r?\n/);
  const starts=lines.map((l,i)=>/^  push:\s*$/.test(l)?i:-1).filter(i=>i>=0);
  if(starts.length!==1)throw Error('Producer push configuration unverified.');
  const start=starts[0]+1;
  let end=start;
  while(end<lines.length&&(!lines[end].trim()||/^\s*#/.test(lines[end])||/^ {4,}/.test(lines[end])))end++;
  const block=lines.slice(start,end);
  const sections=block.map((l,i)=>/^    paths:\s*$/.test(l)?i:-1).filter(i=>i>=0);
  if(sections.length!==1)throw Error('Producer push paths unverified.');
  const paths=[];
  for(const line of block.slice(sections[0]+1)){
    if(!line.trim()||/^\s*#/.test(line))continue;
    if(/^    \S/.test(line))break;
    const match=line.match(/^      - '([A-Za-z0-9._\/-]+)'\s*$/);
    if(!match||match[1].startsWith('/')||match[1].split('/').some(s=>!s||s==='.'||s==='..'))
      throw Error('Unsupported producer push path.');
    paths.push(match[1]);
  }
  if(!paths.length||new Set(paths).size!==paths.length||!paths.includes(PRODUCER))
    throw Error('Incomplete producer push paths.');
  return new Set(paths);
}
function pushContext(event,env){
  const before=event?.before,sha=event?.after,repository=env.GITHUB_REPOSITORY;
  if(env.GITHUB_EVENT_NAME!=='push'||env.GITHUB_REF!=='refs/heads/main'||event?.ref!=='refs/heads/main'||
    !REPO.test(repository||'')||event.repository?.full_name!==repository||
    !SHA.test(before||'')||!SHA.test(sha||'')||/^0+$/.test(before)||/^0+$/.test(sha)||sha!==env.GITHUB_SHA)
    throw Error('Trusted main push identity unverified.');
  return {before,sha,repository};
}
function changedPaths({before,sha},exec=execFileSync){
  // Do not infer changed files from the truncated event commit list. Both
  // validated SHAs are available in the full read-only checkout.
  if(!SHA.test(before||'')||!SHA.test(sha||''))throw Error('Invalid comparison commits.');
  const diff=exec('git',['diff','--name-only','-z','--no-renames',before,sha,'--'],
    {encoding:'utf8',maxBuffer:8*1024*1024,timeout:30000});
  if(typeof diff!=='string'||(diff&&!diff.endsWith('\0')))throw Error('Changed-path comparison unverified.');
  return diff.split('\0').filter(Boolean);
}
function publicationRequired(paths,changed){
  return changed.some(p=>paths.has(p));
}
function matchingRun(runs,{sha,repository}){
  if(!Array.isArray(runs))throw Error('Producer run history unverified.');
  const matches=runs.filter(r=>r?.head_sha===sha&&r.event==='push'&&r.head_branch==='main');
  if(matches.length>1)throw Error('Ambiguous matching producer runs.');
  if(!matches.length)return null;
  const r=matches[0];
  if(r.name!==NAME||r.path!==PRODUCER||r.repository?.full_name!==repository||
    r.head_repository?.full_name!==repository||!Number.isSafeInteger(r.id)||r.id<=0)
    throw Error('Matching producer identity unverified.');
  return r;
}
async function readRuns({sha,repository,token,transport=fetch}){
  if(!SHA.test(sha||'')||!REPO.test(repository||'')||!token)throw Error('GitHub read-only gate configuration missing.');
  const q=new URLSearchParams({branch:'main',event:'push',head_sha:sha,per_page:'100'});
  let response;
  try{
    response=await transport('https://api.github.com/repos/'+repository+'/actions/workflows/leadership-dashboard.yml/runs?'+q,{
      method:'GET',redirect:'error',headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json',
        'User-Agent':'Kings-Leadership-Readback-Gate'},signal:AbortSignal.timeout(10000)});
  }catch{throw new RetryableLookup('Producer run metadata temporarily unavailable.');}
  if(response.status===429||response.status>=500)throw new RetryableLookup('Producer run metadata temporarily unavailable.');
  if(!response.ok)throw Error('Producer run metadata access unverified.');
  let document;
  try{document=await response.json();}catch{throw Error('Producer run metadata invalid.');}
  if(!Array.isArray(document?.workflow_runs))throw Error('Producer run metadata invalid.');
  return document.workflow_runs;
}
async function waitForPublication({context,loadRuns,now=Date.now,sleep=ms=>new Promise(r=>setTimeout(r,ms)),
  timeoutMs=MAX_WAIT_MS,pollMs=POLL_MS}){
  if(!Number.isFinite(timeoutMs)||timeoutMs<0||!Number.isFinite(pollMs)||pollMs<=0)
    throw Error('Invalid publication wait budget.');
  const deadline=now()+timeoutMs;
  for(;;){
    let runs;
    try{runs=await loadRuns();}catch(e){if(!(e instanceof RetryableLookup))throw e;}
    if(runs){
      const run=matchingRun(runs,context);
      if(run?.status==='completed'){
        if(run.conclusion!=='success')throw Error('Matching producer did not complete successfully.');
        if(now()>deadline)throw Error('Matching producer completion exceeded wait budget.');
        return run.id;
      }
      if(run&&!['queued','in_progress','waiting','requested','pending'].includes(run.status))
        throw Error('Matching producer status unverified.');
    }
    const remaining=deadline-now();
    if(remaining<=0)throw Error('Matching producer did not complete within wait budget.');
    await sleep(Math.min(pollMs,remaining));
  }
}
async function main(){
  const env=process.env;
  const context=pushContext(JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH,'utf8')),env);
  const paths=producerPushPaths(fs.readFileSync(PRODUCER,'utf8'));
  if(!publicationRequired(paths,changedPaths(context))){
    console.log('LEADERSHIP_PUBLICATION_GATE_NOT_REQUIRED: no producer push paths changed.');
    return;
  }
  const id=await waitForPublication({context,loadRuns:()=>readRuns({...context,token:env.GITHUB_TOKEN})});
  console.log('LEADERSHIP_PUBLICATION_GATE_VERIFIED: matching main push producer completed successfully; run '+id+'.');
}
if(require.main===module)main().catch(e=>{
  // Only fixed gate outcomes; no credentials, GitHub response bodies or event contents.
  const safe=/^(?:Matching producer (?:did not complete successfully|did not complete within wait budget|completion exceeded wait budget|status unverified|identity unverified)|Ambiguous matching producer runs)\.$/.test(e?.message||'');
  console.error('LEADERSHIP_PUBLICATION_GATE_BLOCKED: '+(safe?e.message:'publication dependency could not be verified.'));
  process.exitCode=1;
});
module.exports={PRODUCER,NAME,MAX_WAIT_MS,POLL_MS,RetryableLookup,producerPushPaths,pushContext,changedPaths,publicationRequired,matchingRun,readRuns,waitForPublication};
