import { hasUnit } from '../shared/organization'
import { createHmac, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { canContact } from '../shared/care'
import { normalizePhone } from '../shared/dedup'
import { departed, type Member, type Service, type User } from '../shared/types'
import {
  messageKinds,
  type Channel,
  type DeliveryState,
  type MessageDraft,
  type MessageBatch,
  type MessagePreview,
  type MessageStatus,
  type Exclusion,
  type Audience,
} from '../shared/messages'
import type { Query } from './database'
import { audit, ensure, isAdmin, lagosDay, rows } from './store'
import { id, text } from './members'
import type { Config } from './config'

export type Gateway = { url: string; token: string }
export type MessageConfig = { secret: string; gateway?: Gateway }

export function messageConfig(config: Config, env: NodeJS.ProcessEnv): MessageConfig {
  const url = env.GATHER_MESSAGE_URL,
    token = env.GATHER_MESSAGE_TOKEN
  if (!url && !token) return { secret: config.secret }
  if (
    !config.production ||
    !url ||
    !token ||
    token.length < 32 ||
    /\s|replace_with_/.test(token) ||
    [config.secret, config.setupCode, env.GATHER_DB_PASSWORD, env.GATHER_REDIS_PASSWORD].includes(
      token,
    ) ||
    !URL.canParse(url)
  )
    throw Error('Use a separate messaging token and HTTPS gateway only in production.')
  const address = new URL(url)
  if (address.protocol !== 'https:' || address.username || address.password || /[?#\s]/.test(url))
    throw Error('GATHER_MESSAGE_URL requires HTTPS without credentials, query or fragment.')
  return { secret: config.secret, gateway: { url: address.href, token } }
}

export async function messageSchema(sql: Query) {
  await sql.run(
    'CREATE TABLE IF NOT EXISTS message_batches (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, send_at TEXT NOT NULL, signature TEXT NOT NULL UNIQUE, data TEXT NOT NULL)',
  )
  await sql.run(
    'CREATE TABLE IF NOT EXISTS message_targets (id TEXT PRIMARY KEY, batch_id TEXT NOT NULL REFERENCES message_batches(id), member_id TEXT NOT NULL REFERENCES members(id), signature TEXT NOT NULL, state TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(batch_id,member_id))',
  )
  await sql.run('CREATE INDEX IF NOT EXISTS message_queue ON message_targets(state,batch_id)')
  await sql.run('CREATE INDEX IF NOT EXISTS message_schedule ON message_batches(send_at)')
}
export const scheduledAt = (d: Pick<MessageDraft, 'date' | 'time'>) =>
  Date.parse(d.date + 'T' + d.time + ':00+01:00')
const draft = z.strictObject({
  date: z.iso.date(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  kind: z.enum(messageKinds),
  text: z.string().trim().min(1).max(480),
  department: text.optional(),
  serviceId: id.optional(),
})
const approve = z.strictObject({
  draft,
  ticket: z.string().length(64),
  live: z.boolean(),
  confirmed: z.literal(true),
})
export type SavedBatch = Omit<MessageBatch, 'counts'> & { actorId: string; gateway: string }
export const sign = (config: MessageConfig, values: unknown) =>
  createHmac('sha256', config.secret)
    .update('gather:messages:v1:')
    .update(JSON.stringify(values))
    .digest('hex')

export function inAudience(member: Member, d: MessageDraft) {
  if (d.department && !hasUnit(member, 'department', d.department)) return false
  if (d.kind !== 'Birthday') return true
  if (!member.dob) return false
  const day = member.dob.slice(5)
  return (
    day === d.date.slice(5) ||
    (day === '02-29' &&
      d.date.endsWith('-02-28') &&
      new Date(d.date.slice(0, 4) + '-02-29').getUTCMonth() !== 1)
  )
}
export function destination(
  member: Member,
  today: string,
): Exclusion | { channel: Channel; to: string; key: string } {
  if (member.status === 'Visitor' || member.status === 'On Leave' || departed(member))
    return 'Inactive or visitor'
  if (!member.consent || !member.contactConsent) return 'No permission'
  if (!member.dob || !canContact(member, today)) return 'Age unverified or under 18'
  const channel = member.preferredChannel
  if (channel === 'Email' && member.email && z.email().safeParse(member.email).success)
    return { channel, to: member.email, key: member.email.toLowerCase() }
  const number = channel === 'SMS' ? member.phone : member.whatsapp
  if (
    (channel === 'SMS' || channel === 'WhatsApp') &&
    number &&
    /^\+?[0-9 ()-]+$/.test(number) &&
    /^\d{7,15}$/.test(number.replace(/\D/g, ''))
  )
    return { channel, to: number.replace(/[ ()-]/g, ''), key: normalizePhone(number) }
  return 'Missing preferred destination'
}
export async function renderMessage(sql: Query, d: MessageDraft, now = scheduledAt(d)) {
  if (d.kind !== 'Service reminder') return d.serviceId ? undefined : d.text
  if (!d.serviceId) return
  const [event] = await rows<Service>(sql, 'SELECT data FROM events WHERE id=?', [d.serviceId])
  if (!event || scheduledAt(event) <= Math.max(now, scheduledAt(d))) return
  return event.name + ' · ' + event.date + ' ' + event.time + ' WAT\n' + d.text
}
export function targetSignature(config: MessageConfig, m: Member, to: string, channel: Channel) {
  return sign(config, [m.id, m.profileVersion ?? 0, m.firstName, m.surname, m.dob, channel, to])
}

// A shared family contact is ambiguous even when the second profile has opted out.
export function sharedDestinations(members: Member[]) {
  const seen = new Set<string>()
  const shared = new Set<string>()
  for (const m of members) {
    const contacts = new Set([
      m.email?.trim().toLowerCase(),
      ...[m.phone, m.altPhone, m.whatsapp].map((phone) => normalizePhone(phone ?? '')),
    ])
    for (const key of contacts) {
      if (!key) continue
      if (seen.has(key)) shared.add(key)
      seen.add(key)
    }
  }
  return shared
}

async function prepare(sql: Query, user: User, config: MessageConfig, d: MessageDraft, now: number) {
  ensure(isAdmin(user), 'Not authorized', 403)
  const time = scheduledAt(d)
  ensure(time > now && time <= now + 90 * 86400000, 'Choose a future time in the next 90 days.')
  const body = await renderMessage(sql, d)
  ensure(body, 'Choose a service that starts after the scheduled message.')
  const audience: Audience = {
    total: 0,
    channels: { Email: 0, SMS: 0, WhatsApp: 0 },
    excluded: {
      'No permission': 0,
      'Age unverified or under 18': 0,
      'Inactive or visitor': 0,
      'Missing preferred destination': 0,
      'Shared destination': 0,
    },
  }
  const members = await rows<Member>(sql, 'SELECT data FROM members WHERE retired=0 ORDER BY id')
  const today = lagosDay(now)
  const contacts = members.map((m) => ({ m, dest: destination(m, today) }))
  const shared = sharedDestinations(members)
  const targets = []
  for (const { m, dest } of contacts) {
    if (!inAudience(m, d)) continue
    if (typeof dest === 'string') {
      audience.excluded[dest]++
      continue
    }
    if (shared.has(dest.key)) {
      audience.excluded['Shared destination']++
      continue
    }
    audience.total++
    audience.channels[dest.channel]++
    targets.push({
      id: m.id,
      channel: dest.channel,
      signature: targetSignature(config, m, dest.to, dest.channel),
    })
  }
  const gateway = config.gateway?.url ?? ''
  const ticket = sign(config, [user.id, gateway, d, body, targets, audience])
  const preview: MessagePreview = {
    ticket,
    live: !!config.gateway,
    body,
    audience,
    recipients: targets.map(({ id, channel }) => ({ id, channel })),
  }
  return { preview, targets }
}
export async function previewMessages(
  sql: Query,
  user: User,
  config: MessageConfig,
  body: unknown,
  now = Date.now(),
) {
  return (await prepare(sql, user, config, draft.parse(body), now)).preview
}
export async function scheduleMessages(
  sql: Query,
  user: User,
  config: MessageConfig,
  body: unknown,
  now = Date.now(),
) {
  const input = approve.parse(body)
  const d = input.draft
  ensure(!input.live || !!config.gateway, 'Live delivery is disabled.', 403)
  const { preview, targets } = await prepare(sql, user, config, d, now)
  ensure(
    input.ticket === preview.ticket,
    'The audience, gateway or message changed. Preview it again.',
    409,
  )
  ensure(targets.length, 'No eligible recipients.')
  const batch: SavedBatch = {
    id: randomUUID(),
    draft: d,
    createdAt: new Date(now).toISOString(),
    author: user.name,
    actorId: user.id,
    live: input.live,
    gateway: input.live ? sign(config, config.gateway!.url) : '',
    audience: preview.audience,
    body: preview.body,
  }
  const signature = sign(config, [input.live, d])
  const inserted = await sql.run(
    'INSERT INTO message_batches (id,created_at,send_at,signature,data) VALUES (?,?,?,?,?) ON CONFLICT(signature) DO NOTHING',
    [
      batch.id,
      batch.createdAt,
      new Date(scheduledAt(d)).toISOString(),
      signature,
      JSON.stringify(batch),
    ],
  )
  ensure(inserted, 'This message is already recorded for this time.', 409)
  if (batch.live) {
    for (let offset = 0; offset < targets.length; offset += 150) {
      const group = targets.slice(offset, offset + 150)
      await sql.run(
        'INSERT INTO message_targets (id,batch_id,member_id,signature,state,updated_at) VALUES ' +
          group.map(() => '(?,?,?,?,?,?)').join(','),
        group.flatMap((target) => [
          randomUUID(),
          batch.id,
          target.id,
          target.signature,
          'Waiting',
          batch.createdAt,
        ]),
      )
    }
  }
  await audit(
    sql,
    user,
    batch.live ? 'Message scheduled' : 'Message rehearsed',
    batch.id + ' · ' + targets.length + ' recipients',
  )
  return { id: batch.id, live: batch.live }
}
export async function listMessages(
  sql: Query,
  user: User,
  config: MessageConfig,
): Promise<MessageStatus> {
  ensure(isAdmin(user), 'Not authorized', 403)
  // Always expose pending work so older messages can still be cancelled.
  const visible = `WITH visible(id) AS (
    SELECT id FROM (SELECT id FROM message_batches ORDER BY created_at DESC,id LIMIT 100) recent
    UNION SELECT batch_id FROM message_targets WHERE state IN ('Waiting','Sending')
  )`
  const saved = await rows<SavedBatch>(
    sql,
    visible +
      ' SELECT data FROM message_batches WHERE id IN (SELECT id FROM visible) ORDER BY created_at DESC,id',
  )
  const batches: MessageBatch[] = saved.map(({ actorId, gateway, ...item }) => ({
    ...item,
    counts: { Waiting: 0, Sending: 0, Accepted: 0, Skipped: 0, Cancelled: 0, Failed: 0, Uncertain: 0 },
  }))
  const indexed = new Map(batches.map((b) => [b.id, b]))
  const counts = await sql.all<{ batch_id: string; state: DeliveryState; n: string | number }>(
    visible +
      ' SELECT batch_id,state,COUNT(*) AS n FROM message_targets WHERE batch_id IN (SELECT id FROM visible) GROUP BY batch_id,state',
  )
  for (const row of counts) indexed.get(row.batch_id)!.counts[row.state] = Number(row.n)
  return { enabled: !!config.gateway, batches }
}

export async function messageIssues(sql: Query, user: User, batchId: string) {
  ensure(isAdmin(user), 'Not authorized', 403)
  return sql.all<{ id: string; state: 'Failed' | 'Uncertain' }>(
    "SELECT id,state FROM message_targets WHERE batch_id=? AND state IN ('Failed','Uncertain') ORDER BY state,id",
    [batchId],
  )
}

export async function cancelMessages(sql: Query, user: User, batchId: string) {
  ensure(isAdmin(user), 'Not authorized', 403)
  const cancelled = await sql.run(
    "UPDATE message_targets SET state='Cancelled',updated_at=? WHERE batch_id=? AND state='Waiting'",
    [new Date().toISOString(), batchId],
  )
  ensure(cancelled, 'No waiting deliveries remain.', 409)
  await audit(sql, user, 'Scheduled message cancelled', batchId + ' · ' + cancelled)
  return { cancelled }
}
