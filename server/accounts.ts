import { hasUnit } from '../shared/organization'
import { departed } from '../shared/types'
import { z } from 'zod'
import type { Account, Member, User } from '../shared/types'
import type { Query } from './database'
import { passwordHash, randomKey, verifyPassword } from './identity'
import { id, text } from './members'
import { audit, ensure, lookupMember, rows } from './store'

const username = text.regex(
  /^(?!\.+$)[a-zA-Z0-9_.@-]+$/,
  'Use letters, digits, periods, @, hyphens or underscores. Include at least one non-period character.',
)
const password = z.string().min(12).max(256).regex(/\S/u, 'Enter a passphrase')
const scope = z
  .object({
    name: text,
    role: z.enum(['system', 'admin', 'pastor', 'leader', 'care', 'attendance', 'member']),
    unit: text.optional(),
    memberId: id.optional(),
  })
  .strict()
const creation = scope.extend({ id: username.toLowerCase(), password })
const changes = scope.extend({ password, disabled: z.boolean() }).partial()
const church = z.object({ churchName: text }).strict()
const firstOwner = church.extend({ id: username.toLowerCase(), name: text, password })
const legacy = scope.extend({
  id: username,
  passwordHash: z.string().regex(/^[\w-]{43}\.[a-f0-9]{128}$/),
})

type PublicRow = {
  id: string
  name: string
  role: User['role']
  unit: string | null
  member_id: string | null
  disabled: number
  must_change: number
}
type StoredRow = PublicRow & { password_hash: string; revision: string }

export async function accountSchema(sql: Query) {
  await sql.run(`CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL,
    unit TEXT, member_id TEXT REFERENCES members(id),
    disabled INTEGER NOT NULL CHECK (disabled IN (0,1)),
    must_change INTEGER NOT NULL CHECK (must_change IN (0,1)),
    password_hash TEXT NOT NULL, revision TEXT NOT NULL
  )`)
  // Preserve the spelling of legacy identifiers referenced by follow-up tasks.
  await sql.run('CREATE UNIQUE INDEX IF NOT EXISTS account_login ON accounts (LOWER(id))')
  await sql.run(
    'CREATE UNIQUE INDEX IF NOT EXISTS account_member ON accounts (member_id) WHERE disabled=0 AND member_id IS NOT NULL',
  )
}

function publicUser(row: PublicRow): User {
  const { id, name, role } = row
  return {
    id,
    name,
    role,
    ...(row.unit && { unit: row.unit }),
    ...(row.member_id && { memberId: row.member_id }),
  }
}
function publicAccount(row: PublicRow): Account {
  return { ...publicUser(row), disabled: !!row.disabled, mustChangePassword: !!row.must_change }
}

export async function listAccounts(sql: Query): Promise<Account[]> {
  const result = await sql.all<PublicRow>(
    'SELECT id,name,role,unit,member_id,disabled,must_change FROM accounts ORDER BY LOWER(name),id',
  )
  return result.map(publicAccount)
}

export async function activeUsers(sql: Query): Promise<Map<string, User>> {
  const records = await sql.all<PublicRow>(
    'SELECT id,name,role,unit,member_id,disabled,must_change FROM accounts WHERE disabled=0',
  )
  return new Map(records.map((row) => [row.id, publicUser(row)]))
}

function eligible(member: Member) {
  return member.status !== 'Visitor' && !departed(member)
}

// Read only the non-secret account fields needed for active session review.
// As at login, an inactive member link invalidates an otherwise current session.
export async function sessionAccounts(sql: Query, ids: string[]) {
  type SessionOwner = Pick<User, 'id' | 'name' | 'role'> & { revision: string }
  const result = new Map<string, SessionOwner>()
  for (let offset = 0; offset < ids.length; offset += 200) {
    const batch = ids.slice(offset, offset + 200)
    const accounts = await sql.all<SessionOwner & { profile: string | null }>(
      'SELECT a.id,a.name,a.role,a.revision,m.data AS profile FROM accounts a ' +
        'LEFT JOIN members m ON a.member_id=m.id AND m.retired=0 WHERE a.disabled=0 AND a.id IN (' +
        batch.map(() => '?').join(',') +
        ')',
      batch,
    )
    for (const { profile, ...entry } of accounts) {
      if (entry.role === 'member' && (!profile || !eligible(JSON.parse(profile)))) continue
      result.set(entry.id, entry)
    }
  }
  return result
}

async function storedAccount(sql: Query, identifier: string) {
  const [row] = await sql.all<StoredRow>('SELECT * FROM accounts WHERE LOWER(id)=?', [
    identifier.trim().toLowerCase(),
  ])
  if (!row) return undefined
  return { account: publicAccount(row), passwordHash: row.password_hash, revision: row.revision }
}

export async function getAccount(sql: Query, identifier: string) {
  const stored = await storedAccount(sql, identifier)
  if (!stored) return undefined
  const { account } = stored
  // Membership may change independently of account management. Check the live
  // record on every login/session lookup, even for previously valid links.
  if (account.role === 'member' && !account.disabled) {
    const [linked] = await rows<Member>(sql, 'SELECT data FROM members WHERE id=? AND retired=0', [
      account.memberId ?? '',
    ])
    if (!linked || !eligible(linked)) account.disabled = true
  }
  return stored
}

function requireSystem(actor: User) {
  ensure(actor.role === 'system', 'Only a system administrator can manage accounts or settings', 403)
}

async function assertScope(sql: Query, account: Account, previous?: Account) {
  const { role, memberId, unit, disabled } = account
  ensure(
    role === 'leader' ? unit : !unit,
    'Select a department or fellowship only for department leaders',
  )
  ensure(role === 'member' ? memberId : !memberId, 'Link a member profile only for member accounts')
  // Revocation must remain possible even if the linked record changed or the
  // department disappeared. Enabling the account revalidates every link.
  if (disabled && previous && previous.memberId === memberId && previous.unit === unit) return
  if (unit) {
    const roster = await rows<Member>(sql, 'SELECT data FROM members WHERE retired=0')
    ensure(
      roster.some(
        (m) => eligible(m) && (hasUnit(m, 'department', unit) || hasUnit(m, 'fellowship', unit)),
      ),
      'Choose an existing department or fellowship with a current member',
    )
  }
  if (memberId) {
    const { profile } = await lookupMember(sql, memberId)
    ensure(eligible(profile), 'Choose a current member profile')
    const [linked] = await sql.all(
      'SELECT id FROM accounts WHERE disabled=0 AND member_id=? AND id<>?',
      [memberId, account.id],
    )
    ensure(!linked, 'This member already has an enabled account', 409)
  }
}

// Callers hold the database write transaction through validation, mutation and audit.
async function insert(sql: Query, account: Account, hash: string) {
  const [existing] = await sql.all('SELECT id FROM accounts WHERE LOWER(id)=?', [
    account.id.toLowerCase(),
  ])
  ensure(!existing, 'This username is already in use', 409)
  await assertScope(sql, account)
  await sql.run(
    'INSERT INTO accounts (id,name,role,unit,member_id,disabled,must_change,password_hash,revision) VALUES (?,?,?,?,?,0,?,?,?)',
    [
      account.id,
      account.name,
      account.role,
      account.unit ?? null,
      account.memberId ?? null,
      Number(account.mustChangePassword),
      hash,
      randomKey(),
    ],
  )
}

async function initialize(sql: Query, churchName: string) {
  const [existing] = await sql.all('SELECT id FROM accounts LIMIT 1')
  ensure(!existing, 'The church has already been set up', 409)
  const count = await sql.run(
    'INSERT INTO settings (key_name,value) VALUES (?,?) ON CONFLICT DO NOTHING',
    ['churchName', churchName],
  )
  ensure(count === 1, 'The church has already been set up', 409)
}

export async function setupChurch(sql: Query, body: unknown): Promise<Account> {
  const { id, name, churchName, password } = firstOwner.parse(body)
  await initialize(sql, churchName)
  const account: Account = { id, name, role: 'system', disabled: false, mustChangePassword: false }
  await insert(sql, account, await passwordHash(password))
  await audit(sql, account, 'Church set up', account.id)
  return account
}

export async function importAccounts(
  sql: Query,
  users: (User & { passwordHash: string })[],
  churchName: string,
) {
  const source = z.array(legacy).parse(users)
  const owner = source.find((user) => user.role === 'system')
  ensure(owner, 'Account import needs at least one system administrator')
  await initialize(sql, text.parse(churchName))
  for (const { passwordHash, ...user } of source) {
    await insert(sql, { ...user, disabled: false, mustChangePassword: false }, passwordHash)
  }
  await audit(sql, owner, 'Accounts imported', String(source.length) + ' account(s) from configuration')
}

export async function renameChurch(sql: Query, actor: User, body: unknown) {
  requireSystem(actor)
  const { churchName } = church.parse(body)
  const changed = await sql.run('UPDATE settings SET value=? WHERE key_name=?', [
    churchName,
    'churchName',
  ])
  ensure(changed === 1, 'Set up the church first', 409)
  await audit(sql, actor, 'Church renamed', churchName)
  return {}
}

export async function createAccount(sql: Query, actor: User, body: unknown): Promise<Account> {
  requireSystem(actor)
  const { password, ...fields } = creation.parse(body)
  const account = { ...fields, disabled: false, mustChangePassword: true }
  await insert(sql, account, await passwordHash(password))
  await audit(sql, actor, 'Account created', account.id + ' · ' + account.role)
  return account
}

// Called only after single-use phone verification within the same writer
// transaction as the final linked-profile and account eligibility checks.
export async function activateMember(sql: Query, member: Member, passphrase: string) {
  const { password, ...fields } = creation.parse({
    id: member.publicId,
    name: (member.firstName + ' ' + member.surname).slice(0, 120),
    role: 'member',
    memberId: member.id,
    password: passphrase,
  })
  const account = { ...fields, disabled: false, mustChangePassword: false }
  await insert(sql, account, await passwordHash(password))
  await audit(sql, account, 'Member account activated', member.id)
}

export async function updateAccount(
  sql: Query,
  actor: User,
  identifier: string,
  body: unknown,
): Promise<Account> {
  requireSystem(actor)
  const edit = changes.parse(body)
  ensure(Object.keys(edit).length, 'Choose a change to save')
  const stored = await storedAccount(sql, identifier)
  ensure(stored, 'Account not found', 404)
  const { account: old } = stored
  const role = edit.role ?? old.role
  const disabled = edit.disabled ?? old.disabled
  if (actor.id === old.id) {
    ensure(!edit.password, 'Use Change password to update your own password', 403)
    ensure(
      !disabled && role === old.role,
      'You cannot disable your own account or change your own role',
      403,
    )
  }
  if (old.role === 'system' && !old.disabled && (disabled || role !== 'system')) {
    const [other] = await sql.all(
      "SELECT id FROM accounts WHERE role='system' AND disabled=0 AND id<>? LIMIT 1",
      [old.id],
    )
    ensure(other, 'Keep at least one active system administrator', 409)
  }
  const unit = edit.unit ?? (role === old.role ? old.unit : undefined)
  const memberId = edit.memberId ?? (role === old.role ? old.memberId : undefined)
  const next: Account = {
    id: old.id,
    name: edit.name ?? old.name,
    role,
    disabled,
    ...(unit && { unit }),
    ...(memberId && { memberId }),
    mustChangePassword: !!edit.password || old.mustChangePassword,
  }
  await assertScope(sql, next, old)
  const keys = (['name', 'role', 'disabled', 'unit', 'memberId'] as const).filter(
    (key) => old[key] !== next[key],
  )
  const details: string[] = keys.map((key) =>
    key === 'role'
      ? old.role + ' → ' + next.role
      : key === 'disabled'
        ? disabled
          ? 'disabled'
          : 'enabled'
        : key,
  )
  if (edit.password) details.push('password reset')
  if (!details.length) return old
  await sql.run(
    'UPDATE accounts SET name=?,role=?,unit=?,member_id=?,disabled=?,must_change=?,password_hash=?,revision=? WHERE id=?',
    [
      next.name,
      next.role,
      next.unit ?? null,
      next.memberId ?? null,
      Number(disabled),
      Number(next.mustChangePassword),
      edit.password ? await passwordHash(edit.password) : stored.passwordHash,
      randomKey(),
      next.id,
    ],
  )
  await audit(sql, actor, 'Account updated', [next.id, ...details].join(' · '))
  return next
}

export async function changePassword(sql: Query, actor: User, body: unknown): Promise<Account> {
  const edit = z
    .object({ currentPassword: z.string().min(1).max(256), password })
    .strict()
    .parse(body)
  const current = await getAccount(sql, actor.id)
  ensure(current && !current.account.disabled, 'Account unavailable', 401)
  ensure(
    await verifyPassword(edit.currentPassword, current.passwordHash),
    'Incorrect current password',
    403,
  )
  ensure(edit.currentPassword !== edit.password, 'Choose a different password')
  await sql.run('UPDATE accounts SET password_hash=?,must_change=0,revision=? WHERE id=?', [
    await passwordHash(edit.password),
    randomKey(),
    actor.id,
  ])
  await audit(sql, actor, 'Password changed', actor.id)
  return { ...current.account, mustChangePassword: false }
}
