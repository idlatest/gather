import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto'
import { z } from 'zod'
import type { User } from '../shared/types'
import { getAccount } from './accounts'
import type { Query } from './database'
import { digest, passwordHash, randomKey, verifyPassword } from './identity'
import { audit, ensure, RequestError } from './store'

export async function mfaSchema(sql: Query) {
  await sql.run(`CREATE TABLE IF NOT EXISTS account_security (
    account_id TEXT PRIMARY KEY REFERENCES accounts(id),
    sealed_totp TEXT, last_step INTEGER, recovery_hashes TEXT NOT NULL,
    CHECK ((sealed_totp IS NULL AND last_step IS NULL) OR (sealed_totp IS NOT NULL AND last_step IS NOT NULL))
  )`)
}

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const stepMs = 30_000
const invalidCode = 'Incorrect or already used code. Try a fresh code.'

// RFC 6238 and RFC 4226 §5.3. Gather issues 32 unpadded Base32 characters (160 bits).
export function totp(secret: string, timeMs = Date.now()) {
  ensure(/^[A-Z2-7]{32}$/.test(secret), 'Invalid authenticator key', 500)
  const bytes = Buffer.alloc(20)
  let bits = 0,
    value = 0,
    index = 0
  for (const char of secret) {
    value = (value << 5) | alphabet.indexOf(char)
    bits += 5
    if (bits >= 8) {
      bits -= 8
      bytes[index++] = value >>> bits
    }
  }
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(timeMs / stepMs)))
  const mac = createHmac('sha1', bytes).update(counter).digest()
  const number = mac.readUInt32BE(mac[mac.length - 1] & 15) & 0x7fffffff
  return String(number % 1_000_000).padStart(6, '0')
}

function verifyStep(secret: string, code: string, lastStep: number | null) {
  ensure(/^\d{6}$/.test(code), invalidCode, 401)
  const now = Math.floor(Date.now() / stepMs)
  let match = -1
  for (const step of [now - 1, now, now + 1]) {
    if (timingSafeEqual(Buffer.from(totp(secret, step * stepMs)), Buffer.from(code))) match = step
  }
  ensure(match > (lastStep ?? -1), invalidCode, 401)
  return match
}

// Domain separation keeps a pending ten-minute enrollment distinct from a stored
// authenticator. Account changes replace the revision and invalidate pending setup.
function encryptionKey(issuer: string, id: string, revision?: string) {
  return hkdfSync('sha256', issuer, 'Gather MFA v1', JSON.stringify([id, revision ?? null]), 32)
}

function seal(value: string, issuer: string, id: string, revision?: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(issuer, id, revision), iv)
  return Buffer.concat([iv, cipher.update(value, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString(
    'base64url',
  )
}
function unseal(text: string, issuer: string, id: string, revision?: string) {
  try {
    const data = Buffer.from(text, 'base64url')
    if (data.length <= 28 || data.toString('base64url') !== text) throw Error()
    const decipher = createDecipheriv(
      'aes-256-gcm',
      encryptionKey(issuer, id, revision),
      data.subarray(0, 12),
    )
    decipher.setAuthTag(data.subarray(-16))
    return Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]).toString('utf8')
  } catch {
    if (revision) throw new RequestError(403, 'Setup has expired or changed. Start again.')
    throw new RequestError(503, 'Authenticator unavailable. Contact your system administrator.')
  }
}

type Stored = { sealed_totp: string | null; last_step: number | null; recovery_hashes: string }
async function read(sql: Query, id: string) {
  const [row] = await sql.all<Stored>(
    'SELECT sealed_totp,last_step,recovery_hashes FROM account_security WHERE account_id=?',
    [id],
  )
  return {
    sealed: row?.sealed_totp ?? null,
    step: row?.last_step ?? null,
    hashes: row
      ? z.array(z.string().regex(/^[a-f0-9]{64}$/)).parse(JSON.parse(row.recovery_hashes))
      : [],
  }
}
type Security = Awaited<ReturnType<typeof read>>
function status(record: Security) {
  return { enabled: record.sealed !== null, remaining: record.hashes.length }
}
export async function mfaStatus(sql: Query, actor: User) {
  return status(await read(sql, actor.id))
}

async function save(sql: Query, id: string, record: Security) {
  await sql.run(
    `INSERT INTO account_security(account_id,sealed_totp,last_step,recovery_hashes)
    VALUES (?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET
    sealed_totp=excluded.sealed_totp,last_step=excluded.last_step,recovery_hashes=excluded.recovery_hashes`,
    [id, record.sealed, record.step, JSON.stringify(record.hashes)],
  )
}
export async function revokeRecovery(sql: Query, id: string, disabled = true) {
  // Temporary passwords still require a second factor. Preserve that option for
  // someone who lost their phone. Disabled accounts retain no usable codes.
  await sql.run(
    "UPDATE account_security SET recovery_hashes='[]' WHERE account_id=? AND (sealed_totp IS NULL OR ?=1)",
    [id, Number(disabled)],
  )
}

// Each code has 128 random bits and is displayed once. Only account-bound hashes persist.
const recoveryHash = (id: string, code: string) =>
  digest('Gather recovery/' + id + '/' + code.toUpperCase().replace(/[\s-]/g, ''))
function useRecovery(record: Security, id: string, code: string) {
  const expected = Buffer.from(recoveryHash(id, code))
  const index = record.hashes.findIndex((hash) => timingSafeEqual(expected, Buffer.from(hash)))
  if (index < 0) return false
  record.hashes.splice(index, 1)
  return true
}

async function verifyFactor(sql: Query, actor: User, issuer: string, record: Security, code?: string) {
  if (record.sealed === null) return
  ensure(code, 'Enter your authenticator code or a recovery code.', 428)
  if (useRecovery(record, actor.id, code)) {
    await audit(sql, actor, 'Recovery code used', actor.id)
  } else {
    record.step = verifyStep(unseal(record.sealed, issuer, actor.id), code, record.step)
  }
}

// All mutations, including sign-in, run under the application's database write lock.
export async function verifyLoginMfa(
  sql: Query,
  actor: User,
  issuer: string,
  code?: string,
  lostAuthenticator = false,
) {
  const record = await read(sql, actor.id)
  if (lostAuthenticator) {
    // This path runs only after password verification. A time-based code must
    // never substitute for possession of a separate recovery code here.
    ensure(record.sealed !== null && code && useRecovery(record, actor.id, code), invalidCode, 401)
    await save(sql, actor.id, { sealed: null, step: null, hashes: [] })
    const revision = randomKey()
    await sql.run('UPDATE accounts SET revision=? WHERE id=?', [revision, actor.id])
    await audit(sql, actor, 'Lost authenticator removed using a recovery code', actor.id)
    return revision
  }
  if (record.sealed === null) return
  await verifyFactor(sql, actor, issuer, record, code?.trim())
  await save(sql, actor.id, record)
}

const currentPassword = z.string().min(1).max(256)
const code = z.string().trim().max(100)
const edit = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start'), currentPassword }).strict(),
  z.object({ action: z.literal('confirm'), challenge: z.string().min(1).max(512), code }).strict(),
  z.object({ action: z.literal('disable'), currentPassword, code }).strict(),
  z.object({ action: z.literal('codes'), currentPassword, code: code.optional() }).strict(),
])

export async function manageMfa(sql: Query, actor: User, issuer: string, body: unknown) {
  const request = edit.parse(body)
  const account = await getAccount(sql, actor.id)
  ensure(
    account && !account.account.disabled && !account.account.mustChangePassword,
    'Account unavailable',
    403,
  )
  const record = await read(sql, actor.id)
  if (request.action !== 'confirm') {
    ensure(
      await verifyPassword(request.currentPassword, account.passwordHash),
      'Incorrect current password',
      403,
    )
  }
  let action = 'Recovery codes generated'
  if (request.action === 'start' || request.action === 'confirm') {
    ensure(record.sealed === null, 'Two-step verification is already on.', 409)
    if (request.action === 'start') {
      const secret = Array.from(randomBytes(32), (byte) => alphabet[byte & 31]).join('')
      const uri =
        'otpauth://totp/Gather:' +
        encodeURIComponent(actor.id) +
        '?secret=' +
        secret +
        '&issuer=Gather&algorithm=SHA1&digits=6&period=30'
      const challenge = seal(
        JSON.stringify([secret, Date.now() + 600_000]),
        issuer,
        actor.id,
        account.revision,
      )
      return { ...status(record), secret, uri, challenge }
    }
    const [secret, expires] = JSON.parse(unseal(request.challenge, issuer, actor.id, account.revision))
    ensure(Date.now() < expires, 'Setup has expired. Start again.', 403)
    record.step = verifyStep(secret, request.code, null)
    record.sealed = seal(secret, issuer, actor.id)
    action = 'Two-step verification enabled'
  } else {
    if (request.action === 'disable')
      ensure(record.sealed !== null, 'Two-step verification is already off.', 409)
    await verifyFactor(sql, actor, issuer, record, request.code)
    if (request.action === 'disable') {
      record.sealed = null
      record.step = null
      action = 'Two-step verification disabled'
    }
  }
  const codes =
    request.action === 'disable'
      ? []
      : Array.from({ length: 8 }, () =>
          randomBytes(16).toString('hex').toUpperCase().match(/.{8}/g)!.join('-'),
        )
  record.hashes = codes.map((value) => recoveryHash(actor.id, value))
  await save(sql, actor.id, record)
  await sql.run('UPDATE accounts SET revision=? WHERE id=?', [randomKey(), actor.id])
  await audit(sql, actor, action, actor.id)
  return { ...status(record), codes }
}

export async function recoverPassword(sql: Query, body: unknown, issuer: string) {
  const request = z
    .object({
      username: z.string().trim().min(1).max(120),
      recoveryCode: code,
      code: code.optional(),
      password: z.string().min(12).max(256).regex(/\S/u, 'Enter a passphrase'),
    })
    .strict()
    .parse(body)
  const current = await getAccount(sql, request.username)
  const id = current?.account.id ?? request.username
  const record = await read(sql, id)
  ensure(
    current &&
      !current.account.disabled &&
      !current.account.mustChangePassword &&
      useRecovery(record, id, request.recoveryCode),
    'Incorrect username or recovery code.',
    401,
  )
  if (record.sealed !== null && !record.hashes.length) {
    ensure(
      request.code,
      'This is your last recovery code. Verify your authenticator to continue, or request a temporary password if your phone is lost.',
      428,
    )
    record.step = verifyStep(unseal(record.sealed, issuer, id), request.code, record.step)
  }
  ensure(!(await verifyPassword(request.password, current.passwordHash)), 'Choose a different password.')
  await save(sql, id, record)
  await sql.run('UPDATE accounts SET password_hash=?,revision=? WHERE id=?', [
    await passwordHash(request.password),
    randomKey(),
    id,
  ])
  await audit(sql, current.account, 'Password reset using recovery code', id)
  return {}
}
