import { z } from 'zod'
import { membershipId } from '../shared/analytics'
import { departed, type Branding, type Member, type User } from '../shared/types'
import type { Query } from './database'
import { qrToken } from './identity'
import { id } from './members'
import { audit, ensure, isAdmin } from './store'

type Row = { id: string; data: string; nonce: string; image?: string }

// At most two A4 sheets per transaction to bound photo payloads and time under
// the write lock. Preparing a batch never issues or revokes credentials.
export async function batchCards(sql: Query, user: User, secret: string, body: unknown) {
  ensure(isAdmin(user), 'Not authorized', 403)
  const { ids } = z
    .object({ ids: z.array(id).min(1).max(20) })
    .strict()
    .parse(body)
  ensure(new Set(ids).size === ids.length, 'Choose each member only once.')
  const [setting] = await sql.all<{ value: string }>(
    "SELECT value FROM settings WHERE key_name='branding'",
  )
  const branding: Branding | undefined = setting && JSON.parse(setting.value)
  const photos = branding?.cardPhoto
  const rows = await sql.all<Row>(
    `SELECT m.id,m.data,m.nonce${photos ? ',p.image' : ''} FROM members m
     ${photos ? 'LEFT JOIN member_photos p ON p.member_id=m.id' : ''}
     WHERE m.retired=0 AND m.id IN (${ids.map(() => '?').join(',')})`,
    ids,
  )
  const byId = new Map(rows.map((row) => [row.id, row]))
  const cards = ids.map((id) => {
    const row = byId.get(id)
    ensure(row, 'A selected profile is no longer available. Refresh the directory.', 409)
    const member = JSON.parse(row.data) as Member
    ensure(
      member.status !== 'Visitor' && !departed(member),
      'Choose current members only. Check ' + membershipId(member) + '.',
      409,
    )
    return {
      id,
      publicId: member.publicId,
      name: member.firstName + ' ' + member.surname,
      token: qrToken(secret, row.nonce),
      ...(row.image && { photo: row.image }),
    }
  })
  await audit(sql, user, 'Membership cards prepared', ids.join(', '))
  return { cards, brandingRevision: branding?.revision ?? null }
}
