import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  historyLimit,
  historyTime,
  recordedImport,
  scheduledImport,
  type HistoryResult,
} from '../shared/history-import'
import type { Audit, CheckIn, Member, Service, User } from '../shared/types'
import type { Query } from './database'
import { id, text } from './members'
import { setting } from './migrations'
import { ensure, isAdmin, lagosDay, rows } from './store'

const request = z.strictObject({
  workspaceId: id,
  userId: text,
  mode: z.enum(['preview', 'commit']),
  items: z
    .array(
      z.strictObject({
        row: z.number().int().min(2).max(1_000_000),
        memberId: id,
        version: z.number().int().nonnegative(),
        eventId: id,
        date: z.iso.date(),
        time: z.string().regex(historyTime),
        service: text,
        checkIn: z.string().regex(historyTime).optional(),
        present: z.literal(true),
      }),
    )
    .min(1)
    .max(historyLimit),
})

type Slot = {
  member_id: string
  event_id: string
  attendance: string | null
  removed_at: string | null
  request_id: string | null
}

const key = (member: string, service: string) => member + '|' + service

// The API holds the writer lock across all checks, inserts and audit entries.
// A later commit must pass the same checks again, regardless of the preview.
export async function importHistory(sql: Query, user: User, body: unknown) {
  ensure(isAdmin(user), 'Not authorized', 403)
  const { mode, items, workspaceId, userId } = request.parse(body)
  ensure(
    user.id === userId && (await setting(sql, 'workspaceId')) === workspaceId,
    'The account or workspace changed. Reopen the import.',
    409,
  )
  ensure(new Set(items.map((i) => i.row)).size === items.length, 'Repeated source row.')
  ensure(
    new Set(items.map((i) => key(i.memberId, i.eventId))).size === items.length,
    'Repeated member and service.',
  )

  const memberIds = [...new Set(items.map((i) => i.memberId))]
  const eventIds = [...new Set(items.map((i) => i.eventId))]
  const marks = (ids: string[]) => ids.map(() => '?').join(',')
  const people = await rows<Member>(
    sql,
    'SELECT data FROM members WHERE retired=0 AND id IN (' + marks(memberIds) + ')',
    memberIds,
  )
  const events = await rows<Service>(
    sql,
    'SELECT data FROM events WHERE id IN (' + marks(eventIds) + ')',
    eventIds,
  )
  const members = new Map(people.map((m) => [m.id, m]))
  const services = new Map(events.map((s) => [s.id, s]))
  const slots = await sql.all<Slot>(
    `WITH selected(member_id,event_id) AS (VALUES ${items.map(() => '(?,?)').join(',')})
    SELECT s.member_id,s.event_id,a.data AS attendance,r.removed_at,c.id AS request_id
      FROM selected s
      LEFT JOIN attendance a ON a.member_id=s.member_id AND a.event_id=s.event_id AND a.voided=0
      LEFT JOIN removals r ON r.member_id=s.member_id AND r.event_id=s.event_id
      LEFT JOIN correction_requests c ON c.member_id=s.member_id AND c.event_id=s.event_id AND c.resolution IS NULL`,
    items.flatMap((i) => [i.memberId, i.eventId]),
  )
  const bySlot = new Map(slots.map((s) => [key(s.member_id, s.event_id), s]))
  const today = lagosDay()
  const results = items.map<HistoryResult>(
    ({ row, memberId, version, eventId, service, date, time }) => {
      const m = members.get(memberId)
      const event = services.get(eventId)
      const slot = bySlot.get(key(memberId, eventId))!
      const blocked = (detail: string): HistoryResult => ({ row, status: 'Blocked', detail })
      if (!m || (m.profileVersion ?? 0) !== version) return blocked('Profile unavailable or changed.')
      if (!event || event.date !== date || event.time !== time || event.name !== service)
        return blocked('Service unavailable or changed.')
      if (date >= today) return blocked('Only past service dates can be imported.')
      if (slot.request_id) return blocked('Review the pending attendance correction first.')
      if (slot.attendance) {
        const { id, station } = JSON.parse(slot.attendance) as CheckIn
        return {
          row,
          status: 'Existing',
          detail: 'Attendance already recorded. Source time ignored.',
          attendanceId: id,
          timeSource:
            station === scheduledImport
              ? 'Scheduled time'
              : station === recordedImport
                ? 'Recorded time'
                : undefined,
        }
      }
      if (slot.removed_at) return blocked('Previously removed. Use attendance corrections.')
      if (event.register?.status === 'closed')
        return blocked('Closed register. Request an attendance correction.')
      return { row, status: 'Ready' }
    },
  )
  if (mode === 'preview') return { results }
  const blocked = results.find((r) => r.status === 'Blocked')
  ensure(
    !blocked,
    'Row ' + blocked?.row + ' · ' + blocked?.detail + ' No changes saved. Review again.',
    409,
  )
  const batch = randomUUID()
  // Keep the number of PostgreSQL calls constant while holding the writer lock.
  const visits: CheckIn[] = []
  const audits: Audit[] = []
  for (const [index, item] of items.entries()) {
    const result = results[index]
    if (result.status !== 'Ready') continue
    const attendanceId = randomUUID()
    const { memberId, eventId, date, time, checkIn } = item
    const at = new Date(date + 'T' + (checkIn ?? time) + ':00+01:00').toISOString()
    visits.push({
      id: attendanceId,
      memberId,
      eventId,
      method: 'Manual',
      at,
      station: checkIn ? recordedImport : scheduledImport,
    })
    audits.push({
      at: new Date().toISOString(),
      by: user.name,
      action: 'Attendance imported',
      detail: [
        batch,
        'row ' + item.row,
        attendanceId,
        memberId,
        eventId,
        checkIn ? 'recorded time' : 'scheduled time',
      ].join(' · '),
    })
    result.status = 'Imported'
    result.attendanceId = attendanceId
    result.timeSource = checkIn ? 'Recorded time' : 'Scheduled time'
  }
  if (visits.length) {
    const values = visits.map(() => '(?,?,?,?)').join(',')
    const saved = await sql.run(
      'INSERT INTO attendance (id,event_id,member_id,data) VALUES ' + values,
      visits.flatMap((r) => [r.id, r.eventId, r.memberId, JSON.stringify(r)]),
    )
    const logged = await sql.run(
      'INSERT INTO audit (id,logged_at,user_id,data) VALUES ' + values,
      audits.flatMap((a) => [randomUUID(), a.at, user.id, JSON.stringify(a)]),
    )
    ensure(saved === visits.length && logged === visits.length, 'Could not import the full batch.', 409)
  }
  return { results }
}
