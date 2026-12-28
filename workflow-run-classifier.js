'use strict';
const {fullRun: fullRegistrationRun}=require('./driver-registration-recovery-policy');

// Only explicitly reviewed protected producers execute the SAME real sync
// on a main code-push as on their schedule/manual trigger.
const FULL_PRODUCTION_PUSH_WORKFLOWS = new Set([
  'driver-management.yml',
  'staff-management.yml'
]);

// These three workflows run their real main-branch technical checks, not
// CI-only tests, on push. A successful check is evidence of execution, NOT
// evidence that an external dependency or the full production gate passed.
const FULL_TECHNICAL_PUSH_WORKFLOWS = new Set([
  'self-healing.yml',
  'final-freeze-verification.yml',
  'monthly-report-verification.yml'
]);
function explicitMainRun(run) {
  return run.head_branch === 'main' && !(run.status === 'completed' && run.conclusion === 'skipped');
}

function isOperationalWorkflowRun(run, workflowFile) {
  if (!run || typeof run !== 'object') return false;
  // Retired HR command processing is now a manual diagnostic, not a producer.
  if (workflowFile === 'hr-leadership.yml') return false;
  // Ordinary manual onboarding is preview-only and cannot certify either the
  // automatic register or its encrypted checkpoint. Only full native or
  // authorized scheduler recovery counts as a production registration run.
  if (workflowFile === 'driver-register-onboarding.yml') return fullRegistrationRun(run);
  // A generic manual title cannot prove publication vs preview. A previous-
  // month review cannot stand in for the current recurring verification.
  if (workflowFile === 'monthly-report.yml') {
    return run.event === 'schedule' || (run.event === 'workflow_dispatch' &&
      explicitMainRun(run) && run.display_title === 'Kings Monthly Report (publish)');
  }
  if (workflowFile === 'monthly-report-verification.yml' && run.event === 'workflow_dispatch') {
    return explicitMainRun(run) && run.display_title === 'Kings Monthly Report Verification (current)';
  }
  if (workflowFile === 'monthly-report-verification.yml' && run.event === 'workflow_run') return false;
  if (run.event === 'schedule') return true;
  if (run.event === 'workflow_run') {
    // Personnel-only callbacks cannot prove the full Event/HR dashboard run.
    if (workflowFile === 'leadership-dashboard.yml') return false;
    // Trigger-guard skips never executed an actual production check.
    return !(run.status === 'completed' && run.conclusion === 'skipped');
  }
  if (run.event === 'workflow_dispatch') {
    // Convoy manual dry-runs are not a live Convoy health check.
    return workflowFile !== 'convoy-checker.yml' ||
      run.display_title === 'Kings Convoy Checker (live)';
  }
  if (run.event === 'push') {
    return explicitMainRun(run) && (FULL_PRODUCTION_PUSH_WORKFLOWS.has(workflowFile) ||
      FULL_TECHNICAL_PUSH_WORKFLOWS.has(workflowFile));
  }
  return false;
}

module.exports = { isOperationalWorkflowRun, FULL_PRODUCTION_PUSH_WORKFLOWS, FULL_TECHNICAL_PUSH_WORKFLOWS };
