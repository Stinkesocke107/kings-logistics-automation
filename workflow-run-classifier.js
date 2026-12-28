'use strict';
const {fullRun: fullRegistrationRun}=require('./driver-registration-recovery-policy');

// Only these two protected producers execute the SAME real synchronization
// on a main code-push as on their schedule/manual trigger. Most Kings push
// workflows are CI or previews; never classify arbitrary push success as live
// production health. This list requires reviewing each workflow's job gates.
const FULL_PRODUCTION_PUSH_WORKFLOWS = new Set([
  'driver-management.yml',
  'staff-management.yml'
]);

function isOperationalWorkflowRun(run, workflowFile) {
  if (!run || typeof run !== 'object') return false;
  // Retired HR command processing is now a manual diagnostic, not a producer.
  if (workflowFile === 'hr-leadership.yml') return false;
  // Ordinary manual onboarding is preview-only and cannot certify either the
  // automatic register or its encrypted checkpoint. Only full native or
  // authorized scheduler recovery counts as a production registration run.
  if (workflowFile === 'driver-register-onboarding.yml') return fullRegistrationRun(run);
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
    return FULL_PRODUCTION_PUSH_WORKFLOWS.has(workflowFile);
  }
  return false;
}

module.exports = { isOperationalWorkflowRun, FULL_PRODUCTION_PUSH_WORKFLOWS };
