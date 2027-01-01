import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  limitations,
  recoveryChecks,
  type ActiveSession,
  type Limitation,
  type RecoveryCheck,
  type SecurityOverview,
} from '../shared/governance'
import type { Member, User } from '../shared/types'
import type { Query } from './database'
import { digest, type Sessions } from './identity'
import { sessionAccounts } from './accounts'
import { accessPolicy, policyKey, recordedAdult } from './access-policy'
import { audit, ensure, lagosDay, rows } from './store'

const evidenceKey = 'recoveryChecks'
const policyInput = z.strictObject({
  version: z.string().min(1).max(40),
  restricted: z
    .array(z.enum(Object.keys(limitations) as Limitation[]))
    .max(Object.keys(limitations).length),
  reviewDays: z.number().int().min(1).max(3650),
  auditDays: z.number().int().min(1).max(3650),
})
const evidenceInput = z.strictObject({
  kind: z.enum(recoveryChecks),
  checkedOn: z.iso.date(),
  reference: z
    .string()
    .trim()
    .regex(
      /^[a-z0-9][a-z0-9_.-]{2,79}$/i,
      'Use a ticket or run ID with 3–80 letters, numbers, dots, dashes or underscores.',
    ),
  passed: z.boolean(),
  confirmed: z.literal(true),
})

function requireAdministrator(user: User) {
  ensure(user.role === 'system', 'Only a system administrator can manage workspace security.', 403)
}
async function write(sql: Query, key: string, value: unknown) {
  await sql.run(
    'INSERT INTO settings (key_name,value) VALUES (?,?) ON CONFLICT(key_name) DO UPDATE SET value=excluded.value',
    [key, JSON.stringify(value)],
  )
}
async function checks(sql: Query): Promise<RecoveryCheck[]> {
  const [row] = await sql.all<{ value: string }>('SELECT value FROM settings WHERE key_name=?', [
    evidenceKey,
  ])
  return row ? JSON.parse(row.value) : []
}
async function count(sql: Query, statement: string, params: string[] = []) {
  const [row] = await sql.all<{ n: string | number }>(statement, params)
  return Number(row.n)
}
async function databaseSize(sql: Query) {
  if (sql.dialect === 'postgres') return count(sql, 'SELECT pg_database_size(current_database()) AS n')
  const [size] = await sql.all<{ page_size: number }>('PRAGMA page_size')
  const [pages] = await sql.all<{ page_count: number }>('PRAGMA page_count')
  return size.page_size * pages.page_count
}

export async function securityOverview(sql: Query, user: User): Promise<SecurityOverview> {
  requireAdministrator(user)
  const policy = await accessPolicy(sql)
  const today = lagosDay()
  const members = await rows<Member>(sql, 'SELECT data FROM members WHERE retired=0')
  const cutoff = (days: number) => new Date(Date.now() - days * 86400000).toISOString()
  const enabled = ' FROM accounts a LEFT JOIN account_security s ON a.id=s.account_id WHERE a.disabled=0'
  const total = 'SELECT COUNT(*) AS n'
  const overview = {
    checks: await checks(sql),
    policy,
    databaseBytes: await databaseSize(sql),
    photos: await count(sql, total + ' FROM member_photos'),
    members: members.length,
    audit: await count(sql, total + ' FROM audit'),
    auditReview: await count(sql, total + ' FROM audit WHERE logged_at<?', [cutoff(policy.auditDays)]),
    pendingReview: await count(
      sql,
      total + " FROM portal_requests WHERE status='Pending' AND created_at<?",
      [cutoff(policy.reviewDays)],
    ),
    minors: members.filter((m) => m.dob && !recordedAdult(m.dob, today)).length,
    ageUnknown: members.filter((m) => !m.dob).length,
    accounts: await count(sql, total + enabled),
    mfa: await count(sql, total + enabled + ' AND s.sealed_totp IS NOT NULL'),
    systemMissingMfa: await count(
      sql,
      total + enabled + " AND a.role='system' AND s.sealed_totp IS NULL",
    ),
  }
  await audit(sql, user, 'Security overview viewed', 'Administration')
  return overview
}

export async function updateAccess(sql: Query, user: User, body: unknown) {
  requireAdministrator(user)
  const input = policyInput.parse(body)
  const current = await accessPolicy(sql)
  ensure(
    input.version === current.version,
    'Access settings changed. Refresh and review before saving.',
    409,
  )
  const policy = { ...input, restricted: [...new Set(input.restricted)], version: randomUUID() }
  await write(sql, policyKey, policy)
  const detail = [
    'Restrictions ' + (policy.restricted.join(', ') || 'none'),
    'Request review ' + policy.reviewDays + ' days',
    'Audit review ' + policy.auditDays + ' days',
  ]
  await audit(sql, user, 'Access and retention settings changed', detail.join(' · '))
  return policy
}

export async function recordCheck(sql: Query, user: User, body: unknown) {
  requireAdministrator(user)
  const { confirmed, ...input } = evidenceInput.parse(body)
  ensure(
    input.checkedOn <= lagosDay() && input.checkedOn >= '2000-01-01',
    'Check the verification date.',
  )
  const item = { ...input, by: user.id, recordedAt: new Date().toISOString() }
  const prior = await checks(sql)
  const latest = prior.find((event) => event.kind === item.kind)
  ensure(
    !latest || latest.checkedOn <= item.checkedOn,
    'Record the most recent check, or refresh to see newer evidence.',
    409,
  )
  // Keep the latest result for each independent check. The audit trail retains prior decisions.
  await write(sql, evidenceKey, [item, ...prior.filter((event) => event.kind !== item.kind)])
  await audit(
    sql,
    user,
    'Recovery check recorded',
    [item.kind, item.checkedOn, item.reference, item.passed ? 'Passed' : 'Failed'].join(' · '),
  )
  return item
}

export function deviceFamily(agent = '') {
  const platform = /iPhone|iPad/i.test(agent)
    ? 'iOS'
    : /Android/i.test(agent)
      ? 'Android'
      : /Windows/i.test(agent)
        ? 'Windows'
        : /Macintosh/i.test(agent)
          ? 'macOS'
          : /Linux/i.test(agent)
            ? 'Linux'
            : ''
  const browser = /Edg\//.test(agent)
    ? 'Edge'
    : /Firefox|FxiOS/.test(agent)
      ? 'Firefox'
      : /Chrome|CriOS/.test(agent)
        ? 'Chrome'
        : /Safari/.test(agent)
          ? 'Safari'
          : 'Browser'
  return [browser, platform].filter(Boolean).join(' · ')
}

// Session records and login cookies stay server-side. The second digest is a
// display handle, scoped to this exact workspace by the underlying cache key.
const handle = (key: string) => digest('session-list:' + key)
export async function sessionList(
  sql: Query,
  user: User,
  records: Map<string, string>,
  current: string,
) {
  requireAdministrator(user)
  const entries = [...records].map(([key, value]) => ({
    key,
    entry: JSON.parse(value) as {
      id: string
      revision: string
      issuedAt?: number
      device?: string
      expiresAt: number
    },
  }))
  const principals = await sessionAccounts(sql, [...new Set(entries.map(({ entry }) => entry.id))])
  const result: ActiveSession[] = []
  for (const { key, entry } of entries) {
    if (entry.expiresAt <= Date.now()) continue
    const saved = principals.get(entry.id)
    if (!saved || saved.revision !== entry.revision) continue
    const { id: accountId, name, role } = saved
    const { device, issuedAt, expiresAt } = entry
    result.push({
      id: handle(key),
      accountId,
      name,
      role,
      current: key === current,
      device,
      issuedAt,
      expiresAt,
    })
  }
  await audit(sql, user, 'Active sessions viewed', String(result.length))
  return result.sort((a, b) => Number(b.current) - Number(a.current) || b.expiresAt - a.expiresAt)
}
export async function revokeSession(
  sql: Query,
  user: User,
  cache: Sessions,
  records: Map<string, string>,
  current: string,
  id: string,
) {
  requireAdministrator(user)
  ensure(id !== handle(current), 'Use your account menu to sign out of this session.', 409)
  const selected = [...records].find(([key]) => handle(key) === id)
  ensure(selected, 'The session has expired or already ended.', 404)
  const [key, value] = selected
  ensure((await cache.get(key)) === value, 'The session has expired or already ended.', 404)
  await cache.del(key)
  await audit(sql, user, 'Session revoked', JSON.parse(value).id)
  return { revoked: true }
}
