import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { schemaSteps } from '../server/migrations'
import { liveFile } from '../server/config'
import { openDatabase, type Query } from '../server/database'
import { digest } from '../server/identity'

export class MigrationError extends Error {}
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new MigrationError(message)
}

// The release-specific allowlist fixes table names, column order and dependency order.
// Never interpolate identifiers coming from a file into PostgreSQL statements.
const layout = {
  schema_migrations: 'version,applied_at',
  settings: 'key_name,value',
  members: 'id,nonce,data,retired',
  events: 'id,data',
  message_batches: 'id,created_at,send_at,signature,data',
  message_targets: 'id,batch_id,member_id,signature,state,updated_at',
  accounts: 'id,name,role,unit,member_id,disabled,must_change,password_hash,revision',
  attendance: 'id,event_id,member_id,data,voided',
  removals: 'event_id,member_id,removed_at',
  receipts: 'id,event_id,member_id,attendance_id,error',
  correction_requests: 'id,event_id,member_id,kind,requested_at,data,resolution',
  tasks: 'id,member_id,data',
  audit: 'id,logged_at,user_id,data',
  org_units: 'id,kind,name,data,archived',
  unit_history: 'id,unit_id,member_id,recorded_at,data',
  milestones: 'id,member_id,data',
  member_photos: 'member_id,revision,image',
  card_prints: 'member_id,qr_hash,printed_at,user_id,previous',
  card_handoffs: 'id,member_id,qr_hash,printed_at,logged_at,data',
  portal_requests: 'id,member_id,status,created_at,data',
  account_security: 'account_id,sealed_totp,last_step,recovery_hashes',
  leadership_reports: 'id,version,kind,starts_on,ends_on,generated_at,data',
  checkin_stations: 'id,name,version,paused,last_seen,operator_id,event_id,pending',
}

function stoppedFile(path: string) {
  const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false })
  check(stat && stat.isFile(), 'Supply a regular local gather.sqlite file in GATHER_DATA_DIR.')
  check(
    !['-wal', '-shm', '-journal'].some((suffix) => existsSync(path + suffix)),
    'Stop the local server and use a clean snapshot. Never delete SQLite sidecar files.',
  )
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('/')
}

function verifySource(db: DatabaseSync, secret: string) {
  const unsupported = 'Unexpected source schema. Use the matching application release.'
  const tables = db
    .prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*'")
    .all()
  check(tables.length === Object.keys(layout).length, unsupported)
  for (const [table, columns] of Object.entries(layout)) {
    const names = db
      .prepare('PRAGMA table_xinfo(' + table + ')')
      .all()
      .map((row) => row.name)
    check(names.join(',') === columns, unsupported)
  }
  const versions = db.prepare('SELECT version FROM schema_migrations ORDER BY version').all()
  check(
    versions.length === schemaSteps.length && versions.every((row, i) => row.version === i + 1),
    unsupported,
  )
  check(
    db.prepare('PRAGMA integrity_check').get()?.integrity_check === 'ok' &&
      !db.prepare('PRAGMA foreign_key_check').get(),
    'SQLite integrity check failed.',
  )
  const setting = db.prepare('SELECT value FROM settings WHERE key_name=?')
  const get = (key: string) => setting.get(key)?.value
  check(
    get('mode') === 'local' &&
      get('workspaceId') &&
      get('churchName') &&
      get('revision') &&
      db.prepare("SELECT id FROM accounts WHERE role='system' AND disabled=0 LIMIT 1").get(),
    'The source must be a configured local church with an active system administrator.',
  )
  check(get('issuer') === digest(secret), 'QR_SECRET must match the original local issuer key.')
}

async function createDestination(sql: Query) {
  // Scope all subsequent application DDL to this one schema, even with a multi-schema search path.
  const [target] = await sql.all(`
    SELECT pg_catalog.set_config('search_path', pg_catalog.quote_ident(n.nspname), true) AS target
    FROM pg_catalog.pg_namespace n
    WHERE n.nspname = pg_catalog.current_schema()
      AND n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class WHERE relnamespace=n.oid)
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc WHERE pronamespace=n.oid)
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_type WHERE typnamespace=n.oid)`)
  check(target, 'The destination requires a new, empty PostgreSQL schema.')
  await sql.run('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)')
  // Fail rather than reuse an object if an external writer races the preflight.
  const fresh: Query = {
    ...sql,
    run: (statement, params) => sql.run(statement.replace('IF NOT EXISTS ', ''), params),
  }
  for (const step of schemaSteps) await step(fresh)
}

async function copyRows(db: DatabaseSync, sql: Query) {
  for (const [table, fields] of Object.entries(layout)) {
    const columns = fields.split(',')
    const placeholders = '(' + columns.map(() => '?').join(',') + ')'
    const batch: (string | number | null)[] = []
    async function flush() {
      const rows = batch.length / columns.length
      if (!rows) return
      const inserted = await sql.run(
        'INSERT INTO ' + table + ' (' + fields + ') VALUES ' + Array(rows).fill(placeholders).join(','),
        batch,
      )
      check(inserted === rows, 'A destination record failed verification.')
      batch.length = 0
    }
    for (const row of db.prepare('SELECT ' + fields + ' FROM ' + table).iterate()) {
      if (table === 'settings') {
        if (row.key_name === 'mode') row.value = 'production'
        if (row.key_name === 'revision') row.value = randomUUID()
      }
      for (const key of columns) {
        const value = row[key]
        check(
          typeof value === 'string' || typeof value === 'number' || value === null,
          'Unsupported source value.',
        )
        batch.push(value)
      }
      if (batch.length >= columns.length * 200) await flush()
    }
    await flush()
  }
}

export async function migrateLocal(env: NodeJS.ProcessEnv) {
  const { DATABASE_URL, QR_SECRET } = env
  const destination = DATABASE_URL && URL.parse(DATABASE_URL)
  check(
    DATABASE_URL &&
      destination &&
      ['postgres:', 'postgresql:'].includes(destination.protocol) &&
      destination.hostname &&
      destination.pathname.length > 1,
    'Set DATABASE_URL to the new PostgreSQL database with an explicit host and database name.',
  )
  check(
    QR_SECRET && /^[A-Za-z0-9_-]{43}$/.test(QR_SECRET),
    'Set QR_SECRET to the original local issuer key.',
  )
  const path = liveFile(env)
  const before = stoppedFile(path)
  // Immutable mode permits a clean WAL-mode snapshot on a read-only mount.
  // It ignores sidecars, so refuse them and detect source changes before commit.
  const db = new DatabaseSync(pathToFileURL(path).href + '?mode=ro&immutable=1', { readOnly: true })
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN')
    verifySource(db, QR_SECRET)
    const postgres = await openDatabase(DATABASE_URL, '')
    try {
      await postgres.transaction(async (sql) => {
        await createDestination(sql)
        await copyRows(db, sql)
        check(
          stoppedFile(path) === before,
          'The source changed. Stop local writes and use a fresh snapshot.',
        )
      }, true)
    } finally {
      await postgres.close()
    }
  } finally {
    db.close()
  }
}
