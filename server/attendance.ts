import { acceptingDesk } from './stations'
import { serviceInput } from './schedules'
import { sameSlot } from '../shared/schedules'
import { departed } from '../shared/types'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Member, CheckIn, CorrectionRequest, User, Service, SyncResult } from '../shared/types'
import type { Query } from './database'
import { digest } from './identity'
import { id, reason, text } from './members'
import { audit, ensure, isAdmin, lagosDay, lookupMember, rows, saveAttendance } from './store'

const scan = z
  .object({
    id,
    memberId: id,
    eventId: id,
    method: z.enum(['Manual', 'QR']),
    at: z.iso.datetime({ offset: true }),
    station: text,
    stationId: z.uuid().optional(),
    token: z.string().max(256).optional(),
    qrHash: z.string().max(128).optional(),
  })
  .strict()
const batch = z.object({ userId: text, records: z.array(z.unknown()).min(1).max(100) }).strict()

export async function createEvent(sql: Query, user: User, body: unknown) {
  ensure(isAdmin(user), 'Not authorized', 403)
  const data = serviceInput.parse(body)
  ensure(data.type !== 'Unit' || data.unit, 'Specify a unit')
  const event = { ...data, id: randomUUID() }
  const all = await rows<Service>(sql, 'SELECT data FROM events')
  ensure(!all.some((e) => sameSlot(e, data)), 'A service with this name and time already exists', 409)
  await sql.run('INSERT INTO events (id,data) VALUES (?,?)', [event.id, JSON.stringify(event)])
  await audit(
    sql,
    user,
    'Service created',
    [event.name, event.date, event.attendanceTarget && 'Attendance target ' + event.attendanceTarget]
      .filter(Boolean)
      .join(' · '),
  )
  return event
}

async function saveRequest(sql: Query, user: User, request: CorrectionRequest) {
  const { id, memberId, eventId, action, reason, at } = request
  const inserted = await sql.run(
    'INSERT INTO correction_requests (id,member_id,event_id,kind,requested_at,data) VALUES (?,?,?,?,?,?) ON CONFLICT DO NOTHING',
    [id, memberId, eventId, action, at, JSON.stringify(request)],
  )
  if (!inserted && request.lateScan) {
    // Two offline desks or an existing manual request can describe one visit.
    const [pending] = await rows<CorrectionRequest>(
      sql,
      'SELECT data FROM correction_requests WHERE event_id=? AND member_id=? AND kind=? AND resolution IS NULL',
      [eventId, memberId, action],
    )
    ensure(pending, 'Unable to locate the pending check-in.', 409)
    if (!pending.lateScan)
      await sql.run('UPDATE correction_requests SET data=? WHERE id=?', [
        JSON.stringify({
          ...pending,
          lateScan: request.lateScan,
          reason: pending.reason + ' · ' + reason,
        }),
        pending.id,
      ])
    return
  }
  ensure(inserted === 1, 'A matching correction is already awaiting review', 409)
  await audit(sql, user, 'Correction requested', [action, memberId, eventId, reason, id].join(' · '))
}

async function recordScan(sql: Query, user: User, input: CheckIn): Promise<SyncResult> {
  const { token, qrHash, ...record } = input
  const { id, memberId, eventId } = record
  const [receipt] = await sql.all<{
    attendance_id: string | null
    error: string | null
    member_id: string
    event_id: string
  }>('SELECT event_id,member_id,attendance_id,error FROM receipts WHERE id=?', [id])
  if (receipt) {
    if (receipt.member_id !== memberId || receipt.event_id !== eventId) {
      return { id, status: 'rejected', reason: 'Check-in reference already used' }
    }
    if (receipt.error) return { id, status: 'rejected', reason: receipt.error }
    const [existing] = await rows<CheckIn>(sql, 'SELECT data FROM attendance WHERE id=? AND voided=0', [
      receipt.attendance_id!,
    ])
    if (existing && existing.memberId === memberId) return { id, status: 'duplicate', record: existing }
    return { id, status: 'rejected', reason: 'Attendance was corrected or merged' }
  }
  async function reject(message: string): Promise<SyncResult> {
    await sql.run('INSERT INTO receipts (id,member_id,event_id,error) VALUES (?,?,?,?)', [
      id,
      memberId,
      eventId,
      message,
    ])
    await audit(sql, user, 'Check-in rejected', [memberId, eventId, record.station, message].join(' · '))
    return { id, status: 'rejected', reason: message }
  }
  const [event] = await rows<Service>(sql, 'SELECT data FROM events WHERE id=?', [eventId])
  if (!event) return reject('Unknown service')
  const when = Date.parse(record.at)
  if (!Number.isFinite(when) || when > Date.now() + 300000 || lagosDay(when) !== event.date)
    return reject('Check-in must be on the service date in Lagos')
  const [member] = await rows<Member>(sql, 'SELECT data FROM members WHERE id=? AND retired=0', [
    memberId,
  ])
  if (!member || departed(member)) return reject('Member unavailable, transferred or exited')
  if (record.method === 'QR') {
    if (!token || digest(token) !== member.qrHash || (qrHash && qrHash !== member.qrHash))
      return reject('Invalid or revoked membership card')
  } else if (token || qrHash) return reject('Unexpected card details for a manual check-in')
  const [existing] = await rows<CheckIn>(
    sql,
    'SELECT data FROM attendance WHERE member_id=? AND event_id=? AND voided=0',
    [memberId, eventId],
  )
  if (!existing) {
    // A second device may still hold an unsynced check-in with a different ID.
    // Do not let that older observation silently undo a reviewed correction.
    const [removal] = await sql.all<{ removed_at: string }>(
      'SELECT removed_at FROM removals WHERE member_id=? AND event_id=?',
      [memberId, eventId],
    )
    if (removal && when <= Date.parse(removal.removed_at))
      return reject('Attendance was corrected after this scan')
    if ((await sql.all('SELECT id FROM attendance WHERE id=?', [id])).length)
      return reject('Check-in reference already used')
    if (event.register?.status === 'closed') {
      // A disconnected desk could not know about the closure. Store its validated
      // observation for approval, without credentials, before acknowledging sync.
      await saveRequest(sql, user, {
        id: randomUUID(),
        memberId,
        eventId,
        action: 'add',
        by: user.name,
        at: new Date().toISOString(),
        lateScan: record,
        reason: 'Late ' + record.method + ' check-in after register closure · ' + record.at,
      })
      return reject('Register closed. Check-in saved for administrator review.')
    }
    await saveAttendance(sql, record)
    await audit(sql, user, 'Check-in', [memberId, eventId, record.method, record.station].join(' · '))
  }
  await sql.run('INSERT INTO receipts (id,member_id,event_id,attendance_id) VALUES (?,?,?,?)', [
    id,
    memberId,
    eventId,
    existing?.id ?? id,
  ])
  return { id, status: existing ? 'duplicate' : 'accepted', record: existing ?? record }
}

export async function sync(sql: Query, user: User, body: unknown) {
  ensure(isAdmin(user) || user.role === 'attendance', 'Not authorized', 403)
  const { userId, records } = batch.parse(body)
  ensure(userId === user.id, 'Sign in with the account that collected these scans', 403)
  const results: SyncResult[] = []
  const names = new Map<string, string>()
  for (const item of records) {
    const parsed = scan.safeParse(item)
    if (!parsed.success) {
      const reference = z.object({ id }).safeParse(item)
      const key = reference.success ? reference.data.id : ''
      await audit(sql, user, 'Check-in rejected', 'Invalid check-in format · ' + key)
      results.push({ id: key, status: 'rejected', reason: 'Invalid check-in format' })
    } else {
      const deskId = parsed.data.stationId
      if (deskId) {
        if (!names.has(deskId)) names.set(deskId, (await acceptingDesk(sql, user, deskId)).name)
        parsed.data.station = names.get(deskId)!
      }
      results.push(await recordScan(sql, user, parsed.data))
    }
  }
  return { results }
}

async function pendingRequest(sql: Query, requestId: string) {
  const [request] = await rows<CorrectionRequest>(
    sql,
    'SELECT data FROM correction_requests WHERE id=? AND resolution IS NULL',
    [requestId],
  )
  ensure(request, 'Correction request has already been reviewed or does not exist', 409)
  return request
}

async function closeRequest(
  sql: Query,
  user: User,
  requestId: string,
  outcome: 'applied' | 'dismissed',
  reason: string,
) {
  const resolution = { at: new Date().toISOString(), by: user.id, outcome, reason }
  const closed = await sql.run(
    'UPDATE correction_requests SET resolution=? WHERE id=? AND resolution IS NULL',
    [JSON.stringify(resolution), requestId],
  )
  ensure(closed === 1, 'Correction request has already been reviewed', 409)
}

export async function dismissCorrection(sql: Query, user: User, requestId: string, body: unknown) {
  ensure(isAdmin(user), 'Not authorized', 403)
  const { reason: why } = z.object({ reason }).strict().parse(body)
  const request = await pendingRequest(sql, requestId)
  await closeRequest(sql, user, requestId, 'dismissed', why)
  await audit(
    sql,
    user,
    'Correction dismissed',
    [request.action, request.memberId, request.eventId, why, requestId].join(' · '),
  )
  return { dismissed: true }
}

export async function correct(sql: Query, user: User, body: unknown) {
  ensure(isAdmin(user) || user.role === 'attendance' || user.role === 'member', 'Not authorized', 403)
  const data = z
    .object({
      attendanceId: id.optional(),
      requestId: id.optional(),
      eventId: id,
      memberId: id,
      reason,
      action: z.enum(['add', 'remove']),
    })
    .strict()
    .parse(body)
  const { memberId, eventId, action, requestId } = data
  if (user.role === 'member') ensure(user.memberId === memberId && !requestId, 'Not authorized', 403)
  ensure(
    action === 'remove' || !data.attendanceId,
    'An added check-in cannot reference an existing record',
  )
  let lateScan: CheckIn | undefined
  if (requestId) {
    ensure(isAdmin(user), 'Not authorized', 403)
    const request = await pendingRequest(sql, requestId)
    lateScan = request.lateScan
    ensure(
      request.memberId === memberId &&
        request.eventId === eventId &&
        request.action === action &&
        request.attendanceId === data.attendanceId,
      'Details do not match the correction request',
      409,
    )
  }
  const { profile } = await lookupMember(sql, memberId)
  const [service] = await rows<Service>(sql, 'SELECT data FROM events WHERE id=?', [eventId])
  ensure(service, 'Service not found', 404)
  ensure(service.date <= lagosDay(), 'Cannot correct attendance before the service day')
  if (user.role === 'member' && action === 'add')
    ensure(
      service.date >= profile.registrationDate,
      'Ask an administrator to review attendance before registration.',
    )
  const [existing] = await rows<CheckIn>(
    sql,
    'SELECT data FROM attendance WHERE event_id=? AND member_id=? AND voided=0',
    [eventId, memberId],
  )
  if (action === 'add') ensure(!existing, 'Already checked in', 409)
  else
    ensure(
      existing && existing.id === data.attendanceId,
      'Attendance has changed. Refresh before correcting.',
      409,
    )
  const detail = [action, memberId, eventId, data.reason].join(' · ')
  if (!isAdmin(user) || (service.register?.status === 'closed' && !requestId)) {
    const request: CorrectionRequest = {
      id: randomUUID(),
      memberId,
      eventId,
      action,
      attendanceId: data.attendanceId,
      reason: data.reason,
      by: user.name,
      at: new Date().toISOString(),
    }
    await saveRequest(sql, user, request)
    return { requested: true }
  }
  const key = existing?.id ?? lateScan?.id ?? randomUUID()
  if (action === 'remove') {
    await sql.run('UPDATE attendance SET voided=1 WHERE id=?', [key])
    await sql.run(
      'INSERT INTO removals (member_id,event_id,removed_at) VALUES (?,?,?) ON CONFLICT(event_id,member_id) DO UPDATE SET removed_at=excluded.removed_at',
      [memberId, eventId, new Date().toISOString()],
    )
  } else if (lateScan) {
    await saveAttendance(sql, lateScan)
    await sql.run('UPDATE receipts SET attendance_id=?,error=NULL WHERE id=?', [key, key])
  } else {
    const time = Date.parse(service.date + 'T' + service.time + ':00+01:00')
    await saveAttendance(sql, {
      id: key,
      memberId,
      eventId,
      at: new Date(Math.min(time, Date.now())).toISOString(),
      station: 'Correction',
      method: 'Manual',
    })
  }
  if (requestId) await closeRequest(sql, user, requestId, 'applied', data.reason)
  if (service.register?.status === 'closed') {
    // A correction never opens the desk or silently enables later scans.
    service.register.version = (service.register.version ?? 0) + 1
    service.register.updatedAt = new Date().toISOString()
    await sql.run('UPDATE events SET data=? WHERE id=?', [JSON.stringify(service), eventId])
    await audit(
      sql,
      user,
      'Closed register amended',
      [eventId, 'v' + service.register.version, requestId, data.reason].join(' · '),
    )
  }
  await audit(sql, user, 'Attendance corrected', [detail, key, requestId].filter(Boolean).join(' · '))
  return { requested: false }
}
