# API and operations

Fastify serves the built app and `/api` from the same origin. See [deployment](../docs/deployment.md), [local recovery](../docs/local-backup.md) and the [pilot checklist](../docs/pilot.md).

## Installation modes

- **Local** uses `.data/live` or `GATHER_DATA_DIR`. The initial setup link is generated in memory. Restart before setup to invalidate it. A configured database requires its original QR issuer key. Sessions live in memory and end on restart.
- **Production** requires PostgreSQL, Redis, a permanent random `QR_SECRET` and an HTTPS `APP_ORIGIN` without a path. See [.env.example](../.env.example). Preserve browser Origin headers through the proxy. Use separate random values for `QR_SECRET` and the initial `SETUP_CODE`, such as two independent outputs of `openssl rand -hex 32`. Remove the setup code after registration. Keep the issuer secret stable across restarts and servers.
- **Demo** is explicit, loopback only, and seeds fictional profiles. Its automatic admin login and shared password apply only to the demo.

Startup checks the issuer and installation mode and applies versioned database migrations under a transaction. PostgreSQL writes use an advisory lock across API instances. Back up before any upgrade. A legacy PostgreSQL installation with existing records must provide the original `USERS_JSON` accounts, including a system administrator, and optionally `CHURCH_NAME` for a one-time import. Remove those variables once verified. New installations create accounts in the app.

## Access and identity

`GET /api/workspace` returns the church name, ID, mode and setup status. `POST /api/setup` accepts the initial owner and setup code once. Sessions last eight hours. Cookies are HTTP-only and same-site strict, with Secure enabled in production. Server-side sessions check current account access and revision. Temporary passwords allow only restricted bootstrap, password change and sign-out until replaced. Resetting a password or changing access invalidates previous sessions.

| Role                 | Scope                                                                                           |
| -------------------- | ----------------------------------------------------------------------------------------------- |
| System administrator | All church functions, account administration and church settings                                |
| Church administrator | Profiles, imports, cards, services, corrections, messages, care, reports and audit              |
| Pastor               | Basic directory and attendance, reports and pastoral assignments                                |
| Department leader    | Basic profiles and attendance within a named department or fellowship                           |
| Attendance officer   | Limited roster and attendance, check-in, correction requests                                    |
| Follow-up officer    | Assigned cases and outcomes. Contact details require consent and are withheld for known minors. |
| Member               | Own linked profile, QR card and history                                                         |

Use separate accounts. Verify a member link or department before granting access. Keep two active system administrators. A disconnected station may hold its restricted roster until expiry. Recover lost devices through the church's device management process.

## Directory and account changes

Admin snapshots include `units`. Create groups with `POST /api/units`. Use the returned `version` for `PATCH /api/units/:id` or `POST /api/units/:id/archive`. Roster assignments use `POST /api/units/:id/members` with the member's current `profileVersion` when present. Leadership assignments confer no login privileges.

Member records keep the first assignment in `committee`, `department` or `fellowship`. The optional arrays `additionalCommittees`, `additionalDepartments` and `additionalFellowships` each hold up to 49 more. Use `unitNames` and `hasUnit` from `shared/organization.ts` for roster and scope checks. Branch, zone and household remain single assignments.

- `PATCH /api/organization/settings` accepts the current `orgSettings.version` as `version` and the booleans `branch`, `department` and `fellowship`. Only system administrators can change these settings.
- `POST /api/units/:id/appointments` accepts `version`, `memberId`, `position`, `startDate` and an optional inclusive `endDate`. Send `version` and `endId` to end an active appointment.
- `GET /api/units/:id/history` returns the membership and appointment timeline to administrators. Migration 10 records existing assignments without inventing start dates.

Photos use authenticated GET and PATCH requests to `/api/members/:id/photo`. Only system administrators can patch `/api/branding`. Profile milestones and departures use `/api/members/:id/milestones` and `/api/members/:id/departure`. Offboarding rotates the card credential and member session revision.

Use `GET /api/mfa` and `POST /api/mfa` to manage optional two-step verification and backup codes. If login returns HTTP 428, submit the credentials again with a second factor. `POST /api/recover` requires a saved code and issues no session. The original issuer key also protects authenticator enrollment. Test account recovery when restoring data. Follow the [recovery guide](../docs/account-recovery.md).

## Historical attendance and scheduled messages

Both workflows require a church or system administrator. `POST /api/attendance/import` accepts `preview` and `commit` with a workspace ID, user ID and up to 250 validated visits. Commits recheck profile versions, service details, corrections and duplicates under the writer lock. See [importing past visits](../docs/history-import.md).

`POST /api/messages/preview` returns the final text, eligible member IDs, channel counts and a signed ticket. Submit the unchanged draft and ticket with `confirmed: true` and an explicit `live` choice to `POST /api/messages`. Rehearsals create no targets. The server checks live eligibility again before dispatch.

Use `GET /api/messages` to review batches, `GET /api/messages/:id/issues` for failed and uncertain delivery references and `POST /api/messages/:id/cancel` to cancel waiting targets. See the [gateway contract](../docs/messaging.md) for configuration and recovery.

## Requests and synchronization

Use same-origin JSON for mutations. `GET /api/bootstrap` returns a role-filtered snapshot. Supply its ETag as `If-None-Match` to avoid a repeat transfer. For profile edits, carry forward the last `profileVersion` when present. A conflict returns HTTP 409. Reopen the profile before retrying.

`POST /api/sync` requires the original workspace ID, operator ID and queued records. The server deduplicates by operation and service, verifies QR credentials and respects previous corrections. Do not regenerate IDs for retries. Keep browsers intact until all pending records have been acknowledged.

## Attendance operations

- Send the browser's UUID in `X-Gather-Station` with bootstrap requests. Authorized check-in roles receive `desk` with a name, version and pause state. Include its ID as `stationId` on each new scan. The server uses the station's registered name when accepting records.
- `POST /api/stations/heartbeat` accepts `id`, `workspaceId`, `userId`, optional `eventId` and the operator's total `pending` count. It updates status independently of roster changes. Only administrators can list stations with `GET /api/stations` or send `version` and a new `name` or `paused` value to `PATCH /api/stations/:id`.
- A paused station causes HTTP 423 and rolls back the entire sync batch. Retain the records and retry them unchanged after resume. Legacy records without a station ID remain compatible. Station controls complement account authorization.
- Administrators can use `POST /api/schedules` for [recurring services](../docs/recurring-services.md). Both `POST /api/events/:id/reschedule` and `POST /api/events/:id/cancel` require a current preview and a reason. Each occurrence has an independent event ID.
- `POST /api/cards/batch` accepts 1–20 unique `cards` per administrator request, using the same entries and stale-card checks as confirmation. Mix initial prints and reprints in the requested order. Older clients can still send `ids` and optionally `unprintedOnly`. The response includes current QR credentials and permitted photos. Keep the response out of browser storage, telemetry and logs. The [printing guide](../docs/attendance-operations.md) explains how the UI handles larger jobs.
- `POST /api/cards/confirm` records an administrator's confirmation for 1–300 cards in a single transaction. Each entry in `cards` requires `id`, the current `qrHash` and the last known `printedAt` timestamp or `null`. A stale credential or timestamp rejects the whole selection with HTTP 409. Use `previous: true` only to record earlier printing for cards with no confirmation. The returned `printedAt` is the server's confirmation time.
- Migration 12 preserves print history in `card_prints`. Administrator snapshots include the latest confirmation for each current credential in `cardPrints` and the recorded member registration or visitor conversion time in `memberAddedAt`. Both maps use member IDs and UTC timestamps. Legacy profiles without a recorded time have no entry. Replacing a card leaves the new credential unprinted.

## Analytics and publication

The server checks for completed weeks and months on readiness and hourly. An authorized archive read also triggers a check. Publication runs in the database write transaction with a unique period and version key. Initial publication covers the latest week and month. Each check can fill up to three missing periods of each kind after downtime. A failed scheduled transaction logs an error and retries on the next check.

- `GET /api/reports/intelligence` serves only system administrators, church administrators and pastors. The server calculates a fresh church-wide report from confirmed attendance and the current queue. It returns calendar aggregates, a backtested forecast, group comparisons and recommended actions. It audits each read with the report cutoff. The report is excluded from HTTP and offline station caches.
- The [question assistant](../docs/intelligence.md) runs in the browser on the role-filtered snapshot and authorized aggregates. Questions never become SQL or API parameters. The classifier selects a report and bounded time window. No external AI credentials are required.
- `GET /api/reports/leadership` returns the latest version of each aggregate report to system administrators, church administrators and pastors. It never returns individual attendance, profiles or case notes.
- `GET /api/reports/leadership/range?start=2026-01-01&end=2026-01-31` calculates a report for the same roles using inclusive Lagos dates through today. It compares the preceding equal number of days, audits the request and leaves the archive unchanged. When today is included, attendance and registration totals are provisional. Sunday participation and return windows use completed days only.
- `POST /api/reports/leadership/regenerate` accepts `id` and the last seen `version` from an administrator. A stale version returns HTTP 409. Reload before retrying. Prior versions stay in `leadership_reports`. Report access, publication and regeneration create audit entries.
- The [analytics guide](../docs/analytics.md) describes time windows and exclusions. For converted visitors the scoped snapshot can include the original registration date from a registration milestone. Offline rosters omit that history.

## Follow-up workflows

- Administrators and pastors can send `POST /api/tasks` with `memberId`, `officer`, `reason`, `due`, optional `kind` and `remindOn`. Only one active task is permitted per person. The server checks the current profile, contact permission and officer account.
- Send `PATCH /api/tasks/:id` with the observed `version` (zero for legacy rows) and changed fields. Officers can update their own open cases, reminder, result and outcome. Supervisors control the assignment, deadline and reopening. A conflict returns HTTP 409. Read the latest snapshot before retrying. Only legacy basic edits support a missing version.
- Send `action` equal to `escalate` or `acknowledge` as a separate patch with `version` and a short `outcome`. Only supervisors can acknowledge. Notes remain in the scoped task history. The activity log records identifiers and transitions.
- The server checks due cases under the common database write lock on startup and once per Lagos date. A minute timer retries failed checks. Task writes and changes to an officer’s role or access trigger checks in the same transaction. Bootstrap revisions and date changes refresh notifications. Offline station snapshots exclude cases and contact eligibility.

See the [pastoral care guide](../docs/pastoral-care.md) for the escalation rules and visitor workflow.

## Review attendance corrections

An attendance officer's submission creates a pending request. Only administrators can see these requests in `GET /api/bootstrap`. The queue survives a restart and remains available after related audit entries leave the 200 most recent results.

Verify the member, service and evidence. Apply the correction with `POST /api/corrections`, sending `requestId`, the original `action`, `memberId`, `eventId`, the exact `attendanceId` for a removal and a review `reason`. A conflicting or previously reviewed request returns HTTP 409. Refresh the queue and check the latest attendance before continuing.

If the original entry has changed or the request is invalid, use `POST /api/corrections/:id/dismiss` with a `reason`. Dismissal leaves attendance unchanged. Both decisions preserve the original request and create an audit entry.

## Operations and recovery

PostgreSQL stores profiles, service definitions, attendance, synchronization receipts, correction requests and decisions, removal times, follow-ups, the issuer fingerprint and audit history. Redis stores expiring sessions and login counters. The browser alone holds scans pending synchronization.

1. Monitor API errors, PostgreSQL availability and latency, Redis connections, backup completion and unresolved station queues. `GET /api/health` is a process check. Use `GET /api/ready` for database and session-store readiness.
2. Configure encrypted backups and point-in-time recovery for PostgreSQL. Store issuer secrets separately from database backups. Agree on recovery objectives, retention periods, access owners and restore rehearsal frequency with church leadership.
3. Rehearse recovery into an isolated database with a separate Redis instance and a restricted HTTPS origin. Restore the matching secrets. Compare profile, service and attendance totals, sample audit entries and a known membership card against the source. Check account scopes before reopening access.
4. During a recovery, stop live writes and preserve pending device data. Reconcile paper records and any scans acknowledged after the restore point. Keep each station signed in under its original account for synchronization. Resolve conflicts through audited corrections.

## Integration checks

Run `npm test` for the local suite. To exercise real services, set `TEST_DATABASE_URL` and `TEST_REDIS_URL` to dedicated disposable services and run `node --import tsx --test tests/server-infrastructure.test.ts`. The test creates a random PostgreSQL schema, verifies its search path, starts two API instances and removes the schema on completion. The database account needs permission to create a schema. Do not point either URL at live infrastructure.

## Directory and operational updates

- Schema steps 13 and 14 add `card_handoffs` and `portal_requests`. Back up before upgrading and start the matching application version before exporting a local workspace.
- Administrators can submit `POST /api/units/:id/assignments` for a reviewed directory selection or `POST /api/members/:id/expectation` with the observed profile version. Changes are audited.
- `POST /api/cards/distribution` checks the credential hash, print timestamp and previous handover timestamp. `GET /api/cards/:id/distribution` returns recent events. Lost and revoked cards rotate the credential in the same transaction.
- `POST /api/events/:id/register` changes the service register. Use the corresponding GET to inspect counts and pending work. Follow the [attendance guide](../docs/attendance-operations.md) before closing.
- `POST /api/tasks/batch` assigns 1–100 people under the same transaction. A conflicting assignment cancels the entire batch.
- `POST /api/reports/exports` records a client export request, format and count. This records intent, not successful printing. Browser print commands outside the application are not monitored.
- Administrators publish and withdraw time-limited member notices through `POST /api/notices` and `POST /api/notices/:id/withdraw`. Notices appear only in authorized snapshots.
- See [member access](../docs/portal.md), [governance](../docs/governance.md) and [communications](../docs/messaging.md) for configuration and approval requirements.
