# Gather

Gather manages church membership, QR attendance, engagement reports and follow-up. It uses TanStack Start, React, shadcn/ui, Tailwind CSS and Fastify. One installation serves one church. Service dates and attendance use West Africa Time.

## Start on this Mac

Double-click **Start Gather.command** in Finder. Keep its Terminal window open. The first launch opens a private setup link in the browser. Enter the church name, your name, a username and a password of at least 12 characters. This creates the first system administrator and an empty directory. Setup closes immediately. Subsequent launches open sign-in.

For a manual installation use Node.js 24.15 or newer in the 24.x series and npm. Run from the repository root.

```sh
npm ci
npm run build
npm start
```

Use the private link printed by the server on first launch. If you lose it before setup, restart the server to generate another. After setup open [Gather on this computer](http://127.0.0.1:3100). Press Control-C in Terminal to stop. Restarting preserves records and requires a new sign-in.

Local records live in `.data/live/gather.sqlite` with a matching `gather.sqlite.key`. Protect the computer with disk encryption. Keep the two files together and use [encrypted backup and recovery](docs/local-backup.md) before imports and upgrades. The server listens on loopback. Other phones and computers need a [shared HTTPS deployment](docs/deployment.md) with PostgreSQL and Redis. To move an existing church, follow the [Compose transfer guide](docs/compose-migration.md) or [direct PostgreSQL transfer](docs/migrate-local.md) before starting the hosted app.

## Set up your church

Use the [church administration guide](docs/church-administration.md) to configure unit types, assign multiple committees, departments or fellowships, and track leadership terms and membership history. Each member can have one residential zone, primary branch and household. Open **Members** for profile photos, milestones, transfers and exits. **Calendar** lists birthdays and anniversaries. A system administrator can personalize the logo, accent colour and downloadable membership cards in **Administration**.

In the account menu, open **Security & recovery**. Enroll an authenticator and store your single-use recovery codes separately. Follow the [recovery guide](docs/account-recovery.md) for a forgotten password or lost phone. These controls are available in local and hosted installations.

## Prepare the first service

See [running attendance](docs/attendance-operations.md) for the entrance team and [recurring services](docs/recurring-services.md) for scheduling.

1. Open **Administration**. Create a second trusted system administrator for recovery, then give each operator an individual account. Deliver temporary passwords privately. A new operator must choose a replacement before opening records.
2. Use **Add member** or **Members → Import CSV**. Review [the template and duplicate rules](docs/data-migration.md). Open a member profile and print or save its **Membership card**. Replace a lost card there. Use **Members → Print cards** to prepare up to 300 cards on A4 sheets.
3. In **Services**, create a single event or a weekly, fortnightly or monthly series. On each authorized station, sign in online, select today's service in **Attendance** and check the cloud icon for offline readiness.
4. Choose **Start kiosk** for a supervised entrance or stay on the desk screen. Scan with a phone camera or an external scanner that sends Enter. Use **Manual check-in** for someone without a card. A person can attend multiple services on one day. Each service counts them once.
5. Use **Live monitor** for confirmed totals and **Stations** to rename, pause or resume a browser. Check the pending count on each device before leaving. Keep the app open when reconnecting. Review duplicate or rejected entries. Officers can request corrections in attendance history. Administrators review **Activity log → Correction requests**.

The built app caches its public shell. The browser stores a limited roster, today's attendance and pending scans in encrypted IndexedDB. Use screen-locked, managed devices. An unlocked browser can access its own key. Sessions expire after eight hours. Offline devices learn of revoked access or replaced cards when they reconnect. Never clear browser data with pending records. Sign in again using the same church and officer account to resume synchronization. The app retries on reconnect, when revisiting the tab and every 30 seconds while visible.

## Manage membership and access

- Review [directory quality, group assignments and cards](docs/church-administration.md). Open a profile to set a flexible attendance period or record a card collection.
- Share the church site’s `/member` address with members. [Member self-service](docs/portal.md) supports linked accounts and optional phone activation. Public registration and phone activation start disabled.
- Use [security and recovery](docs/governance.md) to review active sessions, role restrictions and recovery checks. Confirm the latest backup and rehearse a restore before upgrading a live workspace.

## Prepare migration and communications

Use **Members → Import CSV** to map spreadsheet columns and review duplicates. Download the reconciliation file before closing. In **Services → Import attendance**, use it to match old IDs to existing services. Follow the [historical attendance guide](docs/history-import.md) to verify and reconcile the register.

Administrators can use **Messages** to review audiences and rehearse announcements, service reminders, welcome messages and greetings. Live scheduling requires a configured [production gateway](docs/messaging.md) and explicit approval.

## Explore the separate demo

After building, run `npm run demo` and open [the demo on port 3000](http://127.0.0.1:3000). It uses fictional records in `.data/church.db` and gives a new browser administrator access. Keep real data out of the demo. Sign out to try `admin`, `system`, `pastor`, `leader`, `attendance`, `care` or `member` with the demo password `demo-church`. The [read-only walkthrough](docs/role-walkthrough.html) also works without a server.

## Development

| Command                          | Purpose                                                                                                                                  |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                    | Start Vite on 127.0.0.1:5173 and Fastify on 3001 with a separate `.data/development` workspace. Development omits the service worker.    |
| `npm run build`                  | Build the public shell, versioned cache manifest and browser bundles, then test offline routing.                                         |
| `npm run typecheck`              | Check the TypeScript client, backend, scripts and tests.                                                                                 |
| `npm test`                       | Run Node tests with isolated SQLite and browser storage. PostgreSQL and Redis tests need [disposable services](server/README.md).        |
| `npm run pilot`                  | Rehearse member and attendance migration, QR check-in, role access, reporting and messaging with fictional records in memory.            |
| `npm run preflight`              | Check the private Compose configuration locally. Add `-- --setup` for a first installation.                                              |
| `npm run test:browser`           | Build and verify first-time setup, account access, responsive layouts and offline sync with Google Chrome or `CHROMIUM_EXECUTABLE_PATH`. |
| `docker build --target verify .` | Run the full suite with temporary PostgreSQL, Redis and Chromium.                                                                        |
| `npm run format`                 | Format source and documentation using Prettier.                                                                                          |
| `npm run preview:roles`          | Refresh the static walkthrough from synthetic records after building.                                                                    |

The Start entry points live in `src/routes/`. Feature screens are in `src/features/`, with shared controls in `src/components/`. See `src/lib/offline.ts` for device storage, `src/lib/use-station.ts` for the session and retry lifecycle, `public/sw.js` for offline navigation, `shared/` for data contracts and `server/` for access rules and persistence.

## Reports and follow-up

See the [analytics guide](docs/analytics.md) for metric definitions, report access and the weekly and monthly publication schedule.

- The dashboard compares the latest four recorded Sundays with the preceding four. A person attending two services on the same Sunday counts once in the Sunday chart. Service totals count each separate check-in. Empty dates and today's partial results are excluded from Sunday comparisons.
- Engagement uses six recorded Sundays. Consistent means four or more visits. Occasional means one to three. Members who joined during the window are shown separately. Use **Reports → Engagement** to inspect each score, compare twelve earlier Sundays with the latest six and review declines, improvements and extended absences. Leave, transfers and visitors are excluded from these absence signals.
- Follow the [pastoral care guide](docs/pastoral-care.md) to welcome visitors, register them as members, assign officers and review participation changes. The in-app bell shows reminders and supervisor requests. Gather escalates cases three days past due and flags unavailable officers immediately. Keep confidential counselling notes out of the system.
- **Reports** supports 7, 30, 90 and 365 day periods, service filters and CSV export. Select a supported statistic to review people and take actions. Compare periods or groups in **Compare**. The participation denominator uses current assignments and excludes flexible schedules by default. **Retention** compares new members and first-time visitors using 30-, 60- or 90-day windows. **Ask reports** uses a local question classifier and approved calculations. Try asking “What changed this month?” or “How many visitors returned within 60 days?”
- **Reports → Intelligence** shows pastors and administrators a Sunday forecast, a planning range, historical error, group comparisons and recommended actions. The [intelligence guide](docs/intelligence.md) explains the twelve-Sunday minimum and how to download a briefing.
- **Leadership** saves aggregate reports for each completed week and calendar month. Pastors and administrators can print or download them. Administrators can regenerate a report after late synchronization while preserving the original version.

## Rollout

Follow the [pilot checklist](docs/pilot.md), [deployment and recovery guide](docs/deployment.md) and [API access rules](server/README.md). Measure real service load before rollout. The API returns role-filtered snapshots on changes and serializes writes. Agree on consent, retention, child safeguarding, device controls and backup responsibilities before importing real records.

A live rollout needs a host, domain, validated source files and supervised service checks. Keep external messaging disabled until the sender and gateway are approved. Separate safeguarding records, isolated campuses and generative AI remain outside this release.
