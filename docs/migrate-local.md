# Move a local church to PostgreSQL once

Use this procedure from a source checkout with direct access to a **new, empty PostgreSQL schema**. For the bundled containers use the [Compose transfer guide](compose-migration.md). Run the transfer before starting any hosted Gather instance. Starting the app initializes its schema and prevents import.

## Freeze attendance and prepare the source

1. Finish synchronization at every station. Resolve rejected scans and verify zero pending scans. Offline queues and browser sessions stay on their original devices.
2. Record membership totals, recent attendance and an existing card for comparison. Stop the local server and keep it stopped. Take an [encrypted backup](local-backup.md) and restore it to a new private directory on the transfer host.
3. Upgrade the local church to this release and complete its startup migrations before taking the final backup. Use the same Gather release for the transfer. Run `npm ci` from the project root with Node.js 24. Keep the restored files outside the repository. The transfer opens `gather.sqlite` read-only and refuses SQLite journal, WAL or shared-memory sidecars. If any exist, repeat the backup and restore procedure. Never remove sidecars manually.

## Configure a dedicated destination

Have the database administrator provision a dedicated schema owned by the application's role. Confirm the application's connection selects that empty schema using `SELECT current_schema()`. Restrict access during the transfer. For remote PostgreSQL connections use a private route with certificate verification.

Supply these variables through a secret manager or an owner-only, untracked `.env` file. Existing environment variables take precedence.

| Variable          | Value                                                                                   |
| ----------------- | --------------------------------------------------------------------------------------- |
| `GATHER_DATA_DIR` | Absolute restored directory containing `gather.sqlite`. The default is `.data/live`.    |
| `DATABASE_URL`    | PostgreSQL URL with an explicit host and database, using the dedicated role and schema. |
| `QR_SECRET`       | The exact original `gather.sqlite.key` value, also required by the hosted app.          |

Never put credentials in command arguments or print the key. Run the following once.

```sh
npm run migrate:local
```

Table creation and row copies share a single PostgreSQL transaction. The transfer preserves accounts, workspace identity, cards, memberships, attendance, sync receipts, corrections, care tasks and audit history. It sets production mode and a new workspace revision.

## Verify before reopening

Start the hosted app with the same database and issuer, a fresh Redis instance and the final HTTPS origin. Omit `SETUP_CODE` and `USERS_JSON`. Sign in with the existing administrator account. Check the recorded totals, audit history and an existing card. Sign each station into the new origin. Keep the local copy offline.

If the command fails or loses its connection, inspect the destination before retrying. Retry only against a confirmed empty schema. Never clear a populated target. If verification fails before any hosted writes, stop the hosted service before returning to local operation. Reconcile any hosted writes before switching back.
