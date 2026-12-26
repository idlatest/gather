# Back up and recover a local church

These commands work with a configured local SQLite workspace. For a hosted PostgreSQL installation, follow the [deployment guide](deployment.md). Run commands from the project root after `npm ci`. The scripts read `.env` and use `GATHER_DATA_DIR` or its default, `.data/live`.

## Create a backup

1. Sync pending scans from every station. The archive includes committed server data. Scans still on a phone or tablet remain on that device.
2. Choose an access-restricted folder outside the project. On macOS or Linux, create it once and use a fresh filename for each backup.

```sh
mkdir -m 700 "$HOME/Gather Backups"
npm run backup -- "$HOME/Gather Backups/church-2026-12-25.gather"
```

3. Enter and confirm a unique passphrase of at least 16 characters. The terminal hides both entries. Store a long, randomly generated passphrase in a separate password manager available to authorized recovery staff. A forgotten passphrase cannot be recovered.
4. Copy the completed archive to a protected second location. Rotate backups according to the church's retention policy. Test recovery periodically and before upgrades or large imports.

The server may stay running. SQLite creates a consistent snapshot. The command checks database integrity, foreign keys and the matching QR issuer key, then encrypts the snapshot and key together with AES-256-GCM using a key derived by scrypt. Treat archives as confidential. Use encrypted disks for live data, temporary files and restored copies.

For automation, a trusted secret manager can supply one passphrase line through standard input, then close the pipe. Piped input skips confirmation. Keep secrets out of command arguments, shell history and logs.

## Test recovery

Choose an unused destination under a private local directory on a filesystem supporting hard links. Its parent must already exist. The restore command refuses existing directories, including empty ones.

```sh
npm run restore -- "$HOME/Gather Backups/church-2026-12-25.gather" "$HOME/Gather Recovery"
npm run build
GATHER_DATA_DIR="$HOME/Gather Recovery" PORT=3110 npm start
```

Enter the archive passphrase when prompted. Proceed to startup only after successful verification. Recovery creates `gather.sqlite` and `gather.sqlite.key` together and leaves the running workspace unchanged.

Open `http://127.0.0.1:3110` in a separate browser profile. Sign in using an administrator account valid at backup time. Confirm the church name, member totals, recent attendance and a previously issued QR card. Avoid collecting new attendance during verification. Stop this test server with Ctrl+C.

## Resume operations

Stop all writers before switching the regular server's `GATHER_DATA_DIR` to a verified recovery directory. Preserve the original directory for reconciliation. Review changes since the snapshot, including account access, revoked cards and missing scans. Restoring an older copy can reactivate earlier credentials. Reconcile pending station data with the administrator before reopening check-in. Keep only one active copy of the workspace.
