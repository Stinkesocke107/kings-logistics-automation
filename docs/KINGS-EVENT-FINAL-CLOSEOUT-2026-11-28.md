# Kings Logistics — Event final handover and acceptance gates (28 November 2026)

**Status: RELEASE NOT APPROVED.** This is the concrete owner / Event Coordination Lead closeout sequence, not proof of previously unobserved actions. The Event workflows exist. Do not create a 47th workflow or reintroduce cancelled #17 Booking & Slot Management.

## Already verifiable without changing Event/Staff decisions

- #06 Convoy Announcement Verification: keep a current read-only Event-to-stored-message report. Explicitly distinguish **HISTORICAL-PROOF-ONLY** from **CURRENT-RUN-UNIQUE-ANNOUNCEMENT-OBSERVED**. A run with 0 eligible Convoy source entries proves neither a newly issued announcement nor a new event E2E. Compare current official Event source against exactly one bot-authored Discord message; retain archived historical proof separately.
- #07 Convoy Checker: compare genuine original Convoy Center status, TruckersMP source, UTC meeting/departure, Calendar/Capacity, exception records, announced delivery. A successful READ_ONLY source run does not approve a slot.
- #12 Capacity: manual **Kings Event Leadership Reports → capacity-check** on main, real source GET-only. Confirm max 3 Kings + Partner + External per UTC day, separate 30 Partner / 30 External per UTC month, no Kings-specific monthly or weekday/weekend cap. Departures less than 120 min apart are warnings for human review only. Check incomplete times, duplicates, cancellations and UTC midnight/month boundaries against originals. No bookable/free-slot assertion.
- #14 History and #16 Calendar: run **integration-check** on main and inspect protected month-level priorities. Reconcile all 24 historical UTC months and 12 future UTC months, including frozen Legacy entries, holds, cancellations, edited Events, unresolved rows and missing original decisions. A month without source claims is **not** a certified zero-event month.
- #15 Invitation Tracker: manually run **invitation-check** on main. It must visibly fail if the real Forum/tag source fails. Check original Event references, archived Forum threads, inviter claims, individual VTC replies, duplicates, missing replies and status tag provenance. A posted "accepted" reply is **not** proof of externally verified RSVP or attendance. Record exceptions only in a protected location.
- #18 technical source / Event dashboard: **integration-check** rechecks fresh original Event/Invitation sources, AES-protected state, private Staff triage and the **actual existing stored bot-authored Event dashboard** via independent Discord GET. This is only a read-only consistency proof, not proof of a new human decision.

## Human/owner-only gates that cannot be synthesized

1. **Event Coordination Lead** reviews originals for all 24 history months, 12 calendar months, Legacy holds and genuine invitation replies; records complete and incomplete cases, source URLs, reviewer identity, and decisions **only in private approved evidence**. The technical report may hold aggregate flags but must not publish private Staff or VTC details in public GitHub logs.
2. **Authorized Event Coordinator** performs one naturally occurring review in the approved private #18 Discord channel using a fresh private dashboard KR code and the appropriate documented `!kings-review KR... start|block|reopen|record_check` command. The configured six operator-role IDs, channel permission overrides and enabled mode must already have passed the protected preflight. Never send a false `ORIGINAL_RECORDS_CHECKED` command solely to green CI.
3. **Worker and journal:** verify original human sender/current role, secure cursor and replay protection, AES journal main commit, workflow dispatch and **same bot-owned Event dashboard message** update. If authorized, run **Kings Event Leadership Reports → command-proof** within six hours while the exact encrypted journal state has not been superseded. This job is GET-only and refuses absent, stale or unverifiable data; a failure stays OPEN.
4. **Manual Staff Review (#21)**: review actual role authority, original evidence type, valid state transition, audit chronology and dashboard reflection. Test replay/error recovery without changing genuine Staff decisions just for tests.
5. **Legacy Convoy Import (#29):** reconcile imported archived Event originals, duplicate Event IDs, edited times, cancelled Events and future holds; do not invent attendance, approval or empty capacity.
6. **#06/07 actual future live case:** when a genuine eligible Event naturally enters the two-hour announcement window, verify original Event, once-only public bot-authored announcement, source consistency, protected operator escalation and real readback. A previously accepted Event 35810 historical record remains valid historically but is not evidence that a new Event was checked today.
7. **Team handover:** Event Coordination Lead confirms command help, permissions, exceptions, recovery steps, original source handling and privacy boundary. CEO separately reviews each actual evidence bundle and explicitly signs off systems; only then update the master acceptance ledger. Do not infer CEO approval from this instruction to work on code.

## Privacy / operational boundaries

- Public GitHub: only fixed safety statuses, non-sensitive counts and run URLs. Original Event, VTC, Discord, HR/Staff identities, original messages, private KR codes, bot credentials and private decisions belong exclusively in protected evidence.
- No Event bookings, slot release, cancellations, outbound invites, role changes or public Discord message writes for the purpose of proving acceptance.
- `KINGS_EVENT_DISCORD_REVIEW_ENABLED` or other private Actions Secrets must not be created, changed or exposed without separately confirming the real permissions and owner approval.
- Missing source / stale data / unavailable private review / changed source must remain **UNVERIFIED**, never silently become 0 or approved.
- External map/Live Tracker Core readiness and Final Freeze remain separate blocks. Do not mislabel a successful Event-specific source read as a full Core/CEO release.

## Proof pointers

- [Master Issue #213](https://github.com/Stinkesocke107/kings-logistics-automation/issues/213)
- [Existing Event live integration evidence](KINGS-EVENT-LIVE-INTEGRATION-EVIDENCE-2026-11-27.md)
- [Event Coordinator handover](KINGS-EVENT-INVITATION-STAFF-HANDOVER-2026-11-27.md)
- [Authentic Staff command-proof instructions](KINGS-EVENT-OPERATIONS-AUTHENTIC-COMMAND-PROOF-2026-11-27.md)
- [Definitive UTC planning policy](KINGS-CONVOY-CAPACITY-POLICY-UTC-2026-11-27.md)

**Only an actual private original-source/Staff review plus explicit CEO decision closes the business gates. Keep 0/46 complete until each individually evidenced approval exists.**
