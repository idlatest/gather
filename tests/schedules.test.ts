import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { createApp } from '../server/app'
import { createEvent } from '../server/attendance'
import { openDatabase, type Query } from '../server/database'
import { cancelSchedule, createSchedule, reschedule } from '../server/schedules'
import { stationSchema } from '../server/stations'
import { lagosDay, rows, schema } from '../server/store'
import { occurrenceDates, sameSlot, snapshot } from '../shared/schedules'
import type { Audit, Bootstrap, Service, User } from '../shared/types'
import {
  recordCheckIn,
  restoreStation,
  saveStation,
  stationOwner,
  syncStation,
} from '../src/lib/offline'

const admin: User = { id: 'admin', role: 'admin', name: 'Scheduler' }
const desk: User = { id: 'desk', role: 'attendance', name: 'Operator' }
const date = (offset: number) => lagosDay(Date.now() + offset * 86400000)
const base = { name: 'Youth Worship', type: 'Sunday', time: '09:00' }
const series = { ...base, date: date(5), frequency: 'weekly', count: 4 }
const reason = 'Venue unavailable'
const cancel = (events: Service[]) => ({ scope: 'following', expected: snapshot(events), reason })
const move = (event: Service, date: string) => ({
  date,
  time: '10:30',
  expected: snapshot([event]),
  reason,
})
async function fixture(t: TestContext) {
  const db = await openDatabase(undefined, ':memory:')
  t.after(() => db.close())
  const write = <T>(fn: (sql: Query) => Promise<T>) => db.transaction(fn, true)
  await write(async (sql) => {
    await schema(sql)
    await stationSchema(sql)
  })
  return {
    write,
    create: (body: object = series) => write((sql) => createSchedule(sql, admin, body)),
    events: () => db.transaction((sql) => rows<Service>(sql, 'SELECT data FROM events')),
    audit: () => db.transaction((sql) => rows<Audit>(sql, 'SELECT data FROM audit')),
  }
}

test('date expansion includes the start day, respects leap years, and restores the original day after short months', () => {
  assert.deepEqual(occurrenceDates('2028-01-31', 'monthly', 5), [
    '2028-01-31',
    '2028-02-29',
    '2028-03-31',
    '2028-04-30',
    '2028-05-31',
  ])
  assert.deepEqual(occurrenceDates('2026-12-30', 'monthly', 4), [
    '2026-12-30',
    '2027-01-30',
    '2027-02-28',
    '2027-03-30',
  ])
  assert.deepEqual(occurrenceDates('2028-02-22', 'weekly', 3), [
    '2028-02-22',
    '2028-02-29',
    '2028-03-07',
  ])
  assert.deepEqual(occurrenceDates('2026-12-31', 'fortnightly', 3), [
    '2026-12-31',
    '2027-01-14',
    '2027-01-28',
  ])
  assert.equal(occurrenceDates('2027-01-01', 'weekly', 52).length, 52)
  for (const n of [0, 1, 2.5, 53, Infinity])
    assert.deepEqual(occurrenceDates('2027-01-01', 'weekly', n), [])
  for (const day of ['2027-02-29', '9999-12-31', ''])
    assert.deepEqual(occurrenceDates(day, 'monthly', 2), [])
  assert(sameSlot({ ...series, unit: 'Choir' }, { ...series, name: ' YOUTH   WORSHIP ', unit: 'choir' }))
  assert(!sameSlot({ ...series, unit: 'Choir' }, { ...series, unit: 'Music' }))
})

test('optional attendance targets are validated for single services and every occurrence', async (t) => {
  const { write, create, events, audit } = await fixture(t)
  for (const attendanceTarget of [0, -1, 12.5, '60', null, 1_000_001]) {
    await assert.rejects(create({ ...series, attendanceTarget }))
    await assert.rejects(
      write((sql) => createEvent(sql, admin, { ...base, date: date(1), attendanceTarget })),
    )
  }
  assert.equal((await events()).length, 0)
  const single = await write((sql) =>
    createEvent(sql, admin, { ...base, date: date(1), attendanceTarget: 1 }),
  )
  assert.equal(single.attendanceTarget, 1)
  const { events: list } = await create({ ...series, attendanceTarget: 1_000_000 })
  assert(list.every((s) => s.attendanceTarget === 1_000_000))
  const moved = await write((sql) => reschedule(sql, admin, list[0].id, move(list[0], date(7))))
  assert.equal(moved.attendanceTarget, 1_000_000)
  assert.equal((await events()).find((s) => s.id === moved.id)?.attendanceTarget, 1_000_000)
  assert.equal((await audit()).filter((a) => a.detail.includes('Attendance target')).length, 2)
})

test('scheduling is atomic across duplicates, racing submissions and an interrupted audit', async (t) => {
  const { write, events, create, audit } = await fixture(t)
  await assert.rejects(
    write((sql) => createSchedule(sql, desk, series)),
    { code: 403 },
  )
  for (const patch of [
    { count: 1 },
    { count: 53 },
    { date: date(-1) },
    { type: 'Unit' },
    { unit: 'Unscoped' },
    { frequency: 'daily' },
    { seriesId: 'supplied-id' },
  ])
    await assert.rejects(create({ ...series, ...patch }))
  await write((sql) => createEvent(sql, admin, { ...base, name: 'YOUTH   worship', date: date(19) }))
  await assert.rejects(create(), { code: 409 })
  assert.equal((await events()).length, 1)
  const unit = { ...series, type: 'Unit', unit: 'Choir' }
  const attempts = await Promise.allSettled([create(unit), create(unit)])
  assert.equal(attempts.filter((a) => a.status === 'fulfilled').length, 1)
  const { events: second } = await create({ ...unit, unit: 'Music' })
  assert.equal(second.length, 4)
  assert.equal(new Set(second.map((item) => item.id)).size, 4)
  assert.equal(new Set(second.map((item) => item.seriesId)).size, 1)
  assert(
    second.every((event) => event.seriesId && event.frequency === 'weekly' && event.time === '09:00'),
  )
  await assert.rejects(
    write((sql) => createEvent(sql, admin, { ...base, date: date(5), type: 'Unit', unit: 'MUSIC' })),
    { code: 409 },
  )
  await write((sql) =>
    sql.run(
      "CREATE TRIGGER fail_audit BEFORE INSERT ON audit BEGIN SELECT RAISE(ABORT, 'test audit failure'); END",
    ),
  )
  await assert.rejects(create({ ...series, time: '13:00' }), /test audit failure/)
  await assert.rejects(
    write((sql) => cancelSchedule(sql, admin, second[0].id, cancel(second))),
    /test audit failure/,
  )
  assert.equal((await events()).length, 9)
  assert.equal((await audit()).filter((entry) => entry.action === 'Service series created').length, 2)
})

test('rescheduling retains IDs, protects order and rejects stale cancellation previews', async (t) => {
  const { write, events, create, audit } = await fixture(t)
  const { events: list } = await create()
  const [first, second, third, last] = list
  const update = (event: Service, day: string) =>
    write((sql) => reschedule(sql, admin, event.id, move(event, day)))
  const remove = (items: Service[]) =>
    write((sql) => cancelSchedule(sql, admin, items[0].id, cancel(items)))
  await assert.rejects(
    write((sql) => cancelSchedule(sql, desk, second.id, cancel(list.slice(1)))),
    { code: 403 },
  )
  await assert.rejects(
    write((sql) => reschedule(sql, desk, second.id, move(second, date(8)))),
    { code: 403 },
  )
  await assert.rejects(update(first, date(0)), /after today/)
  await assert.rejects(update(second, first.date), /neighbor/)
  await assert.rejects(update(second, last.date), /neighbor/)
  await assert.rejects(remove([second, last]), /schedule changed/)
  const moved = await update(third, date(18))
  assert.deepEqual(moved, { ...third, date: date(18), time: '10:30' })
  await assert.rejects(update(third, date(17)), /schedule changed/)
  await assert.rejects(remove(list.slice(1)), /schedule changed/)
  const result = await remove([second, moved, last])
  assert.equal(result.cancelled, 3)
  assert.deepEqual(await events(), [first])
  const entries = await audit()
  for (const event of [second, moved, last]) {
    assert(
      entries.some(
        (item) =>
          item.action === 'Service cancelled' &&
          item.detail.includes(event.id) &&
          item.detail.includes(reason),
      ),
    )
  }
  assert(
    entries.some(
      (item) =>
        item.action === 'Service rescheduled' &&
        item.detail.includes(third.date) &&
        item.detail.includes(moved.date),
    ),
  )
})

test('a single linked receipt, correction, removal, voided check-in or pending desk protects the entire selection', async (t) => {
  const { write, events, create } = await fixture(t)
  const { events: list } = await create({ ...series, count: 6 })
  await write(async (sql) => {
    await sql.run("INSERT INTO members(id,nonce,data) VALUES ('m','test','{}')")
    await sql.run("INSERT INTO receipts(id,member_id,event_id,error) VALUES ('r','m',?,'Rejected')", [
      list[1].id,
    ])
    await sql.run(
      "INSERT INTO correction_requests(id,member_id,event_id,kind,requested_at,data,resolution) VALUES ('c','m',?,'add','now','{}','done')",
      [list[2].id],
    )
    await sql.run("INSERT INTO removals(event_id,member_id,removed_at) VALUES (?,'m','now')", [
      list[3].id,
    ])
    await sql.run(
      "INSERT INTO attendance(id,event_id,member_id,data,voided) VALUES ('a',?,'m','{}',1)",
      [list[4].id],
    )
    await sql.run(
      "INSERT INTO checkin_stations(id,name,version,paused,last_seen,operator_id,event_id,pending) VALUES ('desk','Desk',1,0,'now','operator',?,1)",
      [list[5].id],
    )
  })
  for (const event of list.slice(1)) {
    await assert.rejects(
      write((sql) => reschedule(sql, admin, event.id, move(event, event.date))),
      { code: 409 },
    )
  }
  await assert.rejects(
    write((sql) => cancelSchedule(sql, admin, list[0].id, cancel(list))),
    { code: 409 },
  )
  assert.equal((await events()).length, list.length)
})

test('generated services work with offline QR capture and synchronization, and only future entries can change', async (t) => {
  let setupCode = ''
  const app = await createApp({
    env: { NODE_ENV: 'test', GATHER_MODE: 'local' },
    sqlitePath: ':memory:',
    onSetup: (value) => {
      setupCode = value
    },
  })
  t.after(() => app.close())
  const setup = await app.inject({
    method: 'POST',
    url: '/api/setup',
    payload: {
      setupCode,
      id: 'owner',
      name: 'Test Owner',
      churchName: 'Test Church',
      password: 'test owner passphrase',
    },
  })
  assert.equal(setup.statusCode, 200)
  const cookies = { gather_local: setup.cookies[0].value }
  async function api<T>(path: string, payload?: object, status = 200) {
    const result = await app.inject({
      url: '/api/' + path,
      method: payload ? 'POST' : 'GET',
      cookies,
      payload,
    })
    assert.equal(result.statusCode, status, path)
    return result.json<T>()
  }
  const member = await api<{ id: string }>('members', {
    firstName: 'Sample',
    surname: 'Visitor',
    registrationType: 'First-Time Visitor',
    status: 'Visitor',
    consent: true,
    registrationDate: lagosDay(),
  })
  const card = await api<{ token: string }>('members/' + member.id + '/card')
  const { events } = await api<{ events: Service[] }>('schedules', {
    ...series,
    date: lagosDay(),
    frequency: 'fortnightly',
    attendanceTarget: 350,
  })
  const online = await api<Bootstrap>('bootstrap')
  await saveStation(online)
  const owner = stationOwner(online)
  const cached = await restoreStation()
  assert.equal(cached?.events.length, 4)
  assert(online.events.every((e) => e.attendanceTarget === 350))
  assert(cached.events.every((e) => !('attendanceTarget' in e)))
  await assert.rejects(recordCheckIn(owner, events[1].id, card), /today/)
  const scan = await recordCheckIn(owner, events[0].id, card)
  await api('events/' + events[0].id + '/cancel', cancel(events), 409)
  await api('events/' + events[0].id + '/reschedule', move(events[0], date(2)), 409)
  await api('events/' + events[1].id + '/reschedule', move(events[1], date(12)))
  await api('events/' + events[2].id + '/cancel', { ...cancel([events[2]]), scope: 'one' })
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, '/api/sync')
    return Response.json(await api('sync', JSON.parse(init.body as string)))
  })
  assert.equal((await syncStation(owner))[0].status, 'accepted')
  const updated = await api<Bootstrap>('bootstrap')
  assert.equal(updated.events.length, 3)
  assert.equal(updated.attendance[0].id, scan.id)
  assert.equal(updated.attendance[0].eventId, events[0].id)
  assert.equal(updated.events.find((event) => event.id === events[1].id)?.date, date(12))
})
