'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {
 PRODUCER,NAME,MAX_WAIT_MS,RetryableLookup,producerPushPaths,pushContext,changedPaths,
 publicationRequired,matchingRun,readRuns,waitForPublication
}=require('../kings-leadership-publication-gate');
const ROOT=path.join(__dirname,'..'),repo='example/kings',sha='a'.repeat(40),before='b'.repeat(40);
const context={before,sha,repository:repo};
const run=(extra={})=>({id:42,name:NAME,path:PRODUCER,event:'push',head_branch:'main',head_sha:sha,
 repository:{full_name:repo},head_repository:{full_name:repo},status:'completed',conclusion:'success',...extra});
const clock=()=>{let time=0;return {now:()=>time,sleep:async ms=>{time+=ms;}};};
test('derive exact producer push paths from the real YAML, not duplicate hardcoded triggers',()=>{
 const yaml=fs.readFileSync(path.join(ROOT,PRODUCER),'utf8'),paths=producerPushPaths(yaml);
 assert.ok(paths.has('leadership-dashboard.js'));assert.ok(paths.has(PRODUCER));
 assert.ok(paths.has('driver-role-period-observations.js'));
 assert.equal(publicationRequired(paths,['discord-leadership-content-audit.js']),false);
 assert.equal(publicationRequired(paths,['unrelated.txt','leadership-dashboard.js']),true);
 assert.equal(publicationRequired(paths,['leadership-dashboard.js.bak']),false);
 assert.throws(()=>producerPushPaths(yaml.replace("'leadership-dashboard.js'","'**/*.js'")),/Unsupported/);
 assert.throws(()=>producerPushPaths(yaml.replace("      - '"+PRODUCER+"'\n","")),/Incomplete/);
});
test('use trusted exact main push before/after and git diff, including deletions, not truncated event paths',()=>{
 const env={GITHUB_EVENT_NAME:'push',GITHUB_REF:'refs/heads/main',GITHUB_REPOSITORY:repo,GITHUB_SHA:sha};
 const event={before,after:sha,ref:env.GITHUB_REF,repository:{full_name:repo},commits:[]};
 assert.deepEqual(pushContext(event,env),context);
 assert.throws(()=>pushContext({...event,after:'c'.repeat(40)},env),/unverified/);
 assert.throws(()=>pushContext({...event,before:'0'.repeat(40)},env),/unverified/);
 assert.throws(()=>pushContext({...event,repository:{full_name:'other/kings'}},env),/unverified/);
 assert.throws(()=>pushContext(event,{...env,GITHUB_EVENT_NAME:'workflow_dispatch'}),/unverified/);
 assert.deepEqual(changedPaths(context,(cmd,args,opts)=>{
  assert.equal(cmd,'git');assert.deepEqual(args,['diff','--name-only','-z','--no-renames',before,sha,'--']);
  assert.equal(opts.encoding,'utf8');
  return 'leadership-dashboard.js\0removed.js\0';
 }),['leadership-dashboard.js','removed.js']);
 assert.throws(()=>changedPaths(context,()=> 'truncated'),/unverified/);
});
test('same SHA, branch, push trigger, workflow identity and both repository identities are required',()=>{
 assert.equal(matchingRun([run({head_sha:'b'.repeat(40)}),run({event:'schedule'}),run({head_branch:'other'})],context),null);
 assert.equal(matchingRun([run()],context).id,42);
 assert.throws(()=>matchingRun([run({head_repository:{full_name:'fork/kings'}})],context),/identity unverified/);
 assert.throws(()=>matchingRun([run({path:'.github/workflows/other.yml'})],context),/identity unverified/);
 assert.throws(()=>matchingRun([run(),run({id:43})],context),/Ambiguous/);
});
test('wait through unavailable metadata and queued/running producer, then only accept exact success',async()=>{
 const c=clock();let attempts=0;
 const id=await waitForPublication({context,...c,timeoutMs:100,pollMs:10,loadRuns:async()=>{
  attempts++;
  if(attempts===1)throw new RetryableLookup('temporary');
  if(attempts===2)return [run({head_sha:before})];
  if(attempts===3)return [run({status:'queued',conclusion:null})];
  if(attempts===4)return [run({status:'in_progress',conclusion:null})];
  return [run()];
 }});
 assert.equal(id,42);assert.equal(attempts,5);assert.equal(c.now(),40);
});
test('failed/cancelled/skipped producer, missing run, or timeout never authorizes readback',async()=>{
 for(const conclusion of ['failure','cancelled','skipped','timed_out','neutral']){
  await assert.rejects(waitForPublication({context,...clock(),timeoutMs:20,pollMs:10,loadRuns:async()=>[run({conclusion})]}),/did not complete successfully/);
 }
 for(const rows of [[],[run({head_sha:before})],[run({status:'in_progress',conclusion:null})]])
  await assert.rejects(waitForPublication({context,...clock(),timeoutMs:20,pollMs:10,loadRuns:async()=>rows}),/within wait budget/);
 await assert.rejects(waitForPublication({context,...clock(),timeoutMs:20,pollMs:10,loadRuns:async()=>[run({status:'unknown',conclusion:null})]}),/status unverified/);
 assert.equal(MAX_WAIT_MS,360000);
});
test('run metadata is scoped GET-only, checked response, no raw GitHub error or token',async()=>{
 const calls=[];
 const rows=await readRuns({...context,token:'synthetic-secret',transport:async(url,options)=>{
  calls.push({url,options});return new Response(JSON.stringify({workflow_runs:[run()]}));
 }});
 assert.equal(rows[0].id,42);assert.equal(calls.length,1);
 const {url,options}=calls[0],parsed=new URL(url);
 assert.equal(parsed.origin,'https://api.github.com');
 assert.equal(parsed.pathname,'/repos/example/kings/actions/workflows/leadership-dashboard.yml/runs');
 assert.equal(parsed.searchParams.get('head_sha'),sha);assert.equal(parsed.searchParams.get('event'),'push');
 assert.equal(options.method,'GET');assert.equal(options.redirect,'error');
 await assert.rejects(readRuns({...context,token:'synthetic-secret',transport:async()=>new Response('private response body',{status:403})}),
  e=>e.message==='Producer run metadata access unverified.');
 await assert.rejects(readRuns({...context,token:'synthetic-secret',transport:async()=>new Response('private response body',{status:503})}),RetryableLookup);
});
test('existing verifier waits before fixed and content checks, preserves independent manual and workflow-run readbacks',()=>{
 const yaml=fs.readFileSync(path.join(ROOT,'.github/workflows/leadership-dashboard-verification.yml'),'utf8');
 assert.match(yaml,/permissions:\s*\n\s*contents: read\s*\n\s*actions: read/);
 assert.doesNotMatch(yaml,/actions: write/);
 assert.match(yaml,/fetch-depth: 0\s*\n\s*persist-credentials: false/);
 const gate=yaml.indexOf('Wait for matching Leadership publication before readback (GET only)'),
 fixed=yaml.indexOf('Verify existing fixed Discord messages'),content=yaml.indexOf('Verify all five current consolidated Leadership content contracts');
 assert.ok(gate>0&&gate<fixed&&fixed<content);
 const gateStep=yaml.slice(gate,fixed);
 assert.match(gateStep,/if: github.event_name == 'push'/);
 assert.match(gateStep,/run: node kings-leadership-publication-gate\.js/);
 assert.doesNotMatch(gateStep,/continue-on-error|always\(\)/);
 assert.match(yaml,/post-publication-readback:\s*\n\s*if: github.event_name == 'workflow_run'/);
 assert.match(yaml,/workflow_dispatch:/);
});
