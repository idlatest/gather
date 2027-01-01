import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Member, User } from '../shared/types'
import type { Handoff } from '../shared/distribution'
import { isRegistered } from '../shared/analytics'
import { audit, ensure, isAdmin, lagosDay, lookupMember, rows } from './store'
import { card, id, reason } from './members'
import type { Query } from './database'

export async function operationsSchema(sql: Query) {
  await sql.run(`CREATE TABLE IF NOT EXISTS card_handoffs (
    id TEXT PRIMARY KEY, member_id TEXT NOT NULL REFERENCES members(id),
    qr_hash TEXT NOT NULL, printed_at TEXT, logged_at TEXT NOT NULL, data TEXT NOT NULL)`)
  await sql.run(
    'CREATE INDEX IF NOT EXISTS card_handoff_history ON card_handoffs(member_id,qr_hash,logged_at)',
  )
}

export async function distributionSnapshot(
  sql: Query,
  members: Member[],
  printed: Record<string, string>,
) {
  const lookup = new Map(members.map((m) => [m.id, m.qrHash]))
  const latest: Record<string, Handoff> = {}
  const list = await sql.all<{ member_id: string; qr_hash: string; printed_at: string; data: string }>(`
    SELECT member_id,qr_hash,printed_at,data FROM card_handoffs WHERE printed_at IS NOT NULL ORDER BY logged_at`)
  for (const row of list) {
    if (lookup.get(row.member_id) === row.qr_hash && printed[row.member_id] === row.printed_at)
      latest[row.member_id] = JSON.parse(row.data)
  }
  return latest
}

export async function distributionHistory(sql: Query, user: User, target: string) {
  ensure(isAdmin(user), 'Not authorized', 403)
  await lookupMember(sql, target)
  const events = await rows<Handoff>(
    sql,
    'SELECT data FROM card_handoffs WHERE member_id=? ORDER BY logged_at DESC LIMIT 100',
    [target],
  )
  const prints = await sql.all<{ printed_at: string; user_id: string; previous: number }>(
    'SELECT printed_at,user_id,previous FROM card_prints WHERE member_id=? ORDER BY printed_at DESC LIMIT 100',
    [target],
  )
  return [
    ...events,
    ...prints.map((p) => ({
      status: p.previous ? 'Prior print confirmed' : 'Printed',
      by: p.user_id,
      at: p.printed_at,
    })),
  ].sort((a, b) => b.at.localeCompare(a.at))
}

const movement = z
  .object({
    id,
    qrHash: z.string().regex(/^[0-9a-f]{64}$/),
    printedAt: z.iso.datetime().nullable(),
    previous: z.iso.datetime().nullable(),
    status: z.enum(['Ready for collection', 'Collected', 'Lost', 'Revoked']),
    reason: reason.optional(),
  })
  .strict()

export async function distribute(sql: Query, user: User, secret: string, body: unknown) {
  ensure(isAdmin(user), 'Not authorized', 403)
  const input = movement.parse(body)
  const { profile } = await lookupMember(sql, input.id)
  ensure(isRegistered(profile), 'Choose a current member.', 409)
  const [printed] = await sql.all<{ stamp: string | null }>(
    'SELECT MAX(printed_at) AS stamp FROM card_prints WHERE member_id=? AND qr_hash=?',
    [input.id, input.qrHash],
  )
  const [latest] = await sql.all<{ logged_at: string; data: string }>(
    'SELECT logged_at,data FROM card_handoffs WHERE member_id=? AND qr_hash=? AND printed_at=? ORDER BY logged_at DESC LIMIT 1',
    [input.id, input.qrHash, input.printedAt],
  )
  ensure(
    input.qrHash === profile.qrHash &&
      input.printedAt === printed.stamp &&
      (latest?.logged_at ?? null) === input.previous,
    'The card has changed. Refresh and review its history.',
    409,
  )
  const replace = input.status === 'Lost' || input.status === 'Revoked'
  if (replace) {
    ensure(input.reason, 'Explain why the credential is being withdrawn.')
    await card(sql, user, secret, input.id, true)
  } else {
    ensure(input.printedAt, 'Confirm printing before recording distribution.')
    const prior: Handoff | undefined = latest && JSON.parse(latest.data)
    ensure(
      prior?.status !== 'Collected' && prior?.status !== input.status,
      'This card is already at that stage.',
      409,
    )
  }
  const at = new Date(Math.max(Date.now(), latest ? Date.parse(latest.logged_at) + 1 : 0)).toISOString()
  const entry: Handoff = { status: input.status, by: user.name, at, reason: input.reason }
  await sql.run(
    'INSERT INTO card_handoffs(id,member_id,qr_hash,printed_at,logged_at,data) VALUES(?,?,?,?,?,?)',
    [randomUUID(), input.id, input.qrHash, input.printedAt, at, JSON.stringify(entry)],
  )
  await audit(
    sql,
    user,
    'Card ' + input.status.toLowerCase(),
    [input.id, input.reason].filter(Boolean).join(' · '),
  )
  return entry
}

export async function setExpectation(sql: Query, user: User, target: string, body: unknown) {
  ensure(isAdmin(user), 'Not authorized', 403)
  const input = z
    .object({
      mode: z.enum(['default', 'regular', 'flexible']),
      until: z.iso.date().optional(),
      profileVersion: z.number().int().positive().optional(),
    })
    .strict()
    .parse(body)
  const { profile } = await lookupMember(sql, target)
  ensure(
    isRegistered(profile) && profile.profileVersion === input.profileVersion,
    'Profile changed. Reopen this record.',
    409,
  )
  ensure(
    !input.until || (input.mode === 'flexible' && input.until >= lagosDay()),
    'Choose a future end date for flexible attendance.',
  )
  if (input.mode === 'default') delete profile.attendanceExpectation
  else
    profile.attendanceExpectation = {
      mode: input.mode,
      from:
        profile.attendanceExpectation?.mode === input.mode &&
        (!profile.attendanceExpectation.until || profile.attendanceExpectation.until >= lagosDay())
          ? profile.attendanceExpectation.from
          : lagosDay(),
      until: input.until,
    }
  profile.profileVersion = (profile.profileVersion ?? 0) + 1
  await sql.run('UPDATE members SET data=? WHERE id=?', [JSON.stringify(profile), target])
  await audit(
    sql,
    user,
    'Attendance expectation changed',
    [target, input.mode, input.until].filter(Boolean).join(' · '),
  )
  return { ok: true }
}

export async function logReportExport(sql: Query, user: User, body: unknown) {
  const { report, format, count } = z
    .object({
      report: z.string().regex(/^[A-Za-z ]{2,50}$/),
      format: z.enum(['CSV', 'Excel', 'Print', 'Text', 'JSON']),
      count: z.number().int().nonnegative(),
    })
    .strict()
    .parse(body)
  if (user.role === 'member')
    ensure(report === 'Member profile' && format === 'JSON' && count === 1, 'Not authorized', 403)
  await audit(
    sql,
    user,
    'Export requested',
    [report, format, count + ' records', user.role === 'leader' ? user.unit : undefined]
      .filter(Boolean)
      .join(' · '),
  )
  return { ok: true }
}
