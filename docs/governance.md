# Access and recovery reviews

Open **Administration → Security & recovery** as a system administrator in a connected local or production workspace. The panel is unavailable in the demo. Use **Refresh security** to fetch a fresh snapshot. Security views, policy changes, recovery results and session revocations are audited.

## Access and storage

The summary counts enabled accounts with two-step verification and highlights system administrators who still need to enrol. Use the [account recovery guide](account-recovery.md) before making changes.

Restrictions are optional. Existing installations start with the normal role permissions. Checking a restriction only narrows access. An administrator must save the settings before they apply. A stale version requires reloading and reviewing the changes.

- Reserve merges, transfers and exits, message scheduling, rehearsals and member notices, attendance imports or portal request review for system administrators. Reserving review restricts the inbox and decisions. Regular administrators retain their normal member register access.
- Require a different system administrator to approve live messages. See [messaging](messaging.md) before enabling this option.
- Give pastors read-only access to follow-up tasks. The restriction covers individual assignments, bulk assignments and task updates.
- Turn off direct member profile and photo edits. Members can still submit [requests for review](portal.md).
- Restrict unit leaders' rosters and attendance to people with a recorded adult date of birth. Separately require a recorded adult birth date for follow-up officers' access and new assignments. Managers retain existing cases for supervised review. Check affected cases before enabling these options.

Policies apply to subsequent server requests. Refresh connected workstations and protect devices with earlier offline snapshots. Before a rollout, test each enabled restriction with a scoped account and fictional records.

The database size covers the connected database. It excludes off-site archives, device caches and Redis. The default review thresholds flag pending member or registration requests older than 30 days and audit entries older than 365 days. Adjust either threshold to 1–3,650 days. These are review reminders. They never erase records or schedule deletion. The Activity log shows recent entries. Arrange any full historical review separately with the authorized data administrator.

## Sessions

Use **Sessions** to find a sign-in by name, username or approximate browser. Times use West Africa Time. Pick **End session** and confirm to revoke that browser's online access. Use your own account menu to sign out of the current session. A revoked user can sign back in with valid credentials. Disable their account separately if needed.

An offline device may still have local data. Secure it and reconcile unsynchronized attendance before clearing browser storage. The list omits expired sessions, disabled accounts and obsolete account revisions. Device labels come from browser headers and are only hints.

## Recovery

Follow the [local archive procedure](local-backup.md) or [production recovery procedure](deployment.md) outside Gather. Test restoration in isolation with separate Redis storage, outgoing messaging and activation disabled, and the correct QR issuing key. Compare counts, audit history, a previously issued card and scoped account access.

Record each actual check under **Recovery**, including failed checks. Supply the check date and an opaque run or ticket ID. Never enter storage links, credentials, backup contents or member information. The panel displays the last manually recorded result of each kind. The application does not poll R2, run a backup or restore data from this panel. Investigate failed or missing results using your backup provider's logs.
