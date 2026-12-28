'use strict';

const fs = require('fs');
const path = require('path');
const {fallbackCoverage}=require('./live-map-coverage');
const {recoveryEvidence}=require('./workflow-recovery');

const ROOT = __dirname;
const DEFAULT_STATE_FILE = path.join(ROOT, 'data', 'self-healing-state.json');
const DEFAULT_REPORT_FILE = path.join(ROOT, 'output', 'self-healing.json');
const DEFAULT_WAIT_MS = 90_000;
const DEFAULT_POLL_MS = 5_000;
const RECENT_ACTIVE_MINUTES = 15;
const HISTORY_RETENTION_HOURS = 24;

const SAFE_REPAIRS = Object.freeze([
  Object.freeze({
    id: 'live-tracker',
    label: 'Live Tracker / Statistics',
    workflow: 'live-tracker.yml',
    triggerIssueIds: Object.freeze([
      'workflow-overdue:live-tracker.yml',
      'workflow-failed:live-tracker.yml',
      'stale-data:data/live-tracker-snapshot.json',
      'stale-data:data/statistics.json'
    ]),
    cooldownMinutes: 15,
    attemptWindowMinutes: 120,
    maxAttemptsPerWindow: 2,
    inputs: null
  }),
  Object.freeze({
    id: 'driver-updates',
    label: 'Driver Updates',
    workflow: 'driver-updates.yml',
    triggerIssueIds: Object.freeze([
      'workflow-overdue:driver-updates.yml',
      'workflow-failed:driver-updates.yml'
    ]),
    cooldownMinutes: 15,
    attemptWindowMinutes: 120,
    maxAttemptsPerWindow: 2,
    inputs: null
  }),
  Object.freeze({
    id: 'core-backup',
    label: 'Core Backup',
    workflow: 'core-backup.yml',
    triggerIssueIds: Object.freeze([
      'workflow-overdue:core-backup.yml',
      'workflow-failed:core-backup.yml'
    ]),
    cooldownMinutes: 60,
    attemptWindowMinutes: 360,
    maxAttemptsPerWindow: 2,
    inputs: Object.freeze({ backup_type: 'normal', restore_point_name: '' })
  })
]);

const FORBIDDEN_WORKFLOW_PATTERN = /convoy|hr|staff|management|probation|achievement|milestone|changelog|monthly|weekly|recovery|self-healing/i;

function nowISO(nowMs = Date.now()) {
  return new Date(nowMs).toISOString();
}

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(String(value || ''), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function ageMinutes(timestamp, nowMs = Date.now()) {
  const parsed = Date.parse(timestamp || '');
  if (!Number.isFinite(parsed)) return Number.POSITIVE_INFINITY;
  return Math.max(0, (nowMs - parsed) / 60_000);
}

function isManagedActiveRun(run) {
  return Boolean(run && ['queued', 'in_progress', 'waiting', 'pending', 'requested'].includes(run.status));
}

function isRecentActiveRun(run, nowMs = Date.now()) {
  if (!isManagedActiveRun(run)) return false;
  const timestamp = run.created_at || run.run_started_at;
  const parsed = Date.parse(timestamp || '');
  // An absent or future-dated timestamp cannot prove a safe recent execution.
  if (!Number.isFinite(parsed) || parsed > nowMs + 5 * 60_000) return false;
  return ageMinutes(timestamp, nowMs) <= RECENT_ACTIVE_MINUTES;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readJson(file, fallback = null) {
  if (!fs.existsSync(file)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`Invalid JSON in ${path.relative(ROOT, file)}: ${error.message}`);
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function emptyState() {
  return {
    version: 1,
    mode: 'technical-safe-self-healing',
    updatedAt: null,
    repairs: {}
  };
}

function normalizeAttempt(item) {
  if (!item || typeof item !== 'object') return null;
  const at = String(item.at || '');
  if (!Number.isFinite(Date.parse(at))) return null;
  return {
    at,
    outcome: String(item.outcome || 'unknown'),
    action: String(item.action || 'unknown'),
    runId: item.runId ?? null,
    issueIds: Array.isArray(item.issueIds) ? item.issueIds.map(String) : []
  };
}

function normalizeState(value, nowMs = Date.now()) {
  const state = emptyState();
  // A missing state on the very first run is legitimate. Once a state file
  // exists, however, silently replacing a malformed object with empty repair
  // histories could reset the automated retry/dispatch safety budget.
  if (value == null) return state;
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      value.version !== 1 || value.mode !== 'technical-safe-self-healing' ||
      !value.repairs || typeof value.repairs !== 'object' ||
      Array.isArray(value.repairs)) {
    throw new Error('Invalid Self-Healing state envelope; manual inspection required.');
  }

  const cutoffMs = nowMs - HISTORY_RETENTION_HOURS * 60 * 60 * 1000;
  const repairs = value.repairs && typeof value.repairs === 'object' ? value.repairs : {};

  for (const config of SAFE_REPAIRS) {
    const existing = Object.prototype.hasOwnProperty.call(repairs, config.id);
    if (value.updatedAt && !existing) {
      throw new Error('Missing Self-Healing repair history for ' + config.id);
    }
    const previous = existing ? repairs[config.id] : {};
    if (!previous || typeof previous !== 'object' || Array.isArray(previous)) {
      throw new Error('Invalid Self-Healing repair record for ' + config.id);
    }
    const rawAttempts = previous.attempts ?? [];
    if (!Array.isArray(rawAttempts)) {
      throw new Error('Invalid Self-Healing attempt list for ' + config.id);
    }
    const parsedAttempts = rawAttempts.map(normalizeAttempt);
    if (parsedAttempts.some((item) => !item)) {
      throw new Error('Invalid Self-Healing attempt history for ' + config.id);
    }
    // Neither malformed dates nor timestamps from far in the future may
    // silently reset the attempted-repair budget.
    if (parsedAttempts.some((item) => Date.parse(item.at) > nowMs + 5 * 60_000)) {
      throw new Error('Future-dated Self-Healing attempt for ' + config.id);
    }
    const previousLast = previous.lastAttemptAt || null;
    if (previousLast) {
      const lastMs = Date.parse(previousLast);
      if (!Number.isFinite(lastMs) || lastMs > nowMs + 5 * 60_000 ||
          (lastMs >= cutoffMs && !parsedAttempts.some((item) => item.at === previousLast))) {
        throw new Error('Inconsistent Self-Healing last attempt for ' + config.id);
      }
    }
    const attempts = parsedAttempts
      .filter((item) => Date.parse(item.at) >= cutoffMs)
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

    state.repairs[config.id] = {
      attempts,
      lastAttemptAt: attempts.length ? attempts[attempts.length - 1].at : null,
      lastSuccessAt: previous.lastSuccessAt || null,
      lastFailureAt: previous.lastFailureAt || null
    };
  }

  state.updatedAt = value.updatedAt || null;
  return state;
}

function issueIdsFromHealth(health) {
  return (Array.isArray(health?.issues) ? health.issues : [])
    .map((item) => String(item?.id || '').trim())
    .filter(Boolean);
}

function repairForIssue(issueId) {
  return SAFE_REPAIRS.find((config) => config.triggerIssueIds.includes(issueId)) || null;
}

function attemptBudget(config, state, nowMs = Date.now()) {
  const repairState = state?.repairs?.[config.id] || { attempts: [] };
  const attempts = Array.isArray(repairState.attempts) ? repairState.attempts : [];
  const windowStart = nowMs - config.attemptWindowMinutes * 60_000;
  const attemptsInWindow = attempts.filter((item) => Date.parse(item.at || '') >= windowStart);
  const lastAttemptAt = repairState.lastAttemptAt || (attempts.length ? attempts[attempts.length - 1].at : null);
  const cooldownRemainingMinutes = lastAttemptAt
    ? Math.max(0, config.cooldownMinutes - ageMinutes(lastAttemptAt, nowMs))
    : 0;

  if (cooldownRemainingMinutes > 0) {
    return {
      allowed: false,
      reason: 'cooldown',
      attemptsInWindow: attemptsInWindow.length,
      maxAttemptsPerWindow: config.maxAttemptsPerWindow,
      cooldownRemainingMinutes: Number(cooldownRemainingMinutes.toFixed(2))
    };
  }

  if (attemptsInWindow.length >= config.maxAttemptsPerWindow) {
    return {
      allowed: false,
      reason: 'attempt-budget-exhausted',
      attemptsInWindow: attemptsInWindow.length,
      maxAttemptsPerWindow: config.maxAttemptsPerWindow,
      cooldownRemainingMinutes: 0
    };
  }

  return {
    allowed: true,
    reason: null,
    attemptsInWindow: attemptsInWindow.length,
    maxAttemptsPerWindow: config.maxAttemptsPerWindow,
    cooldownRemainingMinutes: 0
  };
}

function planRepairs(health, state, nowMs = Date.now()) {
  const currentIssueIds = issueIdsFromHealth(health);
  const plans = [];
  const suppressed = [];
  const criticalIssueIds = new Set(
    (Array.isArray(health?.issues) ? health.issues : [])
      .filter((item) => item?.severity === 'critical')
      .map((item) => String(item?.id || ''))
  );

  for (const config of SAFE_REPAIRS) {
    const triggerIssueIds = currentIssueIds.filter((id) => config.triggerIssueIds.includes(id));
    if (!triggerIssueIds.length) continue;

    const budget = attemptBudget(config, state, nowMs);
    const item = {
      id: config.id,
      label: config.label,
      workflow: config.workflow,
      triggerIssueIds,
      budget
    };

    // Both external player-map providers are confirmed down, but the
    // independent official VTC/server fallback is verified. The existing
    // five-minute Live Systems schedule already checks for map recovery.
    // Re-dispatching it for *only* stale map snapshots cannot repair the
    // provider outage and burns the limited repair budget. Never suppress
    // a failed/overdue Live Tracker job or an unverified fallback.
    const mapProviderBlocked = config.id === 'live-tracker' &&
      health?.data?.officialTracker?.mode === 'map-independent' &&
      health?.data?.officialTracker?.status === 'verified' &&
      criticalIssueIds.has('api-health:ETS2Map area') &&
      criticalIssueIds.has('api-health:truckersmp-map-live') &&
      triggerIssueIds.every((id) => id === 'stale-data:data/live-tracker-snapshot.json' ||
        id === 'stale-data:data/statistics.json');
    // A recent, successfully delivered fallback plus an exact population
    // or identity-validation failure proves the scheduler is running but
    // full coverage remains unverified. Let its existing five-minute
    // retries run; do not burn a second dispatch budget on stale snapshots.
    // Failed/overdue producer, stale proof, and transport failures retain
    // their previous repair behavior. This is NOT a recovered/healthy result.
    const mapCoverage=fallbackCoverage(health?.data?.liveDelivery,nowMs);
    const coverageBlocked=config.id==='live-tracker'&&
      health?.data?.officialTracker?.mode==='map-independent'&&
      health?.data?.officialTracker?.status==='verified'&&
      health?.workflows?.some(item=>item.file==='live-tracker.yml'&&item.ok===true)&&
      criticalIssueIds.has('live-map-coverage-unverified')&&
      ['population-mismatch','identity-unverified'].includes(mapCoverage?.reason)&&
      triggerIssueIds.every(id=>id==='stale-data:data/live-tracker-snapshot.json'||
        id==='stale-data:data/statistics.json');
    if(coverageBlocked){
      suppressed.push({...item,suppressionReason:'map-coverage-unverified-scheduled-retry'});
      continue;
    }
    if (mapProviderBlocked) {
      suppressed.push({ ...item, suppressionReason: 'external-map-providers-down' });
      continue;
    }

    if (budget.allowed) plans.push(item);
    else suppressed.push(item);
  }

  const repairableIds = new Set(SAFE_REPAIRS.flatMap((config) => config.triggerIssueIds));
  const unresolvedUnsafe = (Array.isArray(health?.issues) ? health.issues : [])
    .filter((item) => item?.id && !repairableIds.has(String(item.id)))
    .map((item) => ({
      id: String(item.id),
      severity: item.severity === 'critical' ? 'critical' : 'warning',
      system: String(item.system || 'Kings System'),
      message: String(item.message || 'Technical issue requires review.')
    }));

  return { plans, suppressed, unresolvedUnsafe, currentIssueIds };
}

function recordAttempt(state, config, result, issueIds, nowMs = Date.now()) {
  const normalized = normalizeState(state, nowMs);
  if (!normalized.repairs[config.id]) normalized.repairs[config.id] = { attempts: [], lastAttemptAt: null, lastSuccessAt: null, lastFailureAt: null };

  const at = nowISO(nowMs);
  const attempt = {
    at,
    outcome: String(result.status || 'unknown'),
    action: String(result.action || 'unknown'),
    runId: result.runId ?? null,
    issueIds: Array.isArray(issueIds) ? issueIds.map(String) : []
  };

  normalized.repairs[config.id].attempts.push(attempt);
  normalized.repairs[config.id].lastAttemptAt = at;

  if (result.status === 'recovered') normalized.repairs[config.id].lastSuccessAt = at;
  else normalized.repairs[config.id].lastFailureAt = at;

  normalized.updatedAt = at;
  return normalizeState(normalized, nowMs);
}

async function githubJson(repo, token, endpoint, options = {}) {
  const response = await fetch(`https://api.github.com/repos/${repo}${endpoint}`, {
    method: options.method || 'GET',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'kings-logistics-self-healing',
      ...(options.headers || {})
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(20_000)
  });

  if (response.status === 204) return null;
  const text = await response.text();
  let payload = null;
  if (text) {
    try { payload = JSON.parse(text); }
    catch { payload = { raw: text.slice(0, 500) }; }
  }

  if (!response.ok) {
    const error = new Error(payload?.message || `GitHub API returned HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }

  return payload;
}

async function getRuns(repo, token, workflow) {
  const encoded = encodeURIComponent(workflow);
  const data = await githubJson(repo, token, `/actions/workflows/${encoded}/runs?branch=main&per_page=100`);
  if (!Array.isArray(data?.workflow_runs)) {
    throw new Error(`Invalid GitHub run history for ${workflow}; repair dispatch blocked.`);
  }
  return data.workflow_runs;
}

async function dispatchWorkflow(repo, token, config) {
  if (FORBIDDEN_WORKFLOW_PATTERN.test(config.workflow)) {
    throw new Error(`Safety guard blocked non-allowlisted workflow dispatch: ${config.workflow}`);
  }
  if (config !== SAFE_REPAIRS.find(item=>item.id==='core-backup')) {
    throw new Error(`Safety guard: only normal Core Backup may be dispatched directly: ${config.workflow}`);
  }

  const encoded = encodeURIComponent(config.workflow);
  const body = { ref: 'main' };
  if (config.inputs) body.inputs = config.inputs;
  await githubJson(repo, token, `/actions/workflows/${encoded}/dispatches`, { method: 'POST', body });
}

async function waitForResult(repo, token, workflow, notBeforeMs, waitMs, pollMs, expectedRunId = null, observation = null) {
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    const runs = await getRuns(repo, token, workflow);
    if(observation){
      const evidence=recoveryEvidence(runs,{runId:expectedRunId,notBeforeMs,existingIds:observation.existingIds,observeManaged:true,requireBotDispatch:true});
      if(evidence.status!=='pending')return {...evidence,status:evidence.status==='observed-producer-success'?'recovered':evidence.status};
      await sleep(pollMs);
      continue;
    }
    const relevant = runs.filter((run) => {
      // With an existing active run, only its exact immutable GitHub ID
      // counts. Never borrow success from a concurrent or newer unrelated job.
      if (expectedRunId !== null) return String(run.id || '') === String(expectedRunId);
      // A workflow_dispatch recovery has no returned run ID from GitHub's API.
      // At minimum, reject unrelated scheduled/push success and other branches.
      const created = Date.parse(run.created_at || run.run_started_at || '');
      return run.event === 'workflow_dispatch' && run.head_branch === 'main' &&
        Number.isFinite(created) && created >= notBeforeMs - 10_000;
    });

    const success = relevant.find((run) => run.status === 'completed' && run.conclusion === 'success');
    if (success) return { status: 'recovered', run: success };

    const failure = relevant.find((run) => run.status === 'completed' && run.conclusion !== 'success');
    if (failure) return { status: 'failed', run: failure };

    await sleep(pollMs);
  }
  return { status: 'pending-timeout', run: null };
}

async function executeRepair(repo, token, config, waitMs, pollMs) {
  const runs = await getRuns(repo, token, config.workflow);
  const activeRuns=runs.filter(isManagedActiveRun);
  const active = activeRuns[0];
  const delegated=config===SAFE_REPAIRS[0]||config===SAFE_REPAIRS[1];
  let action = 'wait-existing';
  let notBeforeMs = Date.now();

  if (active) {
    const timestamp = active.created_at || active.run_started_at;
    const created = Date.parse(timestamp || '');
    if (activeRuns.length!==1||active.head_branch!=='main'||!isRecentActiveRun(active) || !Number.isFinite(created) ||
        !Number.isSafeInteger(Number(active.id)) || Number(active.id) <= 0) {
      // Never create a second run while any first run remains active.
      // GitHub may be delayed, or its clock/run metadata may be unreliable.
      console.warn(`[SELF-HEAL] ${config.label}: existing ${active.status} run is stale or has uncertain timestamps; manual operator review required. No duplicate dispatch.`);
      return {
        id: config.id, label: config.label, workflow: config.workflow,
        action: 'operator-review', verification: 'existing-active-run',
        status: 'blocked-active-run', runId: active.id || null,
        conclusion: null, completedAt: null
      };
    }
    notBeforeMs = created;
    console.log(`[SELF-HEAL] ${config.label}: recent run already ${active.status}; waiting instead of dispatching a duplicate.`);
  } else if(delegated){
    action='wait-scheduler';
    console.log(`[SELF-HEAL] ${config.label}: observing native/central recovery; no producer dispatch.`);
  } else {
    await dispatchWorkflow(repo, token, config);
    action = 'dispatched';
    console.log(`[SELF-HEAL] ${config.label}: dispatched safe repair workflow ${config.workflow}.`);
  }

  const waited = await waitForResult(repo, token, config.workflow, notBeforeMs, waitMs, pollMs,
    active ? active.id : null, delegated?{existingIds:runs.map(run=>String(run.id))}:null);
  if (waited.status === 'recovered' && config.id === 'live-tracker') {
    const latest = await githubJson(repo, token, '/commits?path=data/live-tracker-snapshot.json&per_page=1');
    const changed = Date.parse(latest?.[0]?.commit?.committer?.date || '');
    if (!Number.isFinite(changed) || changed < notBeforeMs - 15000) {
      waited.status = 'verification-failed';
    }
  }
  let verification = config.id === 'live-tracker' ? 'tracker-snapshot-freshness' : null;
  if (waited.status === 'recovered' && config.id === 'driver-updates') {
    const encoded = '/contents/data/driver-members.json?ref=main';
    const state = await githubJson(repo, token, encoded);
    const valid = Boolean(state?.sha && Number(state?.size) > 100);
    verification = valid ? 'encrypted-driver-baseline-present' : 'driver-baseline-missing';
    if (!valid) waited.status = 'verification-failed';
  }
  if (waited.status === 'recovered' && config.id === 'core-backup') {
    const artifacts = await githubJson(repo, token,
      '/actions/runs/' + waited.run.id + '/artifacts?per_page=100');
    const valid = Array.isArray(artifacts?.artifacts) && artifacts.artifacts.some(
      item => !item.expired && Number(item.size_in_bytes) > 0 &&
        String(item.name || '').startsWith('kings-automation-backup-')
    );
    verification = valid ? 'backup-artifact-upload-confirmed' : 'backup-artifact-missing';
    if (!valid) waited.status = 'verification-failed';
  }
  return {
    id: config.id,
    label: config.label,
    workflow: config.workflow,
    action,
    verification,
    status: waited.status,
    runId: waited.run?.id || null,
    conclusion: waited.run?.conclusion || null,
    completedAt: waited.run?.updated_at || null
  };
}

async function runHealingCycle({ health, state, nowMs = Date.now(), execute = null }) {
  const normalizedState = normalizeState(state, nowMs);
  const plan = planRepairs(health, normalizedState, nowMs);
  let nextState = normalizedState;
  const results = [];

  for (const planned of plan.plans) {
    const config = SAFE_REPAIRS.find((item) => item.id === planned.id);
    if (!config) continue;

    let result;
    try {
      result = execute
        ? await execute(config, planned)
        : { id: config.id, label: config.label, workflow: config.workflow, action: 'not-executed', status: 'error', error: 'No executor supplied.' };
    } catch (error) {
      result = {
        id: config.id,
        label: config.label,
        workflow: config.workflow,
        action: 'error',
        status: 'error',
        error: String(error.message || error),
        httpStatus: error.status || null
      };
    }

    results.push({ ...result, triggerIssueIds: planned.triggerIssueIds });
    nextState = recordAttempt(nextState, config, result, planned.triggerIssueIds, Date.now());
  }

  const hasFailedRepair = results.some((item) => item.status !== 'recovered');
  const hasCriticalUnsafe = plan.unresolvedUnsafe.some((item) => item.severity === 'critical');
  const hasSuppressed = plan.suppressed.length > 0;
  const status = hasFailedRepair || hasCriticalUnsafe || hasSuppressed
    ? 'escalation-required'
    : results.length
      ? 'repairs-completed'
      : health?.status === 'HEALTHY'
        ? 'healthy-no-action'
        : 'no-safe-repair-available';

  return { status, plan, results, state: nextState };
}

async function main() {
  const repo = process.env.GITHUB_REPOSITORY || '';
  const token = process.env.GITHUB_TOKEN || '';
  const healthFile = path.resolve(process.env.KINGS_SELF_HEAL_HEALTH_FILE || path.join(ROOT, 'data', 'system-health.json'));
  const stateFile = path.resolve(process.env.KINGS_SELF_HEAL_STATE_FILE || DEFAULT_STATE_FILE);
  const reportFile = path.resolve(process.env.KINGS_SELF_HEAL_REPORT_FILE || DEFAULT_REPORT_FILE);
  const waitMs = parsePositiveInt(process.env.KINGS_SELF_HEAL_WAIT_MS, DEFAULT_WAIT_MS);
  const pollMs = parsePositiveInt(process.env.KINGS_SELF_HEAL_POLL_MS, DEFAULT_POLL_MS);

  const health = readJson(healthFile, null);
  if (!health) throw new Error(`${path.relative(ROOT, healthFile)} is missing. Run system-monitoring.js first.`);

  const state = normalizeState(readJson(stateFile, null));
  const canExecute = Boolean(repo && token);

  const cycle = await runHealingCycle({
    health,
    state,
    execute: canExecute
      ? (config) => executeRepair(repo, token, config, waitMs, pollMs)
      : null
  });

  const report = {
    version: 1,
    point: 21,
    generatedAt: new Date().toISOString(),
    mode: 'technical-safe-self-healing',
    initialHealth: {
      status: health.status || 'UNKNOWN',
      criticalIssues: Number(health.summary?.criticalIssues || 0),
      warnings: Number(health.summary?.warnings || 0),
      issueIds: issueIdsFromHealth(health)
    },
    safety: {
      allowlistedWorkflows: SAFE_REPAIRS.map((item) => item.workflow),
      directDispatchWorkflows: ['core-backup.yml'],
      forbiddenPattern: FORBIDDEN_WORKFLOW_PATTERN.source,
      convoyLiveDispatchAllowed: false,
      personnelWorkflowDispatchAllowed: false,
      discordMutationAllowed: false,
      roleOrMemberMutationAllowed: false,
      automaticRestoreAllowed: false,
      forcePushAllowed: false
    },
    planning: {
      planned: cycle.plan.plans,
      suppressed: cycle.plan.suppressed,
      unsafeOrManualOnlyIssues: cycle.plan.unresolvedUnsafe
    },
    results: cycle.results,
    status: cycle.status
  };

  writeJson(stateFile, cycle.state);
  writeJson(reportFile, report);

  console.log('Kings Self-Healing — Point 21');
  console.log(`Initial health: ${report.initialHealth.status}; Critical=${report.initialHealth.criticalIssues}; Warnings=${report.initialHealth.warnings}`);
  console.log(`Planned safe repairs: ${cycle.plan.plans.length}`);
  console.log(`Suppressed by safe retry policy or budget/cooldown: ${cycle.plan.suppressed.length}`);
  for(const item of cycle.plan.suppressed) console.log(`[SELF-HEAL] ${item.label}: no extra dispatch (${item.suppressionReason || item.budget.reason || 'unknown'})`);
  console.log(`Manual-only/unrepairable issues: ${cycle.plan.unresolvedUnsafe.length}`);
  for (const result of cycle.results) {
    console.log(`[SELF-HEAL] ${result.label}: ${result.status} (${result.action})${result.runId ? ` run=${result.runId}` : ''}`);
  }
  console.log(`Self-Healing status: ${cycle.status}`);
  console.log('Safety: only normal Core Backup may be dispatched directly. Live Tracker and Driver Updates are observed; central scheduler owns their recovery. No Convoy live, HR, Staff, Management, personnel, Discord role/member, restore or force-push actions are permitted.');

  if (!canExecute && cycle.plan.plans.length) {
    console.error('Safe repairs were required but GITHUB_REPOSITORY/GITHUB_TOKEN is unavailable.');
    process.exitCode = 1;
  } else if (cycle.status === 'escalation-required' ||
             (cycle.status === 'no-safe-repair-available' && Number(health.summary?.criticalIssues || 0) > 0)) {
    // Unrelated, non-critical provider/verification warnings cannot be
    // repaired by this restricted engine. Keep them in the report and Discord
    // monitoring, but do not claim the *repair engine* failed to operate.
    // Critical unrepairable faults always remain a hard failure.
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`Kings Self-Healing failed: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  SAFE_REPAIRS,
  FORBIDDEN_WORKFLOW_PATTERN,
  ageMinutes,
  isRecentActiveRun,
  isManagedActiveRun,
  executeRepair,
  waitForResult,
  parsePositiveInt,
  emptyState,
  normalizeState,
  issueIdsFromHealth,
  repairForIssue,
  attemptBudget,
  planRepairs,
  recordAttempt,
  runHealingCycle
};
