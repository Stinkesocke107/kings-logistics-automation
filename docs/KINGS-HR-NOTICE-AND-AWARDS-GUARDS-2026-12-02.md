# Non-Event HR notification and awards guard
- Existing 7-day notice remains informational, no command, reply or reaction; HR acts only in the ticket.
- Channel discovery is now a unique exact normalized name, or an explicitly configured guild text channel with matching ID. No fuzzy fallback. This validates destination identity, not all private channel permissions.
- Public Actions logs redact driver identifiers and raw API failure payloads. A stable HMAC-derived Discord nonce with enforce_nonce reduces duplicate sends inside Discord's short deduplication window; it is NOT durable exactly-once proof after a long Git state failure.
- Monthly Awards CLI defaults to the preceding closed UTC month, with explicit YYYY-MM override preserved. It chooses no winners and sends nothing.
- Remaining probation limitation: current source is the TruckersMP VTC join timestamp, not verified platform-neutral Kings original join date. Do not silently substitute dates. A separate verified authority migration is required. Actual HR decisions, private channel access validation, and an authentic notification readback are still required.
