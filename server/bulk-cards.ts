import { z } from 'zod'
import { isRegistered, membershipId, nameWithMiddle } from '../shared/analytics'
import type { Branding, Member, User } from '../shared/types'
import type { Query } from './database'
import { qrToken } from './identity'
import { randomUUID } from 'node:crypto'
import { id, reason } from './members'
import { audit, ensure, isAdmin } from './store'

export async function cardPrintSchema(sql: Query) {
  await sql.run(`CREATE TABLE IF NOT EXISTS card_prints (
    member_id TEXT NOT NULL REFERENCES members(id), qr_hash TEXT NOT NULL,
    printed_at TEXT NOT NULL, user_id TEXT NOT NULL, previous INTEGER NOT NULL,
    PRIMARY KEY (member_id, qr_hash, printed_at))`)
}

// Keep the old ledger when a card is replaced, but only count a confirmation
// for the credential currently on the member's profile.
async function latestPrints(sql: Query, ids?: string[]) {
  const profile = sql.dialect === 'postgres' ? 'm.data::json' : 'm.data'
  const rows = await sql.all<{ member_id: string; printed_at: string }>(
    `SELECT c.member_id, MAX(c.printed_at) AS printed_at
     FROM card_prints c JOIN members m ON m.id=c.member_id
     WHERE m.retired=0 AND c.qr_hash=(${profile} ->> 'qrHash')
     ${ids ? 'AND c.member_id IN (' + ids.map(() => '?').join(',') + ')' : ''}
     GROUP BY c.member_id`,
    ids,
  )
  return Object.fromEntries(rows.map((row) => [row.member_id, row.printed_at]))
}

export async function cardPrintSnapshot(sql: Query, members: Member[]) {
  // Registration dates can be backdated or imported. A visitor becomes
  // eligible on conversion. Never manufacture midnight times for legacy data.
  const item = sql.dialect === 'postgres' ? 'data::json' : 'data'
  const stamps = await sql.all<{ member_id: string; added_at: string }>(
    `SELECT member_id, MIN(${item} ->> 'recordedAt') AS added_at FROM milestones
     WHERE ((${item} ->> 'kind')='Registration' AND (${item} ->> 'detail') NOT LIKE '% · Visitor')
        OR ((${item} ->> 'kind')='Status' AND (${item} ->> 'detail') LIKE 'Visitor → %')
     GROUP BY member_id`,
  )
  const current = new Set(members.filter(isRegistered).map((member) => member.id))
  const memberAddedAt: Record<string, string> = {}
  for (const { member_id, added_at } of stamps)
    if (added_at && current.has(member_id)) memberAddedAt[member_id] = added_at
  return { cardPrints: await latestPrints(sql), memberAddedAt }
}

type Row = { id: string; data: string; nonce: string; image?: string }

async function selectedMembers(sql: Query, ids: string[], photos = false) {
  ensure(new Set(ids).size === ids.length, 'Choose each member only once.')
  const rows = await sql.all<Row>(
    `SELECT m.id,m.data,m.nonce${photos ? ',p.image' : ''} FROM members m
     ${photos ? 'LEFT JOIN member_photos p ON p.member_id=m.id' : ''}
     WHERE m.retired=0 AND m.id IN (${ids.map(() => '?').join(',')})`,
    ids,
  )
  const byId = new Map(rows.map((row) => [row.id, row]))
  return ids.map((id) => {
    const row = byId.get(id)
    ensure(row, 'A selected profile is no longer available. Refresh the directory.', 409)
    const member = JSON.parse(row.data) as Member
    ensure(isRegistered(member), 'Choose current members only. Check ' + membershipId(member) + '.', 409)
    return { member, nonce: row.nonce, image: row.image }
  })
}

const printEntry = z
  .object({
    id,
    qrHash: z.string().regex(/^[0-9a-f]{64}$/),
    printedAt: z.iso.datetime().nullable(),
  })
  .strict()

function checkPrints(
  cards: z.infer<typeof printEntry>[],
  selected: { member: Member }[],
  printed: Record<string, string>,
  previous = false,
) {
  for (const [i, { member }] of selected.entries()) {
    const last = printed[member.id] ?? null
    ensure(
      cards[i].qrHash === member.qrHash && cards[i].printedAt === last && !(previous && last),
      'The card or its print status changed. Refresh the directory and review your selection.',
      409,
    )
  }
}

const preparation = z.union([
  z.object({ cards: z.array(printEntry).min(1).max(20) }).strict(),
  // Older clients use a single print status for the whole batch.
  z.object({ ids: z.array(id).min(1).max(20), unprintedOnly: z.boolean().optional() }).strict(),
])

// At most two A4 sheets per transaction to bound photo payloads and time under
// the write lock. Preparing a batch never issues or revokes credentials.
export async function batchCards(sql: Query, user: User, secret: string, body: unknown) {
  ensure(isAdmin(user), 'Not authorized', 403)
  const batch = preparation.parse(body)
  const ids = 'cards' in batch ? batch.cards.map((card) => card.id) : batch.ids
  const [setting] = await sql.all<{ value: string }>(
    "SELECT value FROM settings WHERE key_name='branding'",
  )
  const branding: Branding | undefined = setting && JSON.parse(setting.value)
  const selected = await selectedMembers(sql, ids, branding?.cardPhoto)
  if ('cards' in batch) {
    checkPrints(batch.cards, selected, await latestPrints(sql, ids))
  } else if (batch.unprintedOnly) {
    const printed = await latestPrints(sql, ids)
    ensure(
      !ids.some((id) => printed[id]),
      'A selected card was already printed. Refresh the directory.',
      409,
    )
  }
  const cards = selected.map(({ member, nonce, image }) => ({
    id: member.id,
    publicId: member.publicId,
    name: nameWithMiddle(member),
    token: qrToken(secret, nonce),
    ...(image && { photo: image }),
  }))
  await audit(sql, user, 'Membership cards prepared', ids.join(', '))
  return { cards, brandingRevision: branding?.revision ?? null }
}

const confirmation = z
  .object({
    cards: z.array(printEntry).min(1).max(300),
    previous: z.boolean().optional(),
    reason: reason.optional(),
  })
  .strict()

// The caller holds the database writer lock. Confirm the whole selection or
// nothing, even when another administrator printed or replaced a card.
export async function confirmCards(sql: Query, user: User, body: unknown) {
  ensure(isAdmin(user), 'Not authorized', 403)
  const { cards, previous, reason: why } = confirmation.parse(body)
  const ids = cards.map((card) => card.id)
  const selected = await selectedMembers(sql, ids)
  const printed = await latestPrints(sql, ids)
  checkPrints(cards, selected, printed, previous)
  const reprints = cards.filter((c) => c.printedAt)
  const timestamp = Math.max(Date.now(), ...Object.values(printed).map((last) => Date.parse(last) + 1))
  const printedAt = new Date(timestamp).toISOString()
  await sql.run(
    'INSERT INTO card_prints (member_id,qr_hash,printed_at,user_id,previous) VALUES ' +
      cards.map(() => '(?,?,?,?,?)').join(','),
    cards.flatMap(({ id, qrHash }) => [id, qrHash, printedAt, user.id, previous ? 1 : 0]),
  )
  if (reprints.length && why) {
    const entry = JSON.stringify({ status: 'Reprint reason', reason: why, at: printedAt, by: user.name })
    await sql.run(
      'INSERT INTO card_handoffs (id,member_id,qr_hash,logged_at,data) VALUES ' +
        reprints.map(() => '(?,?,?,?,?)').join(','),
      reprints.flatMap((c) => [randomUUID(), c.id, c.qrHash, printedAt, entry]),
    )
  }
  await audit(
    sql,
    user,
    previous ? 'Prior card printing recorded' : 'Membership cards printed',
    [ids.join(', '), reprints.length ? why : undefined].filter(Boolean).join(' · '),
  )
  return { printedAt }
}
