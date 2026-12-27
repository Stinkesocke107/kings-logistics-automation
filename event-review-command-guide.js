'use strict';
// Text displayed in the PRIVATE Event Leadership dashboard only.
// The production command parser and human-authority checks remain unchanged.
const ACTIONS = Object.freeze([
  {action:'start',label:'Start review',suffix:'start'},
  {action:'block',label:'Needs evidence',suffix:'block'},
  {action:'reopen',label:'Reopen case',suffix:'reopen'},
  {action:'record_check',label:'Record original check',
    suffix:'record_check STAFF_RECORD ORIGINAL_RECORDS_CHECKED'}
]);

function renderEventReviewCommandGuide(state = {}) {
  const initialized = state.discordReviewCursor !== undefined;
  const ignored = Number.isSafeInteger(state.discordReviewIgnored)
    ? state.discordReviewIgnored : 'Unknown';
  const tick = String.fromCharCode(96);
  const lines = [
    initialized
      ? 'Review reader initialized (not a live availability check).' 
      : 'Review reader is NOT initialized; commands cannot be assumed active.',
    'Use the current code above in this private channel:',
    ...ACTIONS.map(x => '• ' + x.label + ': ' + tick +
      '!kings-review <KR_CODE> ' + x.suffix + tick),
    'Wait for the overview to update. For record_check, start and inspect the original record first. Evidence: STAFF_RECORD, ORIGINAL_DISCORD or ORIGINAL_EVENT_PAGE.',
    'Review progress only — NOT Event approvals or bookings.',
    'Unapplied or invalid commands: ' + ignored + ' (saved count only).'
  ];
  const output = lines.join('\n');
  if (output.length > 1024) throw Error('Private command help exceeds Discord limit');
  return output;
}
module.exports = {ACTIONS,renderEventReviewCommandGuide};

