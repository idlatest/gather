import { z } from 'zod'
import type { CheckIn, Service, User } from '../shared/types'
import { difference, type Register, type RegisterReview } from '../shared/reconciliation'
import type { Query } from './database'
import { reason } from './members'
import { audit, ensure, isAdmin, lagosDay, rows } from './store'

const count = z.number().int().min(0).max(1_000_000)
const version = z.number().int().nonnegative()
const update = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('reconcile'),
    version,
    counts: z.strictObject({ physical: count, anonymous: count, unregisteredVisitors: count }),
  }),
  z.strictObject({
    action: z.literal('close'),
    version,
    qr: count,
    manual: count,
    checkedStations: z.literal(true),
    reason: reason.optional(),
  }),
  z.strictObject({ action: z.literal('reopen'), version, reason }),
])

async function getService(sql: Query, user: User, eventId: string) {
  ensure(isAdmin(user), 'Not authorized', 403)
  const [event] = await rows<Service>(sql, 'SELECT data FROM events WHERE id=?', [eventId])
  ensure(event, 'Service not found.', 404)
  ensure(event.date <= lagosDay(), 'A register cannot be reconciled before the service date.')
  return event
}

async function review(sql: Query, event: Service): Promise<RegisterReview> {
  const records = await rows<CheckIn>(sql, 'SELECT data FROM attendance WHERE event_id=? AND voided=0', [
    event.id,
  ])
  const qr = records.filter((r) => r.method === 'QR').length
  const requests = await sql.all(
    'SELECT id FROM correction_requests WHERE event_id=? AND resolution IS NULL',
    [event.id],
  )
  // Heartbeats report a browser-wide queue and only its most recently viewed
  // service. Include stations that contributed even after they switch services.
  const used = new Set(records.map((r) => r.stationId).filter(Boolean))
  const stations = await sql.all<{
    id: string
    event_id: string | null
    name: string
    pending: number
    last_seen: string
    paused: number
  }>('SELECT id,event_id,name,pending,last_seen,paused FROM checkin_stations ORDER BY LOWER(name)')
  return {
    status: event.register?.status ?? 'open',
    version: event.register?.version ?? 0,
    counts: event.register?.counts,
    updatedAt: event.register?.updatedAt,
    qr,
    manual: records.length - qr,
    corrections: requests.length,
    stations: stations
      .filter((r) => r.event_id === event.id || used.has(r.id))
      .map((r) => ({ name: r.name, pending: r.pending, lastSeen: r.last_seen, paused: !!r.paused })),
  }
}

export async function reviewRegister(sql: Query, user: User, eventId: string) {
  return review(sql, await getService(sql, user, eventId))
}

// The caller holds the same transaction lock as scans and corrections. Close
// only against the version and counts the administrator actually reviewed.
export async function updateRegister(sql: Query, user: User, eventId: string, body: unknown) {
  const event = await getService(sql, user, eventId)
  const input = update.parse(body)
  const current = await review(sql, event)
  ensure(input.version === current.version, 'The register changed. Refresh and review it again.', 409)
  const closed = current.status === 'closed'
  ensure(
    closed === (input.action === 'reopen'),
    closed ? 'Reopen this register before editing it.' : 'Only a closed register can be reopened.',
    409,
  )
  const counts = input.action === 'reconcile' ? input.counts : current.counts
  ensure(counts, 'Save the headcount before closing.', 409)
  ensure(
    counts.physical >= counts.anonymous + counts.unregisteredVisitors,
    'Additional people cannot exceed the physical headcount.',
  )
  const confirmed = current.qr + current.manual
  const gap = difference(counts, confirmed)
  if (input.action === 'close') {
    ensure(current.status === 'reconciliation', 'Save the headcount before closing.', 409)
    ensure(
      input.qr === current.qr && input.manual === current.manual,
      'Attendance changed. Refresh and review the totals again.',
      409,
    )
    ensure(!current.corrections, 'Review pending attendance corrections before closing.', 409)
    ensure(
      !current.stations.some((desk) => desk.pending),
      'Sync the pending station queues before closing.',
      409,
    )
    ensure(gap === 0 || input.reason, 'Explain the difference between the register and physical count.')
  }
  const register: Register = {
    status: input.action === 'close' ? 'closed' : 'reconciliation',
    version: current.version + 1,
    counts,
    updatedAt: new Date().toISOString(),
  }
  await sql.run('UPDATE events SET data=? WHERE id=?', [
    JSON.stringify({ ...event, register }),
    event.id,
  ])
  const action = { close: 'Register closed', reopen: 'Register reopened', reconcile: 'Headcount saved' }[
    input.action
  ]
  await audit(
    sql,
    user,
    action,
    [
      event.name,
      event.date,
      event.id,
      'v' + register.version,
      current.qr + ' QR',
      current.manual + ' manual',
      counts.physical + ' physical',
      counts.unregisteredVisitors + ' unregistered visitors',
      counts.anonymous + ' other anonymous',
      gap + ' difference',
      input.action === 'close' && 'Stations verified',
      input.action !== 'reconcile' && input.reason,
    ]
      .filter(Boolean)
      .join(' · '),
  )
  return { ...current, ...register }
}
