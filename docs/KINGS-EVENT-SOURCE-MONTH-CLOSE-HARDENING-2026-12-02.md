# Event source and monthly close hardening — 2 December 2026

- Convoy Center archived and message pagination now requires complete bounded scans, monotonic cursors and the actual starter. Duplicate active/archive records and missing starters fail closed. No booking or deletion is authorized.
- Invitation Tracker validates message pagination boundaries. Only its last genuine observed aggregate for each UTC month is retained, in existing AES Event state. No synthetic historical month and no independent proof of invitation decisions.
- The encrypted Event state automatically retains the most recently completed UTC month's registration claims. Previously recorded months are recomputed from reconciled retained history and changed totals receive a revision number. The same totals do not create another revision. An unknown history is not a verified zero. Existing official report publication keys remain unchanged.
- Storage is limited to 120 recorded months; exhaustion fails visibly instead of silently removing evidence. No plaintext original messages, attachment bytes or personal identities are added.
- This is not a full original Discord backup, attachment restore or proof of attendance. Destructive monthly cleanup remains disabled. November official report still requires genuine complete daily source statistics.
- Existing workflows and human acceptance requirements remain unchanged. Validate offline CI, source-refresh and stored-dashboard integration before marking production verified.
