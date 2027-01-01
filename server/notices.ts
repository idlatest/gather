import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { noticeLimit, noticeLifetime, type Notice } from '../shared/notices'
import type { User } from '../shared/types'
import { permitted } from './access-policy'
import type { Query } from './database'
import { setting } from './migrations'
import { audit, ensure, isAdmin, lagosDay } from './store'

const key = 'memberNotices'
const fields = z.object({
  title: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[^\x00-\x1f]+$/),
  body: z
    .string()
    .trim()
    .min(1)
    .max(800)
    .regex(/^[^\x00-\x08\x0b\x0c\x0e-\x1f]+$/),
  through: z.iso.date(),
})
const published = fields.extend({ id: z.uuid(), published: z.iso.date() }).strict()

async function active(sql: Query, day: string): Promise<Notice[]> {
  const raw = await setting(sql, key)
  if (!raw) return []
  return z
    .array(published)
    .max(noticeLimit)
    .parse(JSON.parse(raw))
    .filter((item) => item.through >= day)
}
export async function memberNotices(sql: Query, user: User, now = Date.now()) {
  if (
    (user.role === 'member' && user.memberId) ||
    (isAdmin(user) && (await permitted(sql, user.role, 'POST', 'messages')))
  )
    return active(sql, lagosDay(now))
  return undefined
}
async function persist(sql: Query, user: User, items: Notice[], action: string, id: string) {
  await sql.run(
    'INSERT INTO settings(key_name,value) VALUES(?,?) ON CONFLICT(key_name) DO UPDATE SET value=excluded.value',
    [key, JSON.stringify(items)],
  )
  await audit(sql, user, action, id)
  return { id }
}
async function authorized(sql: Query, user: User) {
  ensure(
    isAdmin(user) && (await permitted(sql, user.role, 'POST', 'messages')),
    'Only authorized administrators can change member notices.',
    403,
  )
}
export async function publishNotice(sql: Query, user: User, body: unknown, now = Date.now()) {
  await authorized(sql, user)
  const {
    title,
    body: text,
    through,
  } = fields
    .extend({ confirmed: z.literal(true) })
    .strict()
    .parse(body)
  const day = lagosDay(now)
  ensure(
    through >= day && through <= lagosDay(now + (noticeLifetime - 1) * 86400000),
    'Choose an expiry within the next ' + noticeLifetime + ' days, including today.',
  )
  const current = await active(sql, day)
  ensure(current.length < noticeLimit, 'Withdraw a notice to make space on the board.', 409)
  ensure(
    !current.some((item) => item.title === title && item.body === text),
    'This notice is already published.',
    409,
  )
  const notice = { id: randomUUID(), title, body: text, published: day, through }
  return persist(sql, user, [notice, ...current], 'Member notice published', notice.id)
}
export async function withdrawNotice(sql: Query, user: User, id: string, body: unknown) {
  await authorized(sql, user)
  z.object({ confirmed: z.literal(true) })
    .strict()
    .parse(body)
  const current = await active(sql, lagosDay())
  const remaining = current.filter((item) => item.id !== id)
  ensure(remaining.length < current.length, 'This notice has expired or was already withdrawn.', 409)
  return persist(sql, user, remaining, 'Member notice withdrawn', id)
}
