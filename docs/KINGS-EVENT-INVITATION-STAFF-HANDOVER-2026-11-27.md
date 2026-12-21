# Kings Logistics — #15 Invitation Tracker & #18 Event Staff handover
**Prepared 27 November 2026 — not an operational sign-off**

## Scope and authority
This handover covers the **existing**, private Event Invitation Tracker forum and its read-only visibility in the consolidated Event Leadership dashboard. It also documents the authentic human action needed to complete #18 Event Operations. The Event Coordinators and Event Coordination Lead own ordinary forum work; Kings CEO provides final policy/release acceptance. This is not an invitation sender and not #17 Event Booking & Slot Management (explicitly excluded).

## Daily Event Coordinator checklist (quick guide)

1. Record each new convoy in the existing Convoy Center with its original event link, Kings / Partner / External type, UTC meeting and departure, and required parking/slot information.
2. Check the Convoy Overview for the current UTC month's Partner/External counts and today's combined count. For a new Ready for Approval entry, the private Convoy Center notice shows its own UTC day/month and provisional capacity; unresolved sources withhold the affected headroom. Check Calendar/Leadership alerts for the proposed departure day. **3/day, 30 Partner/month, 30 External/month, no separate Kings monthly cap**; warn at less than 120 minutes between departures. Unverified data are not free capacity.
3. Check Event Leadership: start with Next Staff Step, then Review Order and Manual Staff Progress. Open **Original Records to Fix** for direct links to Convoy Center threads with missing type or date. Correct missing/duplicate/unclear source records in the original Discord entry, using genuine organiser or Staff evidence. The list is bounded and source-refresh based; separately review Legacy/history cases and any additional items. Only authorised humans approve or decline participation.
4. For a real private review, copy a current KR command, start the review and record it only after checking originals. If evidence is missing, use block. Recheck the stored dashboard after polling; do not use a command as approval or fabricate a test decision.
5. For own Kings Events, keep the existing Invitation Tracker thread and one-VTC-per-reply responses current. After the convoy, record Completed or Cancelled accurately; the existing checker handles eligible reminders, announcements and archive processing.

**No new booking or automatic invitation system.** The private Event Leadership embed is an operational summary, not a second Convoy Center. Detailed historical source provenance stays in the existing protected reports and review agenda. If a scheduled automation did not run or a source is missing, leave the case open and inform Event Coordination Lead.

## Before review
- Confirm the intended Kings Discord guild and real **Invitation Tracker forum**, including the exact active Forum tag names or a separately owner-approved mapping in the existing private `DISCORD_INVITATION_TAG_IDS` secret. Never guess IDs or expose tokens in public GitHub Issues/logs.
- Check that the existing `Invites Ongoing`, `Invites Done` and `Convoy Completed` modes are unambiguous. `Event Team Guide` is informational, not an invitation status.
- One convoy thread should contain its original event reference; each human reply must use the documented one-VTC-per-reply VTC link, inviter and optional response label. The system records **source claims**, not independently confirmed sent messages, RSVPs, event attendance or Staff approval.
- The operator must have the correct private channel and Event Coordinator authorization. Do not bypass Discord permissions or fabricate a real Staff decision to satisfy a checklist.

## Safe verification procedure
1. Use the existing **Kings Event Leadership Reports** workflow in GitHub Actions, on `main`, with `report=invitation-check`. This is a **GET-only** inspection. Inspect the specific *Invitation Tracker source verification* step. The current workflow permits `continue-on-error` only on push; a manually requested `invitation-check` must fail when that source verification fails.
2. Use the same workflow with `report=integration-check` to compare the real Convoy Center/History/Calendar/Invitation source and proposed Staff triage. It does not post an invitation, create a slot, approve events, or sign off real historical decisions.
3. In the original Discord forum, manually reconcile any **missing event links, duplicate VTC replies, repeated convoy event references, malformed replies, unrecorded responses, and conflicting/unknown lifecycle tags**. A recorded response `Accepted` is not independent acceptance/attendance evidence.
4. Use the normal authorized Event Leadership report source refresh and the existing consolidated dashboard publication route. Check the **Invitation Tracker — Source Review** field in the private dashboard, and inspect a relevant genuine source change. The independent `event-review-dashboard-readonly-proof.js` compares **both** the Invitation Tracker and Manual Staff Progress fields against their corresponding current encrypted source state and the actual stored owner-bot Discord message.
5. For #18, when a **new real authorized Staff action** is performed, follow the existing private `!kings-review` code/command workflow or owner-authorized manual review workflow. Record only permitted evidence category, never personal source text in public Action inputs. Confirm that the encrypted journal was persisted, that dashboard refresh was dispatched, and that the actual stored bot-authored Event dashboard fields match. An offline test or unchanged field is **not** proof of a new human action.
6. Record the run IDs, date/time, source freshness, responsible human reviewer, documented exception handling, retry/recovery, and final private leadership verification in the private team evidence register. Do not upload raw invitation names, VTC identities, Discord private messages, Staff personal data or tokens to public GitHub.
7. An authorized Event Coordination Lead performs operational handover; the CEO separately signs off **only** those individually evidenced functions. A working read-only inventory does **not** equal final #15/#18 signoff.

## Private #18 Staff command quick guide (operator aid, not approval)

The private Event Leadership dashboard's **Private Review Codes** field shows up to five current, opaque `KR...` selectors. Only authorised Event Team operators should copy the proposed command into the existing private `#event-operations` channel. Commands are polled by the existing GitHub workflow; this is **not** a live slash-command bot and there is no public acknowledgement or automatic Event decision.

| Current private status | Human action | Expected safe next command |
| --- | --- | --- |
| OPEN | Begin original-source investigation | `!kings-review KR... start` |
| IN_REVIEW | Original source still missing | `!kings-review KR... block` |
| IN_REVIEW | Original record truly checked | `!kings-review KR... record_check STAFF_RECORD ORIGINAL_RECORDS_CHECKED` (replace `STAFF_RECORD` with `ORIGINAL_DISCORD` or `ORIGINAL_EVENT_PAGE` only when appropriate) |
| NEEDS_EVIDENCE | Actual source becomes available | `!kings-review KR... start` |
| STAFF_CHECK_RECORDED | Deliberate correction or new review needed | `!kings-review KR... reopen`, then review and `start` |
| RECHECK_REQUIRED | Prior status was a recorded Staff check | **`reopen` before `start`**; an immediate `start` is deliberately blocked |
| RECHECK_REQUIRED | No prior recorded Staff check | `start` again, with fresh original-source investigation |

Never record a check for unavailable original data, never paste source URLs or identifying names into a GitHub Actions input and never infer approval/attendance from a check. The review code changes with original-source observations or a new UTC day. A genuine end-to-end signoff still requires the specific authorised human command, current Discord role validation, encrypted journal commit, dispatcher run, **actual stored Discord dashboard GET** and documented recovery/retry evidence. Retain private run IDs and reviewer signoff separately.

## Failure handling
- **Source unavailable / access denied / rate limited:** keep the item open; never interpret missing scans as zero invitations.
- **Unverified Forum tags or duplicated thread/archive page:** manually inspect original records and retry read-only scan after the source is stable. Do not infer a lifecycle from labels or override an authentic tag decision automatically.
- **Missing/duplicate VTC reply or event reference:** human Event Coordinator resolves the original thread. No automated deletion, new invitation or reply.
- **Dashboard stored message not matching encrypted source:** block the dashboard acceptance gate, examine publish/persist/GET verification in order, recover through the existing authorized workflow; never fabricate a green result.
- **Staff action unverified:** keep original Staff decision proof open even if the journal or offline tests succeed.
- **CEO policy confirmed (27 Nov 2026):** up to 3 combined Kings/Partner/External source claims per UTC day, separately 30 Partner and 30 External per UTC month; less than 120 minutes between verified departures is a **Staff review warning only**. These thresholds never create, reject, cancel or release a booking. Original decisions and final acceptance remain unverified.

## Proof status
- **Code-level guards:** duplicate thread identity rejection; non-decreasing archive cursor rejection; lifecycle counts withheld when tag mapping unverified; shared, privacy-safe Invitation dashboard projection; actual stored message read-back of both Invitation and Staff progress fields.
- **Synthetic offline tests:** exercise these failures, missing fields and changed encrypted snapshots.
- **Live operations not performed by this handover:** no new message sent, no Staff decision, no live original reply reconciliation, no observed post-change private dashboard publication, no authorized human signoff.
- **Release:** DRAFT / **NO PRODUCTION ACCEPTANCE**. #17 Event Booking & Slot Management remains excluded.


## 21 December 2026 — Read-only access recovery

The existing `invitation-check` job classifies the exact denied GET endpoint and the allowlisted HTTP status (401, 403, 404). If the configured forum GET is denied with 403/404, its bounded diagnostic queries guild channel metadata for the exact existing configured forum, then only the bot's own identity, role metadata, and own membership if the target is present. It logs fixed categories only; no private names, IDs, response bodies, rosters, or messages. It never selects a replacement forum by name or recovers by increasing permissions.

- `TARGET_NOT_IN_CHANNEL_LIST` / `TARGET_IDENTITY_MISMATCH`: an authorized owner must privately confirm the original or replacement forum and its guild/type. Absence from the observed list does not prove deletion. Do not select a similar channel automatically.
- `MISSING_VIEW_CHANNEL`, `MISSING_READ_MESSAGE_HISTORY`, `MISSING_VIEW_AND_HISTORY`: verify only the Kings Systems bot's effective permission overwrites on the exact authorized forum. If the owner approves recovery, grant the missing read rights at that target only; no Administrator, global access, Send Messages, Manage Threads, or human role expansion is required for this source scanner.
- `METADATA_READ_BITS_PRESENT_ACCESS_DENIED`, `METADATA_UNVERIFIED`, `BOT_ADMINISTRATOR_BYPASS_REVIEW_REQUIRED`: do not infer access or resort to broader rights. Review the exact configured forum, bot identity and effective permission structure privately.
- Any diagnostic remains a failed source verification until a complete original-source GET scan authenticates the forum, all visible pages and lifecycle schema. Rerun the same `invitation-check` and only then the existing `integration-check` and normal protected dashboard read-back.

Event original backup checks both required forum metadata endpoints *before* downloading any original histories or attachments. A denied forum stops the existing two-forum capture and logs a fixed scope such as `INVITATION_FORUM` or `CENTER_FORUM`; no false complete artifact or cleanup permission is produced. Any older historical archive remains untouched.

The dashboard explicitly reports per-thread unique VTC claims and the duplicate event-link count, rather than pretending duplicate event threads were merged. Staff resolve duplicates in the original forum; the scanner does not send or delete invitation records.
