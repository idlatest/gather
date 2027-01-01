import { portalSchema } from './portal-requests'
import { operationsSchema } from './operations'
import { messageSchema } from './messages'
import { leadershipSchema } from './leadership'
import { stationSchema } from './stations'
import { randomUUID } from 'node:crypto'
import type { Query } from './database'
import { ensure, schema } from './store'
import { accountsSchema, digest } from './identity'
import type { Config } from './config'
import { accountSchema, importAccounts } from './accounts'
import type { Workspace } from '../shared/types'

import {
  organizationSchema,
  indexExisting,
  unitHistorySchema,
  backfillUnitHistory,
} from './organization'
import { milestoneSchema } from './milestones'
import { mediaSchema } from './media'
import { mfaSchema } from './mfa'
import { membershipNumberSchema } from './membership-numbers'
import { cardPrintSchema } from './bulk-cards'

export const schemaSteps = [
  schema,
  accountSchema,
  organizationSchema,
  milestoneSchema,
  mediaSchema,
  mfaSchema,
  stationSchema,
  leadershipSchema,
  messageSchema,
  unitHistorySchema,
  membershipNumberSchema,
  cardPrintSchema,
  operationsSchema,
  portalSchema,
]

export async function setting(sql: Query, key: string) {
  return (await sql.all<{ value: string }>('SELECT value FROM settings WHERE key_name=?', [key]))[0]
    ?.value
}

export async function workspaceInfo(
  sql: Query,
  config: Config,
  workspaceId: string,
): Promise<Workspace> {
  const churchName = config.demo ? 'Grace Community Church' : await setting(sql, 'churchName')
  return { mode: config.mode, configured: !!churchName, churchName: churchName || '', workspaceId }
}

export async function markChanged(sql: Query) {
  await sql.run("UPDATE settings SET value=? WHERE key_name='revision'", [randomUUID()])
}

// All DDL, account migration and the seed marker commit together under the
// database write lock. Existing installations predate schema_migrations.
export async function migrate(sql: Query, config: Config, env: NodeJS.ProcessEnv) {
  await sql.run(
    'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)',
  )
  const versions = await sql.all<{ version: number }>(
    'SELECT version FROM schema_migrations ORDER BY version',
  )
  const steps = schemaSteps
  ensure(
    versions.length <= steps.length && versions.every((v, i) => v.version === i + 1),
    'Unknown database migration history. Check the application release.',
  )
  for (let i = versions.length; i < steps.length; i++) {
    await steps[i](sql)
    await sql.run('INSERT INTO schema_migrations(version,applied_at) VALUES (?,?)', [
      i + 1,
      new Date().toISOString(),
    ])
  }
  const issuer = await setting(sql, 'issuer')
  if (issuer)
    ensure(
      issuer === digest(config.secret),
      'QR issuer mismatch. Restore the correct key for this database.',
    )
  else {
    await sql.run('INSERT INTO settings(key_name,value) VALUES (?,?)', ['issuer', digest(config.secret)])
    if (config.demo) {
      const { seed } = await import('./seed')
      await seed(sql, config.secret)
    }
  }
  if (versions.length < 3) await indexExisting(sql)
  if (versions.length < 10) await backfillUnitHistory(sql)
  if (versions.length < steps.length) await markChanged(sql)
  const mode = await setting(sql, 'mode')
  if (mode) ensure(mode === config.mode, 'This database belongs to another Gather mode.')
  else await sql.run('INSERT INTO settings(key_name,value) VALUES (?,?)', ['mode', config.mode])
  let workspaceId = await setting(sql, 'workspaceId')
  if (!workspaceId) {
    workspaceId = randomUUID()
    await sql.run('INSERT INTO settings(key_name,value) VALUES (?,?)', ['workspaceId', workspaceId])
    await sql.run('INSERT INTO settings(key_name,value) VALUES (?,?)', ['revision', randomUUID()])
  }
  if (!config.demo && !(await setting(sql, 'churchName'))) {
    if (config.production && env.USERS_JSON) {
      const users = accountsSchema.parse(JSON.parse(env.USERS_JSON))
      await importAccounts(sql, users, env.CHURCH_NAME?.trim() || 'Church workspace')
    } else {
      // Never let a fresh setup owner take over a populated legacy installation.
      const existing = await sql.all('SELECT id FROM members LIMIT 1')
      ensure(
        !existing.length,
        'Existing records detected. Import the original administrator accounts first.',
      )
      ensure(config.setupCode, 'Set a random SETUP_CODE for the first administrator, then restart.')
    }
  }
  return workspaceInfo(sql, config, workspaceId)
}
