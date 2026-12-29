'use strict';

const fs = require('fs');
const path = require('path');
const {performance}=require('node:perf_hooks');

const SAFE_WORKFLOWS = Object.freeze([
  // The Central Scheduler is technical orchestration only. Recovering it restores
  // the normal allowlisted operational cadences without teaching Monitoring to
  // directly run Convoy, HR, Staff, Management, or personnel workflows.
  Object.freeze({
    file: 'central-scheduler.yml',
    label: 'Central Scheduler',
    recoverAfterMinutes: 15,
    inputs: Object.freeze({ force_all: 'false' })
  }),
  Object.freeze({ file: 'driver-updates.yml', label: 'Driver Updates', recoverAfterMinutes: 20 }),
  Object.freeze({ file: 'live-tracker.yml', label: 'Live Tracker / Statistics', recoverAfterMinutes: 5 })
]);

const DEFAULT_WAIT_MS = 90_000;
const DEFAULT_POLL_MS = 5_000;
const RECENT_ACTIVE_MINUTES = 15;
const ACTIVE_STATUSES = new Set(['queued','in_progress','waiting','pending','requested']);
const MAX_FUTURE_MS = 300_000;
const MIN_RETRY_COOLDOWN_MS = 300_000;

function ageMinutes(timestamp, nowMs = Date.now()) {
  const parsed = Date.parse(timestamp || '');
  if (!Number.isFinite(parsed)) return Number.POSITIVE_INFINITY;
  return Math.max(0, (nowMs - parsed) / 60_000);
}

function needsRecovery(lastSuccessAt, recoverAfterMinutes, nowMs = Date.now()) {
  return ageMinutes(lastSuccessAt, nowMs) > recoverAfterMinutes;
}

function isRecentActiveRun(run, nowMs = Date.now()) {
  if (!run || !ACTIVE_STATUSES.has(run.status)) return false;
  const timestamp = run.created_at || run.run_started_at;
  const parsed = Date.parse(timestamp || '');
  return Number.isFinite(parsed) && parsed <= nowMs + MAX_FUTURE_MS &&
    ageMinutes(timestamp, nowMs) <= RECENT_ACTIVE_MINUTES;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Wall time qualifies GitHub evidence; monotonic elapsed time bounds polling
// even if the system clock adjusts. Tests can supply a virtual clock rather
// than depending on a busy runner's one-second real-time observation window.
const DEFAULT_TIMING=Object.freeze({wallNow:()=>Date.now(),elapsedNow:()=>performance.now(),sleep});

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value || '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

async function githubJson(repo, token, endpoint, options = {}) {
  const response = await fetch(`https://api.github.com/repos/${repo}${endpoint}`, {
    method: options.method || 'GET',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'kings-logistics-workflow-recovery',
      ...(options.headers || {})
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(20_000), redirect: 'error'
  });

  if (response.status === 204) return null;
  const text = await response.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error('Invalid GitHub recovery API JSON.');
    }
  }

  if (!response.ok) {
    const error = new Error(`GitHub recovery API HTTP ${response.status}.`);
    error.status = response.status;
    throw error;
  }

  return payload;
}

async function getRuns(repo, token, file) {
  const encoded = encodeURIComponent(file);
  const data = await githubJson(repo, token, `/actions/workflows/${encoded}/runs?branch=main&per_page=30`);
  if (!Array.isArray(data?.workflow_runs)) throw new Error('Invalid GitHub run history; recovery blocked.');
  return data.workflow_runs;
}

function latestSuccessfulRun(runs) {
  return runs.filter(run => run.head_branch === 'main' &&
    ['schedule','workflow_dispatch','workflow_run'].includes(run.event) &&
    run.status === 'completed' && run.conclusion === 'success')
    .sort((a,b)=>Date.parse(b.updated_at || '')-Date.parse(a.updated_at || ''))[0] || null;
}

async function dispatchWorkflow(repo, token, config) {
  if (config !== SAFE_WORKFLOWS[0]) throw new Error('Only the Central Scheduler may be woken; producer dispatch belongs to the scheduler.');
  const encoded = encodeURIComponent(config.file);
  const body = { ref: 'main' };
  if (config.inputs) body.inputs = { ...config.inputs };

  await githubJson(repo, token, `/actions/workflows/${encoded}/dispatches`, {
    method: 'POST',
    body
  });
}

// Existing active jobs always take precedence, even if stale or malformed.
// A fresh CI/push success or unrelated scheduled run is not recovery proof.
function recoveryPlan(runs,config,nowMs=Date.now(),allowSchedulerWake=false){
  if(!Array.isArray(runs)||!Number.isFinite(nowMs))throw new Error('Invalid recovery planning source.');
  const active=runs.filter(run=>ACTIVE_STATUSES.has(run?.status));
  if(active.length){
    const run=active[0];
    if(active.length!==1||!isRecentActiveRun(run,nowMs)||
       run.head_branch!=='main'||!Number.isSafeInteger(Number(run.id))||Number(run.id)<=0)
      return {action:'operator-review',status:'blocked-active-run'};
    return {action:'wait-existing',status:'pending',runId:run.id};
  }
  const managed=runs.filter(run=>run?.head_branch==='main'&&['schedule','workflow_dispatch','workflow_run'].includes(run.event)&&run.status==='completed');
  if(managed.some(run=>{
    const at=Date.parse(run.updated_at||'');
    return !Number.isFinite(at)||at>nowMs+MAX_FUTURE_MS;
  }))return {action:'operator-review',status:'blocked-run-metadata'};
  const eligible=config===SAFE_WORKFLOWS[0]?managed:managed.filter(run=>run.event==='schedule'||(run.event==='workflow_dispatch'&&
    run.actor?.login==='github-actions[bot]'&&run.triggering_actor?.login==='github-actions[bot]'&&run.run_attempt===1));
  const last=latestSuccessfulRun(eligible);
  const at=last?.updated_at||null;
  if(!needsRecovery(at,config.recoverAfterMinutes,nowMs))return {action:'none',status:'fresh',lastSuccessAt:at};
  if(managed.some(run=>nowMs-Date.parse(run.updated_at)<MIN_RETRY_COOLDOWN_MS))
    return {action:'none',status:'cooldown',lastSuccessAt:at};
  return {action:config===SAFE_WORKFLOWS[0]&&allowSchedulerWake?'dispatched':'wait-scheduler',status:'pending',lastSuccessAt:at};
}
function recoveryEvidence(runs,{runId=null,notBeforeMs,existingIds=[],observeManaged=false,allowWorkflowRun=false,requireBotDispatch=false},nowMs=Date.now()){
  const relevant=runs.filter(run=>{
    if(run?.head_branch!=='main')return false;
    if(!Number.isSafeInteger(Number(run.id))||Number(run.id)<=0)return false;
    // A delegate observes actual managed executions, not a feature push or a
    // human-triggered driver test. A non-managed active run still blocks POST.
    if(observeManaged){
      if(!['schedule','workflow_dispatch',...(allowWorkflowRun?['workflow_run']:[])].includes(run.event))return false;
      if(requireBotDispatch&&run.event==='workflow_dispatch'&&
         (run.actor?.login!=='github-actions[bot]'||run.triggering_actor?.login!=='github-actions[bot]'||run.run_attempt!==1))return false;
    }
    if(runId!==null)return String(run.id)===String(runId);
    const created=Date.parse(run.created_at||'');
    return (run.event==='workflow_dispatch'||(observeManaged&&(run.event==='schedule'||(allowWorkflowRun&&run.event==='workflow_run'))))&&!existingIds.includes(String(run.id))&&
      Number.isFinite(created)&&created>=Math.floor(notBeforeMs/1000)*1000&&created<=nowMs+MAX_FUTURE_MS;
  });
  // When the dispatch API does not return a run ID, competing candidate
  // dispatches cannot certify which one this recovery requested.
  if(relevant.length>1)return {status:'ambiguous-recovery',run:null};
  const run=relevant[0];
  if(!run||run.status!=='completed')return {status:'pending',run:null};
  if(run.conclusion!=='success')return {status:'failed',run};
  const completed=Date.parse(run.updated_at||'');
  if(!Number.isFinite(completed)||completed<notBeforeMs-10_000||completed>nowMs+MAX_FUTURE_MS)
    return {status:'invalid-completion',run:null};
  return {status:runId!==null?'recovered':observeManaged?'observed-producer-success':'observed-dispatch-success',run};
}
async function waitForFreshSuccess(repo,token,file,criteria,waitMs,pollMs,timing=DEFAULT_TIMING){
  const deadline=timing.elapsedNow()+waitMs;
  while(timing.elapsedNow()<deadline){
    const evidence=recoveryEvidence(await getRuns(repo,token,file),criteria,timing.wallNow());
    if(evidence.status!=='pending')return evidence;
    const remaining=deadline-timing.elapsedNow();
    if(remaining>0)await timing.sleep(Math.min(pollMs,remaining));
  }
  return {status:'pending-timeout',run:null};
}
async function recoverWorkflow(repo,token,config,waitMs,pollMs,allowSchedulerWake=false,timing=DEFAULT_TIMING){
  const checkedAt=new Date(timing.wallNow()).toISOString();
  const initialRuns=await getRuns(repo,token,config.file);
  let plan=recoveryPlan(initialRuns,config,timing.wallNow(),allowSchedulerWake);
  // Monitoring alone may wake a stale scheduler. Re-read immediately before
  // POST; verification callers never dispatch any workflow.
  let baseline=initialRuns;
  if(plan.action==='dispatched'){
    baseline=await getRuns(repo,token,config.file);
    plan=recoveryPlan(baseline,config,timing.wallNow(),allowSchedulerWake);
  }
  const result={file:config.file,label:config.label,checkedAt,...plan};
  if(plan.status!=='pending')return result;
  const criteria={runId:plan.runId??null,notBeforeMs:timing.wallNow(),existingIds:baseline.map(r=>String(r.id)),observeManaged:plan.action!=='dispatched',allowWorkflowRun:config===SAFE_WORKFLOWS[0],requireBotDispatch:config!==SAFE_WORKFLOWS[0]};
  if(plan.action==='dispatched'){
    await dispatchWorkflow(repo,token,config);
    console.log('[RECOVERY] '+config.label+': dispatched bounded scheduler wake-up.');
  }else if(plan.action==='wait-scheduler'){
    console.log('[RECOVERY] '+config.label+': observing native/central recovery; no producer dispatch.');
  }
  const observed=await waitForFreshSuccess(repo,token,config.file,criteria,waitMs,pollMs,timing);
  return {...result,status:observed.status,runId:observed.run?.id||plan.runId||null,
    event:observed.run?.event||null,lastSuccessAt:observed.run?.conclusion==='success'?observed.run.updated_at:plan.lastSuccessAt||null};
}

async function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;
  const waitMs = parsePositiveInt(process.env.KINGS_RECOVERY_WAIT_MS, DEFAULT_WAIT_MS);
  const pollMs = parsePositiveInt(process.env.KINGS_RECOVERY_POLL_MS, DEFAULT_POLL_MS);

  if (!repo || !token) {
    console.log('Workflow recovery skipped: GITHUB_REPOSITORY or GITHUB_TOKEN is unavailable.');
    return;
  }

  const allowSchedulerWake=process.env.KINGS_RECOVERY_SCHEDULER_WAKE==='true'&&
    process.env.GITHUB_WORKFLOW==='Kings System Monitoring';
  const report = {
    version: 1,
    generatedAt: new Date().toISOString(),
    safety: {
      allowlistedWorkflows: SAFE_WORKFLOWS.map((item) => item.file),
      schedulerDispatchAllowed: allowSchedulerWake,
      producerDispatchAllowed: false,
      convoyLiveDispatchAllowed: false,
      personnelWorkflowDispatchAllowed: false
    },
    results: []
  };

  const results = await Promise.all(SAFE_WORKFLOWS.map(async (config) => {
    try {
      return await recoverWorkflow(repo, token, config, waitMs, pollMs, allowSchedulerWake);
    } catch (error) {
      console.error(`[RECOVERY] ${config.label}: ${error.message}`);
      return {
        file: config.file,
        label: config.label,
        checkedAt: new Date().toISOString(),
        action: 'error',
        status: 'error',
        error: error.message,
        httpStatus: error.status || null
      };
    }
  }));

  report.results = results;
  fs.mkdirSync(path.join(process.cwd(), 'output'), { recursive: true });
  fs.writeFileSync(
    path.join(process.cwd(), 'output', 'workflow-recovery.json'),
    JSON.stringify(report, null, 2) + '\n',
    'utf8'
  );

  for (const result of results) {
    console.log(`[RECOVERY] ${result.label}: ${result.status} (${result.action}).`);
    if (!['fresh','recovered','observed-dispatch-success','observed-producer-success','cooldown'].includes(result.status)) {
      console.warn('::warning::Technical recovery requires follow-up: '+result.label+' ('+result.status+').');
    }
  }

  console.log('Safety: only Monitoring may wake the stale Central Scheduler; Driver Updates and Live Tracker are observed without direct dispatch. Convoy and personnel workflows are never dispatched by verification.');
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`Workflow recovery engine failed: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  SAFE_WORKFLOWS,
  ageMinutes,
  needsRecovery,
  isRecentActiveRun,
  parsePositiveInt,
  recoveryPlan,
  recoveryEvidence,
  recoverWorkflow,
  waitForFreshSuccess
};
