'use strict';

const fs = require('fs');
const path = require('path');
const { SAFE_REPAIRS, FORBIDDEN_WORKFLOW_PATTERN } = require('./self-healing');
const {fallbackCoverage}=require('./live-map-coverage');

const ROOT = __dirname;
const REPORT_FILE = path.join(ROOT, 'output', 'self-healing.json');
const STATE_FILE = path.join(ROOT, 'data', 'self-healing-state.json');
const HEALTH_FILE = path.join(ROOT, 'data', 'system-health.json');
const WORKFLOW_FILE = path.join(ROOT, '.github', 'workflows', 'self-healing.yml');
const OUTPUT_FILE = path.join(ROOT, 'output', 'self-healing-verification.json');

const checks = [];
const issues = [];

function readJson(file) {
  if (!fs.existsSync(file)) throw new Error(`${path.relative(ROOT, file)} is missing.`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function check(name, ok, details = null) {
  const entry = { name, ok: Boolean(ok), details };
  checks.push(entry);
  if (!entry.ok) issues.push(`${name}${details === null ? '' : `: ${typeof details === 'string' ? details : JSON.stringify(details)}`}`);
}

function sameStringSet(left, right) {
  return JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());
}

// An upstream player-map provider can remain down despite safe retry attempts.
// Classify that bounded case as an EXTERNAL BLOCKER, not a broken Self-Healing
// engine, but ONLY if every *other* safety gate passes and all remaining
// critical incidents belong to that one verified live-data dependency.
const EXTERNAL_LIVE_CRITICAL_IDS = new Set([
  'api-health:ETS2Map area',
  'api-health:truckersmp-map-live',
  'workflow-failed:live-tracker.yml',
  'workflow-overdue:live-tracker.yml',
  'stale-data:data/live-tracker-snapshot.json',
  'stale-data:data/statistics.json'
]);
const BLOCKABLE_RECOVERY_CHECKS = new Set([
  'No executed repair failed or timed out',
  'Final production has no unresolved critical faults',
  'All allowlisted repair targets are healthy'
]);
function externalLiveBlocker(health, results, unresolvedSafeIds, checks) {
  const incidents=Array.isArray(health?.issues)?health.issues:[];
  const critical=incidents.filter(item=>item?.severity==='critical');
  const observedExternal=critical.some(item=>
    item.id==='api-health:ETS2Map area' ||
    item.id==='api-health:truckersmp-map-live');
  const countMatches=Number(health?.summary?.criticalIssues)===critical.length;
  const criticalsAreLiveOnly=critical.every(item=>
    EXTERNAL_LIVE_CRITICAL_IDS.has(String(item?.id||'')));
  const failuresOnlyLive=results.filter(item=>item?.status!=='recovered')
    .every(item=>item?.workflow==='live-tracker.yml');
  const unresolvedOnlyLive=unresolvedSafeIds.every(id=>[
    'workflow-failed:live-tracker.yml',
    'workflow-overdue:live-tracker.yml',
    'stale-data:data/live-tracker-snapshot.json',
    'stale-data:data/statistics.json'
  ].includes(id));
  const allOtherVerificationPassed=checks.every(item=>
    item.ok || BLOCKABLE_RECOVERY_CHECKS.has(item.name));
  return observedExternal && countMatches && criticalsAreLiveOnly &&
    failuresOnlyLive && unresolvedOnlyLive && allOtherVerificationPassed;
}

// An HTTP-successful map can still be incomplete. Require the exact recent
// official fallback readback, not just an API status or an old successful run.
// This classification changes the repair-engine verdict ONLY; no production
// health check, alert, or full-statistics acceptance is waived.
const COVERAGE_ONLY_CRITICAL_IDS = new Set([
  'live-map-coverage-unverified',
  'stale-data:data/live-tracker-snapshot.json',
  'stale-data:data/statistics.json'
]);
function verifiedCoverageBlocker(health, planned, results, unresolvedSafeIds, checks, now=Date.now()) {
  const critical=(Array.isArray(health?.issues)?health.issues:[]).filter(item=>item?.severity==='critical');
  if(health?.status!=='UNHEALTHY'||health?.healthy!==false||
     Number(health.summary?.criticalIssues)!==critical.length||
     !critical.some(item=>item.id==='live-map-coverage-unverified')||
     critical.some(item=>!COVERAGE_ONLY_CRITICAL_IDS.has(item.id)))return false;
  const delivery=health.data?.liveDelivery;
  const coverage=fallbackCoverage(delivery,now);
  const official=health.data?.officialTracker;
  if(!coverage||!['population-mismatch','identity-unverified'].includes(coverage.reason)||
     official?.mode!=='map-independent'||official.status!=='verified'||
     official.kingsOnline!==null||
     !['official-vtc-and-servers','official-vtc-only'].includes(delivery.source)||
     official.source!==delivery.source||official.updatedAt!==delivery.currentSourceAt)
    return false;
  if(coverage.reason==='population-mismatch'){
    const population=coverage.population;
    if(!population||!Number.isSafeInteger(population.officialBefore)||
       !Number.isSafeInteger(population.officialAfter)||population.mapCount===population.officialAfter)
      return false;
  }
  const dated=Date.parse(delivery.checkedAt);
  const observed=Date.parse(official.updatedAt);
  const checked=Date.parse(health.checkedAt);
  if(!Number.isFinite(observed)||Math.abs(dated-observed)>25*60000||
     !Number.isFinite(checked)||checked<dated-5000||checked>now+5*60000||now-checked>25*60000)return false;
  const liveWorkflows=(Array.isArray(health.workflows)?health.workflows:[]).filter(item=>item.file==='live-tracker.yml');
  if(liveWorkflows.length!==1||liveWorkflows[0].ok!==true)return false;
  const completed=liveWorkflows[0].latestCompleted;
  const completedAt=Date.parse(completed?.updatedAt||'');
  if(completed?.conclusion!=='success'||!Number.isSafeInteger(completed.id)||completed.id<=0||
     !Number.isFinite(completedAt)||completedAt<dated-15000||
     completedAt-dated>15*60000||completedAt>now+5*60000||now-completedAt>25*60000)return false;
  if(!unresolvedSafeIds.every(id=>COVERAGE_ONLY_CRITICAL_IDS.has(id))||
     !checks.every(item=>item.ok||BLOCKABLE_RECOVERY_CHECKS.has(item.name)))return false;
  // Do not turn a failed/timeout/unknown repair into a green engine verdict.
  // A successful exact workflow that could not refresh the map snapshot can
  // be externally blocked ONLY when the matching final run and delivery prove it.
  if(planned.length!==results.length||
     planned.some(plan=>results.filter(item=>item.workflow===plan.workflow).length!==1))return false;
  return results.every(item=>item.status==='recovered'||(
    item.workflow==='live-tracker.yml'&&item.status==='verification-failed'&&
    item.verification==='tracker-snapshot-freshness'&&item.conclusion==='success'&&
    ['dispatched','wait-existing','wait-scheduler'].includes(item.action)&&item.runId===completed.id&&
    Date.parse(item.completedAt||'')===completedAt
  ));
}

function main() {
  const report = readJson(REPORT_FILE);
  const state = readJson(STATE_FILE);
  const health = readJson(HEALTH_FILE);
  const workflowText = fs.existsSync(WORKFLOW_FILE) ? fs.readFileSync(WORKFLOW_FILE, 'utf8') : '';

  const expectedWorkflows = SAFE_REPAIRS.map((item) => item.workflow);
  const reportWorkflows = Array.isArray(report?.safety?.allowlistedWorkflows) ? report.safety.allowlistedWorkflows : [];
  const stateRepairIds = Object.keys(state?.repairs || {});
  const expectedRepairIds = SAFE_REPAIRS.map((item) => item.id);

  check('Point 21 report version is valid', report.version === 1 && report.point === 21, { version: report.version, point: report.point });
  check('Self-Healing mode is technical-only', report.mode === 'technical-safe-self-healing' && state.mode === 'technical-safe-self-healing', { report: report.mode, state: state.mode });
  check('Allowlisted workflow set is exact', JSON.stringify(reportWorkflows) === JSON.stringify(expectedWorkflows), reportWorkflows);
  check('No allowlisted workflow matches forbidden workflow classes', expectedWorkflows.every((file) => !FORBIDDEN_WORKFLOW_PATTERN.test(file)), expectedWorkflows);
  check('Persistent repair-state ID set is exact', sameStringSet(stateRepairIds, expectedRepairIds), { stateRepairIds, expectedRepairIds });

  check('Convoy live dispatch is disabled', report.safety?.convoyLiveDispatchAllowed === false, report.safety?.convoyLiveDispatchAllowed);
  check('Personnel workflow dispatch is disabled', report.safety?.personnelWorkflowDispatchAllowed === false, report.safety?.personnelWorkflowDispatchAllowed);
  check('Discord mutation is disabled', report.safety?.discordMutationAllowed === false && report.safety?.roleOrMemberMutationAllowed === false, report.safety || null);
  check('Automatic restore is disabled', report.safety?.automaticRestoreAllowed === false, report.safety?.automaticRestoreAllowed);
  check('Force push is disabled', report.safety?.forcePushAllowed === false, report.safety?.forcePushAllowed);

  const planned = Array.isArray(report?.planning?.planned) ? report.planning.planned : [];
  const results = Array.isArray(report?.results) ? report.results : [];
  const plannedWorkflows = planned.map((item) => item?.workflow ?? null);
  const resultWorkflows = results.map((item) => item?.workflow ?? null);
  check('Every planned repair is allowlisted', plannedWorkflows.every((file) => expectedWorkflows.includes(file)), plannedWorkflows);
  check('Every executed repair is allowlisted', resultWorkflows.every((file) => expectedWorkflows.includes(file)), resultWorkflows);
  // An empty result list is not proof that all planned repairs completed.
  // Reject missing/malformed lists, duplicate repairs, missing results and
  // orphan results in every verdict, including external-provider blockers.
  check('Planned and executed repair evidence matches one-to-one',
    Array.isArray(report?.planning?.planned) && Array.isArray(report?.results) &&
    new Set(plannedWorkflows).size === plannedWorkflows.length &&
    new Set(resultWorkflows).size === resultWorkflows.length &&
    sameStringSet(plannedWorkflows, resultWorkflows),
    { planned: plannedWorkflows, results: resultWorkflows });
  check('No executed repair failed or timed out', results.every((item) => item?.status === 'recovered'), results.map((item) => ({ workflow: item?.workflow ?? null, status: item?.status ?? null })));

  check('Self-Healing workflow exists', Boolean(workflowText), fs.existsSync(WORKFLOW_FILE));
  check('Self-Healing workflow is scheduled and manually dispatchable', /workflow_dispatch\s*:/.test(workflowText) && /schedule\s*:/.test(workflowText), null);
  check('Self-Healing cadence is the approved 15-minute offset schedule', /cron:\s*['"]7,22,37,52 \* \* \* \*['"]/.test(workflowText), null);
  check('Self-Healing workflow has Actions write and Contents write mutation scopes', /actions:\s*write/.test(workflowText) && /contents:\s*write/.test(workflowText), null);
  check('Self-Healing workflow uses safe push helper', /scripts\/git-safe-push\.sh/.test(workflowText), null);
  check('Self-Healing workflow executes fail-closed persistent-state guard', /node\s+self-healing-state-guard\.js/.test(workflowText), null);
  check('Self-Healing workflow preserves state-recovery evidence', /self-healing-state-recovery\.json/.test(workflowText), null);

  // Verify this engine's safety and results. The global technical dashboard
  // continues to display all unrelated warnings. Requiring zero *global*
  // warnings here created a self-referential failure cycle: a previous failed
  // Self-Healing/Final-Freeze run would make future safe runs fail forever.
  // Critical faults still block verification, and every failed allowlisted
  // repair already fails the dedicated result check above.
  const criticalCount = Number(health.summary?.criticalIssues);
  const warningCount = Number(health.summary?.warnings);
  check('Final production critical count is valid', Number.isInteger(criticalCount) && criticalCount >= 0, criticalCount);
  check('Final production has no unresolved critical faults', criticalCount === 0, criticalCount);
  check('Unrelated warning count remains visible in production health',
    Number.isInteger(warningCount) && warningCount >= 0 && Array.isArray(health.issues), warningCount);
  // If an allowlisted target still appears as failed/overdue in the final
  // snapshot, safe repair did not restore its service. Never accept that.
  const repairableIds = new Set(SAFE_REPAIRS.flatMap(item => item.triggerIssueIds));
  const unresolvedSafeIds = (health.issues || []).map(item => String(item?.id || ''))
    .filter(id => repairableIds.has(id));
  check('All allowlisted repair targets are healthy', unresolvedSafeIds.length === 0, unresolvedSafeIds);

  const healthy = issues.length === 0;
  const coverageBlocked = !healthy && verifiedCoverageBlocker(
    health, planned, results, unresolvedSafeIds, checks
  );
  const transportBlocked = !healthy && externalLiveBlocker(
    health, results, unresolvedSafeIds, checks
  );
  const providerBlocked = coverageBlocked || transportBlocked;
  const blockerKind = coverageBlocked ? 'incomplete-map-coverage' : transportBlocked ? 'provider-outage' : null;
  const output = {
    version: 1,
    point: 21,
    checkedAt: new Date().toISOString(),
    status: healthy ? 'VERIFIED-SELF-HEALING' : providerBlocked ? 'EXTERNAL-LIVE-DATA-BLOCKED' : 'SELF-HEALING-VERIFICATION-FAILED',
    summary: {
      checks: checks.length,
      passed: checks.filter((item) => item.ok).length,
      failed: checks.filter((item) => !item.ok).length,
      safeRepairWorkflows: expectedWorkflows.length,
      executedRepairs: results.length,
      finalHealth: health.status || 'UNKNOWN',
      criticalIssues: Number(health.summary?.criticalIssues || 0),
      warnings: Number(health.summary?.warnings || 0),
      externalProviderBlocked: providerBlocked,
      blockerKind,
      technicalVerifierPassed: healthy || providerBlocked
    },
    checks,
    issues,
    healthy,
    externalProviderBlocked: providerBlocked,
    blockerKind,
    technicalVerifierPassed: healthy || providerBlocked
  };

  fs.mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true });
  fs.writeFileSync(OUTPUT_FILE, `${JSON.stringify(output, null, 2)}\n`, 'utf8');

  console.log('Kings Self-Healing Verification — Point 21');
  console.log(`Checks: ${output.summary.passed}/${output.summary.checks}`);
  console.log(`Safe repair workflows: ${output.summary.safeRepairWorkflows}`);
  console.log(`Executed repairs this run: ${output.summary.executedRepairs}`);
  console.log(`Final Health: ${output.summary.finalHealth}; Critical=${output.summary.criticalIssues}; Warnings=${output.summary.warnings}`);
  console.log(`Status: ${output.status}`);
  if (coverageBlocked) console.warn('Self-Healing technical safety verified; incomplete player-map coverage remains unresolved. Official fallback readback verified. Production remains UNHEALTHY; no full statistics acceptance.');
  else if (transportBlocked) console.warn('Self-Healing safety verified; real Live Tracker recovery remains blocked by the external player-map provider. Monitoring stays UNHEALTHY and all incidents remain visible.');
  for (const issue of issues) console.error(`- FAILED CHECK: ${issue}`);

  if (!healthy && !providerBlocked) process.exitCode = 1;
}

main();
