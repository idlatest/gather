import type { Member } from '../shared/types'
import type { Channel, DeliveryState } from '../shared/messages'
import { permitted } from './access-policy'
import { getAccount } from './accounts'
import type { Database, Query } from './database'
import { isAdmin, lagosDay, rows } from './store'
import {
  destination,
  inAudience,
  renderMessage,
  scheduledAt,
  sharedDestinations,
  sign,
  targetSignature,
  type Gateway,
  type MessageConfig,
  type SavedBatch,
} from './messages'

type Delivery = { id: string; channel: Channel; to: string; text: string }
type Recipient = { id: string; member_id: string; signature: string }
type Result = { id: string; state: DeliveryState }

// Acquire a small group under the same lock used for consent edits, cancellations
// and account changes. Never wait for the gateway with the transaction open.
async function claim(sql: Query, config: MessageConfig, gateway: Gateway, now: number) {
  const stamp = new Date(now).toISOString()
  await sql.run(
    "UPDATE message_targets SET state='Uncertain',updated_at=? WHERE state='Sending' AND updated_at<?",
    [stamp, new Date(now - 300000).toISOString()],
  )
  const [batch] = await rows<SavedBatch>(
    sql,
    `SELECT data FROM message_batches b WHERE send_at<=?
    AND EXISTS(SELECT 1 FROM message_targets t WHERE t.batch_id=b.id AND t.state='Waiting')
    ORDER BY send_at, id LIMIT 1`,
    [stamp],
  )
  const outgoing: Delivery[] = []
  if (!batch) return outgoing
  const actor = (await getAccount(sql, batch.actorId))?.account
  const d = batch.draft
  if (
    !actor ||
    actor.disabled ||
    actor.mustChangePassword ||
    !isAdmin(actor) ||
    !(await permitted(sql, actor.role, 'POST', 'messages')) ||
    !batch.live ||
    batch.gateway !== sign(config, gateway.url) ||
    now - scheduledAt(d) > 7200000 ||
    d.date !== lagosDay(now) ||
    (await renderMessage(sql, d, now)) !== batch.body
  ) {
    await sql.run(
      "UPDATE message_targets SET state='Skipped',updated_at=? WHERE batch_id=? AND state='Waiting'",
      [stamp, batch.id],
    )
    return outgoing
  }
  const targets = await sql.all<Recipient>(
    "SELECT id,member_id,signature FROM message_targets WHERE batch_id=? AND state='Waiting' ORDER BY id LIMIT 12",
    [batch.id],
  )
  const members = await rows<Member>(sql, 'SELECT data FROM members WHERE retired=0')
  const indexed = new Map(members.map((m) => [m.id, m]))
  const shared = sharedDestinations(members)
  for (const target of targets) {
    const member = indexed.get(target.member_id)
    const dest =
      member && inAudience(member, d) && destination(member, lagosDay(now), d.kind === 'Visitor welcome')
    const ok =
      member &&
      dest &&
      typeof dest !== 'string' &&
      !shared.has(dest.key) &&
      target.signature === targetSignature(config, member, dest.to, dest.channel)
    const changed = await sql.run(
      "UPDATE message_targets SET state=?,updated_at=? WHERE id=? AND state='Waiting'",
      [ok ? 'Sending' : 'Skipped', stamp, target.id],
    )
    if (ok && changed)
      outgoing.push({ id: target.id, channel: dest.channel, to: dest.to, text: batch.body })
  }
  return outgoing
}

export async function dispatchMessages(
  db: Database,
  config: MessageConfig,
  now = Date.now(),
  transport: typeof fetch = fetch,
) {
  const gateway = config.gateway
  if (!gateway) return
  const outgoing = await db.transaction((sql) => claim(sql, config, gateway, now), true)
  if (!outgoing.length) return
  const results = await Promise.all(
    outgoing.map(async (delivery): Promise<Result> => {
      const { id } = delivery
      try {
        const response = await transport(gateway.url, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + gateway.token,
            'Idempotency-Key': id,
          },
          body: JSON.stringify(delivery),
        })
        void response.body?.cancel().catch(() => {})
        return { id, state: response.ok ? 'Accepted' : 'Failed' }
      } catch {
        // The provider may have processed this request. Do not retry blindly.
        return { id, state: 'Uncertain' }
      }
    }),
  )
  await db.transaction(async (sql) => {
    for (const { id, state } of results)
      await sql.run("UPDATE message_targets SET state=?,updated_at=? WHERE id=? AND state='Sending'", [
        state,
        new Date().toISOString(),
        id,
      ])
  }, true)
}

export function startDelivery(db: Database, config: MessageConfig) {
  let running: Promise<void> | undefined
  const timer = setInterval(() => {
    running ??= dispatchMessages(db, config)
      .catch(() => console.error('Message dispatch interrupted. Check the delivery history.'))
      .finally(() => {
        running = undefined
      })
  }, 5000)
  timer.unref()
  return async () => {
    clearInterval(timer)
    await running
  }
}
