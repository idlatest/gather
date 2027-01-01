import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { reviewFields, type PortalRequest } from '../shared/portal'
import { departed, type User } from '../shared/types'
import type { Query } from './database'
import { card, saveMember, text, phone } from './members'
import { audit, ensure, isAdmin, lagosDay, lookupMember } from './store'

export async function portalSchema(sql: Query) {
  await sql.run(`CREATE TABLE IF NOT EXISTS portal_requests (
    id TEXT PRIMARY KEY, member_id TEXT REFERENCES members(id), status TEXT NOT NULL,
    created_at TEXT NOT NULL, data TEXT NOT NULL)`)
  await sql.run('CREATE INDEX IF NOT EXISTS portal_queue ON portal_requests(status,created_at)')
  await sql.run('CREATE INDEX IF NOT EXISTS portal_member ON portal_requests(member_id,created_at)')
}

type RecordBody = PortalRequest & { cardRevision?: string }
const memberInput = z.union([
  z.strictObject({
    kind: z.literal('Profile correction'),
    field: z.enum(Object.keys(reviewFields) as (keyof typeof reviewFields)[]),
    value: text,
  }),
  z.strictObject({ kind: z.enum(['Pastoral contact', 'Lost card']) }),
])

export const registrationInput = z.strictObject({
  firstName: text.regex(/\p{L}/u),
  middleName: text.optional(),
  surname: text.regex(/\p{L}/u),
  phone,
  signature: text.regex(/\p{L}/u),
  adult: z.literal(true),
  consent: z.literal(true),
})

async function save(sql: Query, item: RecordBody) {
  await sql.run(
    'INSERT INTO portal_requests(id, member_id, status, created_at, data) VALUES (?,?,?,?,?)',
    [item.id, item.memberId ?? null, item.status, item.createdAt, JSON.stringify(item)],
  )
}

const metadata = () => ({
  id: randomUUID(),
  createdAt: new Date().toISOString(),
  status: 'Pending' as const,
})

export async function requestRegistration(sql: Query, body: unknown) {
  const details = registrationInput.parse(body)
  const [configured] = await sql.all("SELECT 1 FROM settings WHERE key_name='churchName' AND value<>''")
  ensure(configured, 'Registration is unavailable', 403)
  const item = { ...metadata(), kind: 'Registration' as const, details }
  await save(sql, item)
  await audit(
    sql,
    { id: 'public:registration', role: 'member', name: 'Registration form' },
    'Registration submitted',
    item.id,
  )
  return { received: true }
}

async function read(sql: Query, query: string, values: string[] = []) {
  const records = await sql.all<{ data: string }>(
    'SELECT data FROM portal_requests WHERE ' + query,
    values,
  )
  return records.map((row) => JSON.parse(row.data) as RecordBody)
}

export async function portalRequests(sql: Query, actor: User) {
  const admin = isAdmin(actor)
  ensure(admin || (actor.role === 'member' && actor.memberId), 'Not authorized', 403)
  const result = admin
    ? await read(sql, "status='Pending' ORDER BY created_at ASC")
    : await read(sql, 'member_id=? ORDER BY created_at DESC LIMIT 50', [actor.memberId!])
  if (admin && result.length) await audit(sql, actor, 'Portal requests viewed', String(result.length))
  return result.map(({ cardRevision, ...item }) => item)
}

export async function submitRequest(sql: Query, actor: User, body: unknown) {
  ensure(
    actor.role === 'member' && actor.memberId,
    'Only the linked member can submit this request.',
    403,
  )
  const memberId = actor.memberId
  const input = memberInput.parse(body)
  const { profile } = await lookupMember(sql, memberId)
  ensure(!departed(profile) && profile.status !== 'Visitor', 'Membership unavailable.', 403)
  const pending = await read(sql, "member_id=? AND status='Pending'", [memberId])
  ensure(
    !pending.some(
      (row) =>
        row.kind === input.kind &&
        (row.kind !== 'Profile correction' ||
          (input.kind === 'Profile correction' && row.field === input.field)),
    ),
    'A request is already waiting for review.',
    409,
  )
  const base = { ...metadata(), memberId }
  let item: RecordBody
  if (input.kind === 'Profile correction') {
    if (input.field === 'phone' || input.field === 'whatsapp') phone.parse(input.value)
    if (input.field === 'email') z.email().parse(input.value)
    if (input.field === 'firstName' || input.field === 'surname')
      text.regex(/\p{L}/u, 'Use a valid name').parse(input.value)
    const previous = profile[input.field]
    ensure(previous !== input.value, 'Enter a different value.')
    if (input.field === 'dob')
      ensure(
        z.iso.date().safeParse(input.value).success && input.value <= profile.registrationDate,
        'Enter a valid birth date on or before registration.',
      )
    item = { ...base, ...input, previous }
  } else {
    item = { ...base, ...input, ...(input.kind === 'Lost card' && { cardRevision: profile.qrHash }) }
  }
  await save(sql, item)
  await audit(sql, actor, 'Portal request submitted', item.id)
  return { received: true }
}

export async function decideRequest(sql: Query, actor: User, secret: string, id: string, body: unknown) {
  ensure(isAdmin(actor), 'Not authorized', 403)
  const { approve, verified } = z
    .strictObject({ approve: z.boolean(), verified: z.boolean() })
    .parse(body)
  ensure(!approve || verified, 'Verify the details first.')
  const [item] = await read(sql, "id=? AND status='Pending'", [id])
  ensure(item, 'This request has already been reviewed.', 409)
  let linked = item.memberId
  if (approve) {
    if (item.kind === 'Registration') {
      const { adult, ...details } = item.details
      const member = await saveMember(sql, actor, secret, {
        ...details,
        registrationType: 'New Member',
        status: 'New Member',
        registrationDate: lagosDay(),
        signedDate: lagosDay(Date.parse(item.createdAt)),
        contactConsent: false,
      })
      linked = member.id
    } else {
      ensure(linked, 'Member not found.', 404)
      const { profile } = await lookupMember(sql, linked)
      ensure(!departed(profile) && profile.status !== 'Visitor', 'This member is no longer active.', 409)
      if (item.kind === 'Profile correction') {
        ensure(item.value, 'Request is missing a correction.', 409)
        ensure(
          profile[item.field] === item.previous,
          'The field changed. Decline and ask for a fresh request.',
          409,
        )
        const { id, publicId, qrHash, attendanceExpectation, ...data } = profile
        await saveMember(
          sql,
          actor,
          secret,
          { ...data, [item.field]: item.value, reason: 'Reviewed portal request ' + item.id },
          linked,
        )
      } else if (item.kind === 'Lost card') {
        ensure(
          profile.qrHash && item.cardRevision === profile.qrHash,
          'This card was already replaced. Decline the outdated request.',
          409,
        )
        await card(sql, actor, secret, linked, true)
      }
    }
  }
  const status = approve ? 'Approved' : 'Declined'
  // After a decision the member needs only the request category and status.
  // Do not retain the proposed correction or unlinked applicant's details.
  if (!item.memberId) {
    await sql.run('DELETE FROM portal_requests WHERE id=?', [id])
  } else {
    const { createdAt, memberId, kind } = item
    const data = {
      id,
      createdAt,
      memberId,
      kind,
      status,
      ...(kind === 'Profile correction' && { field: item.field }),
    }
    await sql.run('UPDATE portal_requests SET status=?, data=? WHERE id=?', [
      status,
      JSON.stringify(data),
      id,
    ])
  }
  await audit(
    sql,
    actor,
    'Portal request ' + status.toLowerCase(),
    [id, linked].filter(Boolean).join(' · '),
  )
  return { status }
}
