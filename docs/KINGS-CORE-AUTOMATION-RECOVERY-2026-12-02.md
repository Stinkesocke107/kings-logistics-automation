# Core & Automation recovery hardening — 2 December 2026

- Monitoring recovery uses the normal due-only scheduler mode, never automatically forces all workflows. Existing manual force_all remains unchanged. No Event or Convoy-specific rule modified.
- Any active job blocks duplicate dispatch, including stale, malformed, future or multiple active records. An existing job is verified by exact run ID; new workflow_dispatch observations are distinguished from exact proof. Failure cooldown, strict response validation, bounded HTTP requests and explicit warning status added.
- Daily Driver Register fallback runs after 26h without successful scheduled/manual execution, at least one hour after the last completion, with existing active-run protections; no HR decisions/roles or private case publication.
- Staff Live Overview checks out current main after its existing concurrency lock, reducing known stale-checkout same-file Git conflict. Shared Git conflict guard remains fail-closed.
- A green offline test does not prove a real recovery, alert/clear cycle, global scheduler atomicity or external API health. Those remain separate evidence gates. Do not induce production outages, restore state or change personnel to test.

- System Alerts now refuses malformed, contradictory, stale or future health observations and malformed existing journals. Replaying a single health observation does not double-confirm a warning; Discord API error payloads are redacted. A true production outage/clear cycle is still not simulated.

- Follow-up: monitoring run 46844396161 was superseded/cancelled before completing. Keep existing concurrency group but disable cancellation of running passes and checkout current main after the lock. Pending wake-ups may still coalesce; this is intentional. Post-merge evidence must show a real completed monitoring pass.
