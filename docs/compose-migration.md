# Move a local church to a new Compose host

Use this path once, before the hosted application starts. The target must be an empty PostgreSQL schema. A regular first launch initializes tables and prevents the transfer. Existing churches on separate servers cannot be combined this way.

## Freeze and prepare

1. Rehearse the move in isolation first. For the actual move, reconcile all station queues, end new entries and stop the local server. Keep the original workspace intact.
2. Back up before upgrading. Run the matching local release to complete startup migrations, then stop it. Make a final [encrypted backup](local-backup.md). Transfer the archive privately. Restore it on the protected deployment host using the same release, into a new directory outside the project. Keep it closed. Use a fresh restore without SQLite journal or WAL files.
3. Follow the DNS, host encryption and HTTPS requirements in [deployment](deployment.md). Keep outside access closed. Use a fresh deployment directory, no existing Compose volumes and no exported configuration overrides.
4. Set the path below to your restored directory. The account running the transfer must be able to read the two restored files.

```sh
export GATHER_SOURCE="$HOME/Gather Recovery"
node scripts/create-deployment.mjs https://members.example.org --from-local "$GATHER_SOURCE"
npm run preflight -- --issuer-file "$GATHER_SOURCE/gather.sqlite.key"
docker compose --env-file .env.compose -f compose.yaml -f compose.migrate.yaml config --quiet
docker compose --env-file .env.compose up --detach --wait postgres redis
docker compose --env-file .env.compose -f compose.yaml -f compose.migrate.yaml \
  run --build --rm --no-deps --user "$(id -u):$(id -g)" migrate
```

The generator uses the original QR issuer key and omits first-time setup. Protect the resulting environment file. The one-time job mounts the restored directory read-only. If it fails, leave the application stopped. Review the [transfer checks](migrate-local.md) before retrying. Never clear a populated database to bypass a refusal.

## Verify before reopening

After a successful transfer, run the regular Compose project without the migration overlay.

```sh
unset GATHER_SOURCE
docker compose --env-file .env.compose up --build --detach --wait
curl -fsS http://127.0.0.1:3200/api/ready
```

Sign in with a transferred administrator account at the HTTPS origin. Verify member, event and attendance totals, assigned follow-ups, roles and activity history. Test a previously issued QR card on a staging copy. Prepare the new origin on each device. Local browser queues do not travel with the database.

If verification fails before reopening, leave the hosted deployment closed and resume from the preserved local copy. After hosted writes begin, reconcile those transactions before any rollback. Keep the former workspace offline to avoid two divergent sets of records. Begin the [hosted backup schedule](deployment.md).
