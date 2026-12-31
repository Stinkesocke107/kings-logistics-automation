'use strict';

// Read-only evaluator for the actual creation time of a periodic GitHub
// Actions schedule run. Manual recovery and push checks are NOT replacements
// for the expected scheduled occurrence. All calculations use UTC.
function assessDailyUtcSchedule(runs, {
  hour, minute, graceMinutes = 120, intervalHours = 24, now = Date.now()
} = {}) {
  if (!Number.isInteger(hour) || hour < 0 || hour > 23 ||
      !Number.isInteger(minute) || minute < 0 || minute > 59 ||
      !Number.isInteger(intervalHours) || intervalHours < 1 || 24 % intervalHours !== 0 ||
      !Number.isInteger(graceMinutes) || graceMinutes < 0 || graceMinutes > intervalHours * 60) {
    throw new Error('Invalid monitored daily UTC schedule');
  }
  const nowMs = new Date(now).getTime();
  if (!Number.isFinite(nowMs)) throw new Error('Invalid schedule monitor clock');

  const expected = new Date(nowMs);
  expected.setUTCHours(hour, minute, 0, 0);
  const intervalMs=intervalHours*3600000;
  const anchorMs=expected.getTime();
  // Assess the most recent slot whose grace period has expired; for a daily
  // schedule this is the same as the original today/yesterday calculation.
  const expectedMs=anchorMs+Math.floor((nowMs-graceMinutes*60000-anchorMs)/intervalMs)*intervalMs;
  const dueAt = new Date(expectedMs).toISOString();
  const scheduledRuns = (Array.isArray(runs) ? runs : [])
    .filter(run => run?.event === 'schedule' && typeof run.created_at === 'string')
    .map(run => ({id:run.id || null, timestamp:Date.parse(run.created_at)}))
    .filter(run => Number.isFinite(run.timestamp) && run.timestamp <= nowMs)
    .sort((a,b)=>a.timestamp-b.timestamp);

  // A run is assigned to the expected UTC scheduled slot,
  // with 5 minutes allowance for a GitHub clock timestamp preceding the slot.
  const match = scheduledRuns.find(run =>
    run.timestamp >= expectedMs - 5 * 60000 && run.timestamp < expectedMs + intervalMs - 5 * 60000
  );
  if (!match) {
    return {
      status:'missing', expectedAt:dueAt, actualAt:null,
      delayMinutes:null, graceMinutes,
      latestScheduledAt:scheduledRuns.length ? new Date(scheduledRuns[scheduledRuns.length - 1].timestamp).toISOString() : null
    };
  }
  const delayMinutes = Math.max(0, Math.floor((match.timestamp - expectedMs) / 60000));
  return {
    status:match.timestamp - expectedMs > graceMinutes * 60000 ? 'late' : 'on-time',
    expectedAt:dueAt, actualAt:new Date(match.timestamp).toISOString(),
    delayMinutes, graceMinutes, runId:match.id
  };
}
// Separate native cadence from the last successful full registration workflow.
// A recent authorized catch-up is continuity evidence, not proof that GitHub
// delivered the native cron or that a new HR admission occurred.
const {fullRun:fullRegistrationRun,MIN_AGE_MS}=require('./driver-registration-recovery-policy');
function assessRegistrationRecovery(runs,now=Date.now()){
  const nowMs=new Date(now).getTime();
  if(!Number.isFinite(nowMs))throw Error('Invalid registration recovery clock');
  const successes=(Array.isArray(runs)?runs:[]).filter(r=>
    fullRegistrationRun(r)&&r.status==='completed'&&r.conclusion==='success'&&
    Number.isSafeInteger(r.id)&&r.id>0
  ).map(r=>({runId:r.id,source:r.event==='schedule'?'native-schedule':'trusted-scheduler-recovery',
    created:Date.parse(r.created_at||''),completed:Date.parse(r.updated_at||'')}))
    .filter(r=>Number.isFinite(r.created)&&Number.isFinite(r.completed)&&
      r.created>0&&r.completed>=r.created&&r.completed<=nowMs)
    .sort((a,b)=>b.completed-a.completed);
  const latest=successes[0];
  const recoveryThresholdMinutes=MIN_AGE_MS/60000;
  if(!latest)return {status:'no-verified-full-success',recoveryThresholdMinutes,lastFullSuccess:null};
  return {
    status:nowMs-latest.completed<MIN_AGE_MS?'recent-full-success':'recovery-window-elapsed',
    recoveryThresholdMinutes,
    lastFullSuccess:{runId:latest.runId,source:latest.source,completedAt:new Date(latest.completed).toISOString()},
    // Time threshold only; active-run, cooldown, identity and private authority
    // gates remain independent. This read-only evaluator never dispatches.
    recoveryWindowAt:new Date(latest.completed+MIN_AGE_MS).toISOString()
  };
}
module.exports={assessDailyUtcSchedule,assessRegistrationRecovery};
