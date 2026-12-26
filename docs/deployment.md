# Deploy Gather on one host

This Compose project runs the built web application, PostgreSQL 17 and Redis 7. The app listens on the host at `127.0.0.1:3200`. Expose it to staff through a host HTTPS reverse proxy or the [optional Caddy service](#optional-caddy-service). Both datastores use named volumes on a private Docker network. This setup assumes a single trusted host with encrypted storage. Arrange off-site backup, failover and monitoring separately.

If a church already has local records, use the [one-time transfer procedure](compose-migration.md) before starting the app.

## Rehearse without a server

From the repository root, use a temporary directory for a throwaway configuration. These commands perform local checks without starting containers, changing a live file, connecting to the host or sending any messages.

```sh
repo=$(pwd)
trial=$(mktemp -d)
(cd "$trial" && node "$repo/scripts/create-deployment.mjs" https://gather-pilot.invalid)
npm run preflight -- --file "$trial/.env.compose" --setup --rehearsal
docker compose --env-file "$trial/.env.compose" -f compose.yaml -f compose.https.yaml config --quiet
rm "$trial/.env.compose"
rmdir "$trial"
```

`--rehearsal` permits a synthetic `.invalid` hostname and disables live checks. The preflight command exits with status 1 on failure. Resolve each reported issue before starting the application. Configuration checks cannot verify DNS, a running database, backup integrity or unsynchronized attendance.

## First installation

Use a dedicated machine with Docker Engine, BuildKit, Compose v2 or newer, and Node.js 24. Run the commands from the repository root. Replace every `members.example.org` below with a permanent hostname you control that has never hosted a demonstration. Preflight rejects example domains. The local SQLite workspace and the Compose database are independent.

1. Configure DNS and restrict access during setup. If using an existing host proxy, configure a valid TLS certificate and forward the entire origin to the loopback listener, preserving the browser's `Origin` header. This example uses Caddy on the host. For the bundled proxy, skip this site block and follow the [overlay instructions](#optional-caddy-service).

   ```caddyfile
   members.example.org {
     reverse_proxy 127.0.0.1:3200
   }
   ```

2. Replace the example domain and generate independent random credentials. This command creates a new private `.env.compose` file and refuses to replace an existing one. Run these commands with no exported variables overriding the file.

   ```sh
   node scripts/create-deployment.mjs https://members.example.org
   npm run preflight -- --setup
   docker compose --env-file .env.compose config --quiet
   docker compose --env-file .env.compose up --build --detach --wait
   curl -fsS http://127.0.0.1:3200/api/ready
   ```

3. Once the HTTPS proxy is ready, run `npm run preflight -- --setup --live https://members.example.org`. Open the **HTTPS** address. Enter the `SETUP_CODE` from the private file, church name and first system account. Confirm that the directory is empty and the administrator can sign in again. Remove the `SETUP_CODE` line from the file. Preserve `QR_SECRET` to keep existing cards valid.

   ```sh
   npm run preflight
   docker compose --env-file .env.compose up --detach --wait app
   npm run preflight -- --live https://members.example.org
   ```

4. Create separate operator accounts, verify department and member scope, and rehearse [the pilot](pilot.md) with fictional records on a separate staging deployment. Confirm the production backup and restore procedure before importing real data.

Restrict the configuration file, Docker access and backup keys to authorized operators. Compose interpolates the credentials into container environments, so avoid printing expanded configuration or container inspection output. Use hexadecimal characters for generated passwords. Database credentials are initialized on first use of an empty PostgreSQL volume. Changing only the file will not rotate an existing database password.

## Optional Caddy service

On a dedicated host without an existing edge proxy, point the production hostname at the server. Use the standard HTTPS port in `APP_ORIGIN`. Keep TCP ports 80 and 443 available to Caddy for certificate issuance and renewal. The [Caddyfile](../Caddyfile) forwards requests to the application on the Compose web network. It leaves the Caddy admin API disabled.

After the application starts in step 2, run the following commands. The second command publishes the web ports. Only run it on the intended host, with DNS and setup access controls in place.

```sh
docker compose --env-file .env.compose -f compose.yaml -f compose.https.yaml config --quiet
docker compose --env-file .env.compose -f compose.yaml -f compose.https.yaml up --detach --wait
```

Wait for certificate issuance before step 3. Include `-f compose.yaml -f compose.https.yaml` after `--env-file .env.compose` for subsequent Compose operations on this deployment. After editing the Caddyfile, recreate the proxy with `up --detach --wait --force-recreate proxy` using those same flags. Protect the persistent Caddy data volume, which holds certificate keys.

## Check an existing deployment

Run `npm run preflight` before every upgrade. The default mode expects a configured church and no setup code. Use `--file PATH` for an alternate private configuration. For a transfer or recovery, run `npm run preflight -- --issuer-file "/path/to/gather.sqlite.key"` before starting the app. This compares the original private key with `QR_SECRET` without displaying either value. Keep the [one-time transfer steps](compose-migration.md) in order.

Keep the generated file format with one literal assignment per line, no shell expansions, no duplicate keys and no conflicting exported variables. Use `chmod 600` for private files. Preflight checks secret length, obvious placeholders and reuse. Preserve existing keys and use the original generator for a new deployment. Leave both `GATHER_MESSAGE_URL` and `GATHER_MESSAGE_TOKEN` empty to disable external communications. If enabled, use a dedicated HTTPS endpoint without embedded credentials, query or fragment and an independent token of at least 32 characters. Preflight never contacts the messaging provider.

Only `--live` initiates network requests. Supply the exact configured HTTPS origin without a trailing slash. Four anonymous GET requests check liveness, datastore readiness, production workspace status and refusal of anonymous bootstrap with HTTP 401. Each response must be JSON and specify `no-store`. The checker refuses redirects, uses an eight-second timeout per request and prints no response bodies. A successful check still requires an administrator to verify the intended church, sign in and check a known card.

## Check and release

- Run `docker build --target verify .` to run type checks, app tests, PostgreSQL and Redis integration, a restore rehearsal and browser checks inside a temporary build stage. The browser uses loopback servers and synthetic data. The default image omits those tools and runs as the unprivileged Node user.
- GitHub Actions also uses disposable services, tests the built browser app and starts a separate clean production Compose project. It publishes nothing.
- Monitor `/api/health` for liveness and `/api/ready` for PostgreSQL and Redis access. Check failed backup jobs, disk usage, service restarts and pending station queues. A readiness failure means the instance should stop receiving new traffic. Have an external monitor alert the on-call operator on repeated failures or certificate expiry warnings. Check the latest successful off-site backup timestamp daily.
- Before upgrades, complete station synchronization, back up the database and record the release and configuration. Rebuild with `docker compose --env-file .env.compose up --build --detach --wait`. Startup applies schema migrations. Check readiness, sign-in, and a known card before reopening access. If a schema change prevents rollback, restore the matching release and backup in isolation. Keep the Compose project name and deployment directory stable so Docker reuses the intended volumes.

## Back up and verify recovery

Set an encrypted backup location outside the repository. Use a unique file name and a restricted shell. The dump includes member and pastoral records, account verifiers, attendance, audit history and sync receipts. Store the matching issuer secret separately. Schedule backups, off-site copies and restore rehearsals with named owners and recovery targets. Record the backup time, release version and last successful recovery. Keep automated message delivery disabled on rehearsal hosts.

```sh
umask 077
backup="/mnt/encrypted/gather-$(date -u +%Y%m%dT%H%M%SZ).dump"
docker compose --env-file .env.compose exec -T postgres \
  pg_dump -U postgres -d gather -Fc --schema=gather --no-privileges > "$backup" &&
docker compose --env-file .env.compose exec -T postgres pg_restore --list < "$backup" >/dev/null
```

For a restore rehearsal use a separate restricted host, fresh project, unused HTTPS origin and the matching application release. Generate fresh deployment credentials, replace only `QR_SECRET` with the original issuer secret, remove `SETUP_CODE` and point `backup` to the protected copy. Start only the datastores. Verify the destination has zero application tables. **Stop if the count is nonzero.** Never use a live database for this rehearsal.

```sh
docker compose --env-file .env.compose up --detach --wait postgres redis
docker compose --env-file .env.compose exec -T postgres \
  psql -U postgres -d gather -Atqc "SELECT count(*) FROM pg_tables WHERE schemaname='gather'"
```

Restore the trusted dump into the empty, pre-created application schema. Any restore error aborts the transaction.

```sh
docker compose --env-file .env.compose exec -T postgres \
  pg_restore -U postgres -d gather --schema=gather --role=gather_app \
  --single-transaction --no-owner --no-privileges < "$backup" &&
docker compose --env-file .env.compose up --build --detach --wait app
```

Use fresh Redis storage so previously issued sessions stay closed. Compare member, event and attendance counts against your backup records. Verify a known card, a completed follow-up, audit history, administrator access and restricted roles. During a real recovery, preserve original station browser data and reconcile missing writes and pending scans before resuming attendance. Never run `down --volumes` against an installation you intend to retain.
