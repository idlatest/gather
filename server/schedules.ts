import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Service, User } from '../shared/types'
import {
  changesOrder,
  conflicts,
  frequencies,
  maxAttendanceTarget,
  maxServices,
  occurrenceDates,
  sameSlot,
  subsequent,
} from '../shared/schedules'
import type { Query } from './database'
import { id, reason, text } from './members'
import { audit, ensure, isAdmin, lagosDay, rows } from './store'

const when = { date: z.iso.date(), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/) }
export const serviceInput = z
  .object({
    ...when,
    name: text,
    type: z.enum(['Sunday', 'Midweek', 'Special', 'Unit']),
    unit: text.optional(),
    attendanceTarget: z.number().int().min(1).max(maxAttendanceTarget).optional(),
  })
  .strict()
const start = serviceInput.extend({
  frequency: z.enum(frequencies),
  count: z.number().int().min(2).max(maxServices),
})
const expected = z
  .array(z.object({ id, ...when }).strict())
  .min(1)
  .max(maxServices)
const cancel = z.object({ scope: z.enum(['one', 'following']), expected, reason }).strict()
const move = z.object({ ...when, expected: expected.length(1), reason }).strict()
const changed = 'This schedule changed. Refresh and review the dates again.'
const services = (sql: Query) => rows<Service>(sql, 'SELECT data FROM events')
const detail = (event: Service) =>
  [event.name, event.unit, event.date, event.time + ' WAT', event.id].filter(Boolean).join(' · ')

// The write transaction belongs to the API operation. Validate the whole series before inserting.
export async function createSchedule(sql: Query, user: User, body: unknown) {
  ensure(isAdmin(user), 'Not authorized', 403)
  const { count, ...data } = start.parse(body)
  ensure(data.type === 'Unit' ? !!data.unit : !data.unit, 'Specify a unit only for unit services.')
  ensure(data.date >= lagosDay(), 'Recurring services must start today or later.')
  const dates = occurrenceDates(data.date, data.frequency, count)
  ensure(dates.length === count, 'Select a valid date range.')
  const existing = conflicts(await services(sql), data, dates)
  ensure(
    !existing.length,
    'An existing service conflicts on ' + existing[0] + '. No services were created.',
    409,
  )
  const seriesId = randomUUID()
  const events: Service[] = dates.map((date) => ({ ...data, date, id: randomUUID(), seriesId }))
  const values = events.flatMap((event) => [event.id, JSON.stringify(event)])
  const inserted = await sql.run(
    'INSERT INTO events (id,data) VALUES ' + events.map(() => '(?,?)').join(','),
    values,
  )
  ensure(inserted === count, 'Unable to save every service.', 409)
  await audit(
    sql,
    user,
    'Service series created',
    [
      data.name,
      data.unit,
      count + ' ' + data.frequency + ' services',
      data.date + ' to ' + dates.at(-1),
      data.time + ' WAT',
      data.attendanceTarget && 'Attendance target ' + data.attendanceTarget + ' per service',
      seriesId,
    ]
      .filter(Boolean)
      .join(' · '),
  )
  return { events }
}

// An event remains protected even after an attendance record was voided or a request resolved.
async function unused(sql: Query, events: Service[], reviewed: z.infer<typeof expected>) {
  ensure(
    events.length === reviewed.length &&
      events.every(({ id, date, time }, index) => {
        const current = reviewed[index]
        return id === current.id && date === current.date && time === current.time
      }),
    changed,
    409,
  )
  const ids = events.map((event) => event.id)
  const filter = ' IN (' + ids.map(() => '?').join(',') + ')'
  const [pending] = await sql.all(
    'SELECT 1 FROM checkin_stations WHERE pending>0 AND event_id' + filter + ' LIMIT 1',
    ids,
  )
  ensure(!pending, 'A station reports pending check-ins. Sync it before changing the schedule.', 409)
  for (const table of ['attendance', 'correction_requests', 'removals', 'receipts']) {
    const [linked] = await sql.all(
      'SELECT 1 FROM ' + table + ' WHERE event_id' + filter + ' LIMIT 1',
      ids,
    )
    ensure(!linked, 'A selected service has check-in or correction history. No changes were saved.', 409)
  }
  ensure(
    events.every((item) => item.date > lagosDay()),
    'Only future services after today can change.',
    409,
  )
  return { filter, ids }
}

export async function cancelSchedule(sql: Query, user: User, eventId: string, body: unknown) {
  ensure(isAdmin(user), 'Not authorized', 403)
  const request = cancel.parse(body)
  const all = await services(sql)
  const selected = all.find((event) => event.id === eventId)
  ensure(selected, 'Service not found', 404)
  ensure(request.scope === 'one' || selected.seriesId, 'This service does not repeat.')
  const targets = request.scope === 'one' ? [selected] : subsequent(all, selected)
  const { filter, ids } = await unused(sql, targets, request.expected)
  await sql.run('UPDATE checkin_stations SET event_id=NULL WHERE pending=0 AND event_id' + filter, ids)
  const removed = await sql.run('DELETE FROM events WHERE id' + filter, ids)
  ensure(removed === targets.length, changed, 409)
  for (const event of targets) {
    await audit(
      sql,
      user,
      'Service cancelled',
      [detail(event), event.seriesId, request.reason].filter(Boolean).join(' · '),
    )
  }
  return { cancelled: removed }
}

export async function reschedule(sql: Query, user: User, eventId: string, body: unknown) {
  ensure(isAdmin(user), 'Not authorized', 403)
  const { date, time, reason, expected } = move.parse(body)
  const all = await services(sql)
  const selected = all.find((event) => event.id === eventId)
  ensure(selected, 'Service not found', 404)
  ensure(selected.date !== date || selected.time !== time, 'Change the date or time first.')
  ensure(
    !changesOrder(all, selected, date),
    'Keep this date between its neighboring services in the series.',
    409,
  )
  const next = { ...selected, date, time }
  ensure(
    !all.some((event) => event.id !== eventId && sameSlot(event, next)),
    'This service is already scheduled at that time.',
    409,
  )
  await unused(sql, [selected], expected)
  ensure(date > lagosDay(), 'Choose a date after today.')
  const updated = await sql.run('UPDATE events SET data=? WHERE id=?', [
    JSON.stringify(next),
    selected.id,
  ])
  ensure(updated === 1, changed, 409)
  await audit(
    sql,
    user,
    'Service rescheduled',
    detail(selected) + ' → ' + date + ' ' + time + ' WAT · ' + reason,
  )
  return next
}
