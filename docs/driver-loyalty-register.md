# Kings Driver Identity & Loyalty — private Management register

This private Discord register is the authoritative source of a **Kings Driver's original Kings joining date**, and is keyed only by the Discord ID for HR and Loyalty. It is intentionally the same existing Management channel, not a second public database. The monthly Driver Leadership membership-duration section and automated TruckersMP achievement notices remain disabled. Welcome and promotion messages in **Driver Updates are unchanged**.

## Setup

1. Use the already created private Kings Discord channel **`1572736232969084948`** (`<#1572736232969084948>`). This exact channel ID is pinned in both GitHub Actions workflows, `driver-achievements.yml` and `live-tracker.yml`, through `DRIVER_LOYALTY_REGISTER_CHANNEL_ID`. The configured ID is authoritative, so the channel can keep its existing Discord name; do **not** create a second register channel. Never make this channel public.
2. Deny **View Channel** to `@everyone`.
3. Allow **View Channel** and **Read Message History** only for **Management**, **Head Management**, and **CEO**, along with the Kings Systems bot. Users with Discord's Administrator permission may also be able to view private channels regardless of channel overrides.
4. Do not give other Staff, Drivers, Trial Drivers, Partner or community roles channel visibility. The automation checks explicit channel permission overwrites and refuses role updates if access has been explicitly granted to unrelated users or roles.
5. An authorised Management/CEO account posts **one ordinary message per Driver**, or one validated **bulk batch of up to 12 Drivers** as shown below. The existing two-line format is still fully supported:

```text
id: 123456789012345678
datum: 2.2.2020
```

Existing historical extended identity format (compatibility only; use the two-line Discord-only format for new HR records):

```text
discord_id: 123456789012345678
truckersmp_id: 1234567
haulmp_id: -
trucklinemp_id: -
kings_join_date: 02.02.2020
```

The IDs above are examples, not real driver accounts. `id` and `discord_id` are aliases, as are `datum` and `kings_join_date`; never include both versions of the same field in one message. Keep the Discord ID first. The mandatory date is the **original Kings membership date**, not the Discord join date or a platform registration date. The day and month may have one or two digits. The three platform ID fields are optional; use `-` or omit a field when no verified ID is available. TruckersMP IDs are positive numeric strings; HaulMP and TrucklineMP IDs are treated as opaque alphanumeric identifiers (including `-` and `_`) pending provider integrations. Do not assume a player's display name proves identity.

**Important distinction:** This private channel stores identity links and the original Kings joining dates. It is **not** a source of real-time game presence, positions, or live activity. The Live Tracker still gets actual TruckersMP server data from the existing TruckersMP APIs and (where available) its player-map feed. Official server totals alone cannot establish which Kings drivers are online. If that player feed is unavailable, the tracker must mark live data unavailable and preserve the last verified aggregates — never fabricate an online count. No new external account links are required for HR, and existing optional fields are retained only for compatibility with historical records and independent systems. No Trucky app registration or alternative third-party provider is required by this channel configuration.

## Discord-only registration and completeness (CEO, 23 December 2026)

The two-hour onboarding workflow verifies the complete Discord Kings Driver roster and protected original-date register. No TruckersMP or other platform matching is needed. The fixed private registration overview reports only Discord registration and membership categories. New original records require the existing verified grant, HR first-admission evidence and authenticated continuous history; returning members preserve original dates and use an independently confirmed Loyalty start. Manual corrections remain restricted to authorized Management. Prior optional platform fields remain readable for historical compatibility; do not require or add them for HR purposes. The old VTC-import workflow is offline regression verification only, never a live platform import. No historical records or mappings are removed.

## Easier onboarding-date review from Driver Updates

The **Kings Driver Leadership Reports** GitHub Actions workflow now supports a safe on-demand historical welcome-date report:

1. Open **Actions → Kings Driver Leadership Reports → Run workflow**.
2. Choose **welcome-review-preview** first. It scans the existing `driver-updates` channel but shows **only aggregate counts** in GitHub Actions logs; it sends **no** Discord messages.
3. Choose **welcome-review-publish** to publish/update paginated lists in the existing private `driver-leadership` channel. Each current Kings Driver/Trial Driver has a row with their Discord user ID, role, the oldest identifiable **official welcome-message timestamp**, and a direct Discord link to that message. Missing historical welcomes are marked as unknown; no names are matched or guessed.
4. For each Driver, verify that the welcome-message time actually reflects the **original Kings joining date**. Only then create a **separate Management-authored record** in <#1572736232969084948> using the two-line Discord-only record format above.

**Important:** The report is a manual review aid, **not a data migration**. A welcome announcement may have been delayed, may have used an earlier webhook, or may have been sent after a member rejoined. The posted date is **not automatically accepted** as the Kings joining date and does not automatically trigger a Loyalty role. The scan verifies the official Driver Updates webhook, ignores promotions/departures, and includes only current verified Driver/Trial roles. It does not use guessed TruckersMP mappings, nor does it modify the existing announcements. No personal roster, Discord IDs, message links or dates are written to public GitHub files or Actions logs. Publishing refuses a channel without explicit @everyone denial or with Driver/Trial visibility overrides.

The report is **manual-only** to avoid repeated Leadership spam. Existing Daily/Monthly Driver Leadership reports and welcome messages continue unchanged. If there is no identifiable welcome announcement, verify the original Kings date using internal records instead of inventing one.

## Updating entries

- Edit the existing Driver record if the original Kings date or a verified platform ID needs correction.
- Delete an obsolete message if it should no longer be used.
- Never have two valid records for the same Discord ID, or assign one platform account ID to different Discord members. Duplicates, unknown fields or malformed records stop role updates until resolved.
- Only messages authored by current Management/CEO members (or the guild owner) are accepted.
- Only members with the verified full **Kings Driver** Discord role can receive Loyalty awards.
- Once the private register is active, registered Kings Drivers are assigned the highest earned cosmetic Loyalty role based on the recorded date. Unregistered Drivers retain their **existing** role assignments unchanged during migration; they are not guessed from TruckersMP, usernames or the Discord server join date.
- Because the register channel ID is now explicitly configured in GitHub Actions, a missing, inaccessible, or unsafe channel **fails closed** instead of falling back to the Discord-server join date. Once the channel is active, Drivers without records keep their existing Loyalty roles unchanged until Management adds their original joining dates.
- The automation runs with the existing daily and recovery schedule and does **not** create, edit or delete messages in the register.

## Privacy

The register is read directly through the Kings Systems Discord bot. Individual ID/date mappings are **not copied into the publicly accessible GitHub repository**. The role sync continues consuming only the `records` map of original Kings joining dates. A new `identities` map and per-platform `platformIndex` exist **only in process memory** for later verified cross-system integration. The public Loyalty summary includes only aggregate counts. Do not log individual identity objects or add them to public tracker snapshots.

## Future system integrations

The shared parser lives in `driver-identity-register.js`, and `loadRegister()` in `driver-loyalty-register.js` provides the private verified identity lookup once Management has configured the channel. The existing Loyalty role logic remains unchanged. **TruckersMP Live Tracker:** The scheduled `live-tracker.yml` job now reads this private register with the same read-only, permission-checked parser (`tracker-driver-identity.js`). It matches live TruckersMP IDs **exactly**, never by nickname. The public Discord Tracker shows the **public TruckersMP ID** and a neutral `Kings Identity Linked` label only when the private record matches. It never exposes Discord IDs, Kings joining dates, other platform IDs, or the private record text. The public-safe GitHub live snapshot remains **aggregate-only**. Missing bot credentials, a missing channel, unsafe permissions or malformed/ambiguous records produce **no linked labels**; ordinary live player tracking continues normally. The lookup is enabled only when `TRACKER_IDENTITY_SYNC_ENABLED=true` and `DISCORD_BOT_TOKEN` is present in the existing live workflow.

**Future integrations:** HaulMP, TrucklineMP, Statistics, Driver Management and Convoy reporting are **not yet connected** to the identity lookup; those integrations need verified provider data, privacy controls, and separate regression tests before activation.

## Other messages

The automated **Kings Driver Loyalty Achievement** announcements in `driver-leadership` are no longer generated by the daily role-sync workflow. Historical Discord messages are left unchanged. The regular **Driver Updates** welcome, Trial-to-Driver congratulations and full departure announcements continue normally, including targeted Discord user mentions.

### Current register membership status (22 December 2026)

The existing fixed private Driver Registration & Verification overview now reuses the same complete Discord-roster / original-register comparison as the on-demand protected membership comparison. It displays aggregate counts only: registered active Drivers, registered Trial-only members, registered members on Discord without either role, and registered identities not in the current Discord roster. Original records remain unchanged; individual historical IDs and message links remain exclusively in the original protected register. A snapshot is not proof of an exit date, completed return, interrupted Loyalty duration, or HR admission. No new channel, message series, ticket integration, role change, or permanent membership-history checkpoint is introduced. If the register or roster is incomplete, no unverified membership counts are displayed.

**CEO policy confirmed 22 December 2026:** a verified return starts a new Loyalty duration; the original Kings membership date must be retained for identity/history and not overwritten. The current snapshot is not a return decision or a new Loyalty start date. Current role assignments are unchanged until the authenticated return date, original identity, protected HR completion evidence and role-change approval are verified. No retrospective resets from mere roster absence or a recent role grant.

### Confirmed return starts — separate technical record (23 December 2026)

The CEO approved the existing protected `driver-loyalty-records` channel for separately recording confirmed return Loyalty start dates. Original identity records retain their original format/date and are never edited or deleted by this integration. The existing two-hour onboarding workflow is the only writer of `KINGS_LOYALTY_RETURN_V1` records; pushes and default dispatches preview only. A record contains the Discord ID, UTC Loyalty start date, and technical Discord role-grant audit event ID. No HR ticket, approval author, recruitment details, private HR text, or member-level data are copied to GitHub or another channel.

A return needs a currently authorized, unedited approved V2 HR return completion in the verified HR Leadership source; an original Kings date before the new start; the current Kings Driver role; a settled latest role grant on the confirmed UTC date, with chronology consistent with the member's current server membership and HR confirmation; and no contradictory decision or role evidence. The authenticated Kings Systems Bot may append at most five fully verified new return records per authorized register run. Exact stored-message and register readback are mandatory; repeats are idempotent and do not edit prior records. A later confirmed return may append a newer proven grant. An unconfirmed, conflicting, stale, revoked or not yet persisted start preserves existing roles pending human/source review. A saved start remains usable beyond the 44-day audit window only when the same HR confirmation remains valid, current server membership is consistent, and the authenticated continuous membership checkpoint retains the exact latest matching grant with no later contrary audit or roster evidence. Merely having no recent contradictory role event is not enough. A grant without HR completion is never a reset.

The existing Loyalty workflow independently rechecks both protected sources; its scheduled/push runs remain role-read-only previews. A return-based tier mutation requires the existing separately reviewed bounded manual live batch, with separate removal confirmation and pre-write/readback gates. The private fixed review displays aggregate return/hold counts and actual proposed cosmetic role changes only. A source outage blocks a new Loyalty plan. Historic exits/re-entries that predate verified evidence, or interruptions missing from both audit history and roster observations, cannot be reconstructed automatically. No invented dates, automatic admission/exit/award decisions, new Discord channels or workflows.


### Durable encrypted Driver membership checkpoint

The protected existing register can hold one Kings Systems Bot technical message
(`KINGS_DRIVER_MEMBERSHIP_HISTORY_V1`) with an authenticated encrypted attachment.
It records the original verified dates, exact available Driver-role audit event
IDs and timestamps, and time-stamped roster observations (active, on the server
without the Driver role, absent). An observation is **not** an exact date of
joining, leaving, or approved readmission. No HR ticket text, recruiters,
signers, or inferred history is stored. Original dates are not overwritten;
a later legitimate date correction requires separate reviewed reconciliation.

Use **Kings Driver Register Onboarding Check → Run workflow → initialize_membership_history**
once, with every other option unchecked. The preview checks the current protected
channel, bot attachment permission and complete sources without writing. Only the
same two-hour scheduled workflow may update the existing message after initialization.
No automatic recreation after loss, duplicate checkpoint acceptance, role writes,
or original-record edits. The writer requires overlap with a complete 44-day
role-audit window and verifies retained evidence in that overlap; it stops on
missing/inconsistent evidence, changed role identity, lost encryption key, unsafe
permissions, or the 2 MiB encrypted attachment capacity. The key is derived from
the existing protected DRIVER_STATE_KEY with a dedicated purpose and destination;
all personnel data remains inside the protected encrypted attachment. Public
Actions logs contain only totals or a generic failure. Exact Discord readback
is required before reporting a successful write. Maintain the key securely;
loss of the checkpoint or key requires an explicit reviewed recovery, not
reinitialization. The checkpoint is a single private Discord copy, not an
independent backup. A short departure/rejoin between observations without
retained audit events may still go undetected.

### Continuous history is required by the existing Loyalty return planner

After the first successful initialization, the existing onboarding writer and
the existing Loyalty preview/live preflight independently read the unique
authenticated checkpoint and project the complete current audit overlap in
memory; the reader never writes the checkpoint. Missing/duplicate/corrupt or
stale history, changed identity or source conflict blocks the plan (and all
role writes). The scheduled checkpoint writer runs before the HR decision and
return reconciliation steps so unrelated HR outages do not interrupt collection.
A failed checkpoint suppresses return reconciliation while allowing independent
registration/HR overview refreshes; the overall workflow still fails visibly.

A role grant after an original date, observed inactive membership after prior
active membership, or a changed observed Discord server join may flag a case
for review. A historical observation does not establish an exact exit or
readmission date. Only the matching latest proven grant, current role and
guild membership, original register, approved HR return decision, and no
subsequent contrary absence/role evidence can qualify a confirmed start.
A new return record still requires current retained audit evidence, whereas a
saved start after audit retention also requires its exact grant in the
continuously verified history. Unverified cases keep existing Loyalty roles;
normal uninterrupted original dates keep their existing calculation.
All live cosmetic role writes retain separate manual/bounded approval and
per-write checks. No extra message or role automation is created.

An initialized checkpoint and successful production previews establish
technical readiness, not proof of a first actual newly approved return or
a future historical interruption. Those genuine cases remain to be accepted.


### Original register creation also checks membership history

The existing automatic first-registration step now reads the same authenticated
continuous membership checkpoint before planning and immediately before each
permitted append. In addition to the prior post-policy settled role grant and
HR guard, an automated new original date requires an exact sole Driver grant
after the checkpoint's initialization, no retained original date for that
identity, no earlier observed Driver membership or additional grant/removal,
no later inactive observation, and consistent current server membership.
A previously stored original date that is missing from the current register is
an exception for human reconciliation: never replace it with a new grant's
date. Missing/corrupt/ambiguous/stale history blocks automatic writes; independent
HR/register overview checks still run, and the existing overall failure gate
reports the blocked run. No automatic reconstruction or deletion of original
records. An explicit one-time checkpoint initialization never executes automatic
original registration. The current bounded batch, private permissions and
post-write exact register readback remain unchanged.

This is evidence from the verified baseline onward, not a reconstruction of
unknown pre-baseline membership. Neither the presence of a role nor absence of
a retained past event proves a historical first membership.
