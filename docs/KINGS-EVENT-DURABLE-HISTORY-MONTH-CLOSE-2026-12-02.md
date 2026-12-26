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

## 26 December 2026 — month-close source gate

The existing monthly statistics state still stores the exact closed-month
membership and all-registration digests. A retained past event can remain in
historical reporting but can no longer certify a newly closed month or a
cleanup candidate. At the UTC month boundary, independently check every
known dated registration (including cancellations), its current observation,
and the fresh original Center inventory. A missing original, unresolved
dated unregistered submission or conflicting identity blocks closure of its
attributable month. Undated/unattributable records remain a separately
reported review count; the closed row describes observed dated records,
not complete historical coverage or actual attendance. Before the boundary
the same read-only readiness counters do not authorize an early close.
The encrypted monthly observations remain provisional/revisioned.

The existing cleanup preview now blocks the affected whole closed month
if this source review fails. After authenticated backup restore, an eligible
candidate requires matching original metadata AND freshly downloaded bytes
with the same size and SHA-256 as the restored attachments. The bounded
original CDN reader sends no credentials to the CDN. Re-read messages and
thread metadata after downloading; changed or unavailable evidence fails
closed. No new archive copy, channel, workflow, permission or deletion path
is introduced. The existing independent 90-day GitHub copy and authorized
encrypted Discord copy remain unchanged; a partial archive cannot certify
full original evidence or permit cleanup.
