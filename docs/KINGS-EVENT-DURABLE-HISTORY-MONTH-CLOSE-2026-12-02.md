# Event durable history and month-close (2 December 2026)

This is a non-destructive implementation of the source inventory and period
statistics, not a complete original-source archive or release approval.

- The existing protected Event Leadership report refresh reads Convoy Center
  and the sanitized frozen Legacy archive. Reconcile the original and overview
  inventories, timestamps and identities before writing the existing AES state.
- Preserve the last observed normalized registration for each distinct event.
  A current Center record supersedes a matching frozen Legacy copy. Refuse
  ambiguous identity changes, incomplete scans and duplicate records.
- Missing past records can be counted only if they were last seen after their
  recorded event day ended. Missing future records never become past claims
  solely because time passes. Cancellation, deduplication and confirmed-slot
  subset follow the existing participation calculation.
- The existing Event dashboard derives the last completed UTC week and month
  from this protected data, without touching publishedWeeklyKeys or
  publishedMonthlyKeys. Values are source claims, not independently verified
  attendance or full historical coverage. Older missing original records
  remain unknown.
- The existing regular Monthly Report reads the encrypted retained inventory
  plus a fresh reconciled Convoy source in memory. It still requires complete
  daily VTC statistics, so this is not permission to fabricate missing
  November 2026 dates or publish an incomplete official report. Historical
  publication keys and previously published reports are not rewritten.
- The monthly cleanup preview only counts already-archived, unlocked,
  final-status, prior-UTC-month Center originals with a matching saved
  departure, status and identity. It authorizes zero deletions.
- This inventory is not a full backup of Discord messages, attachments or
  original Staff decisions. Full protected evidence backup, restore/readback,
  acceptance and a separately verified cleanup policy must precede any
  destructive operation. Existing 72-hour non-destructive archival stays.
- No new workflow, secret, public event listing, role or approval action.

Verification: unit regression tests, successful existing source-refresh
workflow, encrypted state commit on main, independent GET readback of the
actual consolidated dashboard. Until those complete, no production claim.
