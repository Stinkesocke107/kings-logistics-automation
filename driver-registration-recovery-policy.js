'use strict';
// The existing private writer owns all Discord checks and writes. This
// additional GET-only authorization examines GitHub run metadata, not HR data.
const RECOVERY_TITLE='Kings Driver Register Onboarding Check (scheduled recovery)';
const BOT='github-actions[bot]';
const MIN_AGE_MS=150*60000;
const COOLDOWN_MS=60*60000;
const MAX_FUTURE_MS=5*60000;
const idOk=v=>/^\d+$/.test(String(v||''))&&Number.isSafeInteger(Number(v))&&Number(v)>0;
function trustedRecoveryRun(r){
  return r?.event==='workflow_dispatch'&&r.display_title===RECOVERY_TITLE&&
    r.actor?.login===BOT&&r.triggering_actor?.login===BOT&&r.run_attempt===1;
}
function fullRun(r){return r?.head_branch==='main'&&(r.event==='schedule'||trustedRecoveryRun(r));}
function validateRecovery(snapshot,currentId,now=Date.now()){
  const runs=snapshot?.workflow_runs;
  if(!idOk(currentId)||!Number.isFinite(now)||!Array.isArray(runs)||runs.length<1||runs.length>50||
     runs.some(r=>!idOk(r?.id)||r.head_branch!=='main')||
     new Set(runs.map(r=>String(r.id))).size!==runs.length)throw Error('run-history-unverified');
  if(runs.length===50){
    const oldest=Math.min(...runs.map(r=>Date.parse(r.created_at||'')));
    if(!Number.isFinite(oldest)||oldest>now-MIN_AGE_MS)throw Error('run-history-window-incomplete');
  }
  const current=runs.find(r=>String(r.id)===String(currentId));
  if(!trustedRecoveryRun(current)||current.status!=='in_progress'||current.run_attempt!==1)throw Error('current-recovery-unverified');
  const started=Date.parse(current.created_at||'');
  if(!Number.isFinite(started)||started>now+MAX_FUTURE_MS||now-started>30*60000)throw Error('recovery-age-unverified');
  // No competing in-progress writer. Queued runs share the existing lock;
  // stop if a native/authorized recovery started before this run.
  const relevant=runs.filter(r=>String(r.id)!==String(currentId)&&fullRun(r));
  for(const r of relevant){
    if(['in_progress','waiting','requested','pending'].includes(r.status))throw Error('competing-registration-run');
    if(r.status!=='completed'&&r.status!=='queued')throw Error('run-state-unverified');
    if(r.status!=='completed')continue;
    const at=Date.parse(r.updated_at||'');
    if(!Number.isFinite(at)||at>now+MAX_FUTURE_MS)throw Error('completion-time-unverified');
    if(r.conclusion==='success'&&now-at<MIN_AGE_MS)throw Error('registration-already-fresh');
    if(r.conclusion!=='skipped'&&now-at<COOLDOWN_MS)throw Error('registration-recovery-cooldown');
  }
  return true;
}
if(require.main===module){
  try{const source=JSON.parse(require('node:fs').readFileSync(0,'utf8'));validateRecovery(source,process.argv[2]);console.log('Driver registration scheduler recovery: authorized by fresh run history.');}
  catch{console.error('Driver registration scheduler recovery blocked (no automatic private writes).');process.exitCode=1;}
}
module.exports={trustedRecoveryRun,fullRun,validateRecovery,RECOVERY_TITLE,MIN_AGE_MS,COOLDOWN_MS};
