import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { createApp } from '../server/app'
import { openDatabase } from '../server/database'
import { importHistory } from '../server/history-import'
import { lagosDay, schema } from '../server/store'
import { historyLimit, scheduledImport, type HistoryResult } from '../shared/history-import'
import type { Bootstrap, Member, Service } from '../shared/types'
import { readHistory, template } from '../src/features/history-import/csv'

const profile = {
  firstName: 'Tola',
  surname: 'Sample',
  registrationDate: '2024-01-01',
  consent: true,
  registrationType: 'Existing Member',
  status: 'Active Member',
  signature: 'Tola Sample',
  signedDate: '2024-01-01',
} as const
const member: Member = { ...profile, id: 'CH-000001', qrHash: 'secret', profileVersion: 3 }
const event: Service = {
  id: 'first',
  name: 'Praise, worship',
  type: 'Sunday',
  date: '2024-04-07',
  time: '09:00',
}
const data = { members: [member], events: [event] }
const header = 'sourceRow,legacyId,memberId,status,notes\n'
const mapping =
  header + '2,00A,CH-000001,Imported,"Test, notes"\n3,Old,CH-000001,Skipped,\n4,,CH-000002,Imported,'
const legacy = 'legacyId,eventId,present\n00A,first,yes'

test('attendance CSV resolves IDs without guessing, preserving leading zeros and exact service times', () => {
  const rows = readHistory(
    '\uFEFFlegacyId,date,time,service,present,checkIn\r\n' +
      '\r\n00A,2024-04-07,09:00,"Praise, worship",Present,08:59\r\n' +
      '00a,2024-04-07,09:00,"Praise, worship",yes,\r\n' +
      'Old,2024-04-07,09:00,"Praise, worship",yes,\r\n' +
      '00A,2024-04-07,09:00,"Praise, worship",yes,08:59\r\n',
    mapping,
    data,
  )
  assert.deepEqual(rows[0].item, {
    memberId: member.id,
    version: 3,
    eventId: event.id,
    service: event.name,
    date: event.date,
    time: event.time,
    present: true,
    checkIn: '08:59',
    row: 3,
  })
  assert.deepEqual(
    rows.map((r) => r.selected),
    [true, false, false, false],
  )
  assert.match(rows[1].detail!, /Unknown legacy/)
  assert.match(rows[2].detail!, /Unknown legacy/)
  assert.match(rows[3].detail!, /Repeated/)
  assert.match(readHistory(legacy, undefined, data)[0].detail!, /mapping/)
  assert.throws(() => readHistory(legacy, mapping + '\n5,00A,CH-000002,Imported,', data), /Conflicting/)
  for (const invalid of ['=bad', '＋bad', 'a\u200bb', 'a'.repeat(121)]) {
    assert.throws(
      () => readHistory(legacy, mapping + '\n5,' + invalid + ',CH-000001,Imported,', data),
      /Unsafe/,
    )
  }
})

test('new card numbers and older Gather IDs resolve to a single attendance record', () => {
  const publicId = 'COC-4827-KM'
  const directory = { ...data, members: [{ ...member, publicId }] }
  const currentMapping = header + '2,00A,COC-4827-KM,Imported,'
  const source = 'legacyId,memberId,eventId,present\n'
  const [direct, repeated, unknown] = readHistory(
    source + ',coc-4827-km,first,yes\n00A,CH-000001,first,yes\n,COC-4827-KZ,first,yes',
    currentMapping,
    directory,
  )
  assert.equal(direct.displayId, publicId)
  assert.equal(direct.item?.memberId, member.id)
  assert.match(repeated.detail!, /Repeated/)
  assert.match(unknown.detail!, /Unknown member/)
  for (const map of [mapping, currentMapping, mapping + '\n5,00A,COC-4827-KM,Imported,']) {
    const [row] = readHistory(source + '00A,COC-4827-KM,first,yes', map, directory)
    assert.equal(row.displayId, publicId)
    assert.equal(row.item?.memberId, member.id)
    assert.equal(row.selected, true)
  }
  assert.throws(
    () =>
      readHistory(legacy, mapping, {
        ...directory,
        members: [...directory.members, { ...member, id: 'CH-000002', publicId }],
      }),
    /Ambiguous/,
  )
})

test('ambiguous identities, unconfirmed visits and conflicting times stay out of the selection', () => {
  const csv = 'memberId,eventId,present,checkIn\n'
  const rows = readHistory(
    csv +
      'CH-000001,first,true,08:59\nCH-000001,first,yes,08:58\n' +
      'CH-000001,first,no,\nCH-000001,first,1,24:00\nCH-000001,other,yes,\n' +
      'CH-000099,first,yes,\nCH-000001,first,yes',
    undefined,
    data,
  )
  assert(rows.every((r) => !r.selected && r.status === 'Blocked'))
  assert.match(rows[0].detail!, /Conflicting/)
  assert.match(rows[2].detail!, /not confirmed/)
  assert.match(rows[3].detail!, /HH:mm/)
  assert.match(rows[4].detail!, /Unknown event/)
  assert.match(rows[5].detail!, /Unknown member/)
  assert.match(rows[6].detail!, /Column count/)
  const bySlot = template + 'CH-000001,2024-04-07,09:00,"Praise, worship",yes,'
  assert.match(
    readHistory(bySlot, undefined, { ...data, events: [event, { ...event, id: 'second' }] })[0].detail!,
    /Multiple/,
  )
  assert.match(readHistory(bySlot.replace('09:00', '09:05'), undefined, data)[0].detail!, /No matching/)
  assert.match(
    readHistory('legacyId,memberId,eventId,present\n00A,CH-000002,first,yes', mapping, data)[0].detail!,
    /disagree/,
  )
  assert.match(
    readHistory(
      'eventId,date,time,service,memberId,present\nfirst,2024-04-07,09:00,Other,CH-000001,yes',
      undefined,
      data,
    )[0].detail!,
    /disagree/,
  )
  const [warning] = readHistory(bySlot, undefined, {
    ...data,
    members: [{ ...member, status: 'Exited', registrationDate: '2024-05-01' }],
  })
  assert.equal(warning.selected, false)
  assert.match(warning.warning!, /Exited.*predates registration/)
  assert.throws(
    () => readHistory(csv + 'CH-000001,first,1,\n'.repeat(historyLimit + 1), undefined, data),
    /250/,
  )
  assert.throws(() => readHistory('x'.repeat(1_000_001), undefined, data), /1 MB/)
  assert.throws(
    () => readHistory('memberId,eventId,PRESENT,present\n1,a,yes,no', undefined, data),
    /distinct/,
  )
  assert.throws(() => readHistory('memberId,eventId\n1,a', undefined, data), /present/)
})

test('admin preview and commit revalidate the workspace, member and service, log time sources and respect corrections', async (t) => {
  const setupCode = randomUUID()
  const app = await createApp({
    sqlitePath: ':memory:',
    env: { GATHER_MODE: 'local', SETUP_CODE: setupCode },
  })
  t.after(() => app.close())
  function session() {
    const cookies: Record<string, string> = {}
    return async (path: string, body?: object, expected = 200) => {
      const reply = await app.inject({
        method: body ? 'POST' : 'GET',
        url: '/api/' + path,
        payload: body,
        cookies,
      })
      for (const cookie of reply.cookies) cookies[cookie.name] = cookie.value
      assert.equal(reply.statusCode, expected, path + ' returned ' + reply.statusCode)
      return reply
    }
  }
  const owner = session(),
    officer = session()
  await owner('setup', {
    setupCode,
    id: 'owner',
    name: 'Owner',
    churchName: 'Example Test',
    password: randomUUID(),
  })
  const person = (await owner('members', profile)).json<Member>()
  assert.ok(person.publicId)
  const service = async (time: string, date = event.date) =>
    (await owner('events', { name: event.name, type: event.type, time, date })).json<Service>()
  const first = await service('09:00')
  const second = await service('12:30')
  const third = await service('15:00')
  const current = await service('09:00', lagosDay())
  const future = await service('09:00', '2099-01-01')
  const load = async () => (await owner('bootstrap')).json<Bootstrap>()
  const snapshot = await load()
  const items = readHistory(
    'memberId,eventId,present,checkIn\n' +
      [first, second, third, current, future]
        .map((s, i) =>
          [i === 0 ? person.publicId : person.id, s.id, 'yes', i === 0 ? '00:02' : ''].join(','),
        )
        .join('\n'),
    undefined,
    snapshot,
  ).map((r) => r.item!)
  assert.ok(items.every((item) => item.memberId === person.id))
  const path = 'attendance/import'
  const body = {
    items: items.slice(0, 2),
    mode: 'commit',
    userId: snapshot.user.id,
    workspaceId: snapshot.workspace!.workspaceId,
  }
  const send = async (params: object) =>
    (await owner(path, { ...body, ...params })).json<{ results: HistoryResult[] }>().results
  await session()(path, body, 401)
  const password = randomUUID()
  await owner('accounts', { id: 'scanner', name: 'Scanner', password, role: 'attendance' })
  await officer('login', { username: 'scanner', password })
  await officer('password', { currentPassword: password, password: randomUUID() })
  await officer(path, { ...body, userId: 'scanner' }, 403)
  for (const bad of [
    [],
    [{ ...items[0], present: false }],
    [{ ...items[0], checkIn: '9am' }],
    [{ ...items[0], qrHash: 'raw' }],
    [items[0], { ...items[0], row: 9 }],
    [items[0], { ...items[1], row: 2 }],
    Array(historyLimit + 1).fill(items[0]),
  ]) {
    await owner(path, { ...body, items: bad }, 400)
  }
  await owner(path, { ...body, userId: 'other' }, 409)
  await owner(path, { ...body, workspaceId: randomUUID() }, 409)
  for (const invalid of [
    { version: 99 },
    { memberId: 'missing' },
    { eventId: 'missing' },
    { time: '11:00' },
    { service: 'Other' },
    { date: '2024-03-07' },
  ]) {
    await owner(path, { ...body, items: [items[0], { ...items[1], ...invalid }] }, 409)
  }
  const preview = await send({ mode: 'preview', items })
  assert.deepEqual(
    preview.map((r) => r.status),
    ['Ready', 'Ready', 'Ready', 'Blocked', 'Blocked'],
  )
  assert.equal((await load()).attendance.length, 0)
  const replay = (await Promise.all([send({}), send({})])).flat()
  assert.equal(replay.filter((r) => r.status === 'Imported').length, 2)
  assert.equal(replay.filter((r) => r.status === 'Existing').length, 2)
  assert.equal(replay.filter((r) => r.timeSource === 'Scheduled time').length, 2)
  assert.equal(replay.filter((r) => r.timeSource === 'Recorded time').length, 2)
  assert.equal(new Set(replay.map((r) => r.attendanceId)).size, 2)
  const after = await load()
  const recorded = after.attendance.find((r) => r.eventId === first.id)!
  const scheduled = after.attendance.find((r) => r.eventId === second.id)!
  assert.equal(after.attendance.length, 2)
  assert.equal(recorded.at, '2024-04-06T23:02:00.000Z')
  assert.equal(recorded.method, 'Manual')
  assert.equal(scheduled.at, '2024-04-07T11:30:00.000Z')
  assert.equal(scheduled.station, scheduledImport)
  const entries = after.audit.filter((a) => a.action === 'Attendance imported')
  assert.equal(entries.length, 2)
  assert(entries.some((e) => e.detail.includes(scheduled.id) && e.detail.includes('scheduled time')))
  assert(entries.some((e) => e.detail.includes(recorded.id) && e.detail.includes('recorded time')))
  assert(!JSON.stringify(entries).includes(profile.firstName))
  await owner('corrections', {
    action: 'remove',
    memberId: person.id,
    eventId: first.id,
    attendanceId: recorded.id,
    reason: 'Original register revised',
  })
  const retry = [items[2], items[0]]
  await owner(path, { ...body, items: retry }, 409)
  assert.equal((await load()).attendance.length, 1)
  await officer('corrections', {
    action: 'add',
    memberId: person.id,
    eventId: third.id,
    reason: 'Please review',
  })
  const blocked = await send({ mode: 'preview', items: retry })
  assert.match(blocked[0].detail!, /pending/)
  assert.match(blocked[1].detail!, /removed/)
  await owner(path, { ...body, items: [items[2]] }, 409)
})

test('full batches commit attendance and audit together or roll back both', async (t) => {
  const db = await openDatabase(undefined, ':memory:')
  t.after(() => db.close())
  const who = { id: 'admin', role: 'admin', name: 'Admin' } as const
  const items = Array.from({ length: historyLimit }, (_, index) => ({
    row: index + 2,
    memberId: 'CH-' + index,
    version: 3,
    eventId: event.id,
    service: event.name,
    date: event.date,
    time: event.time,
    present: true,
  }))
  await db.transaction(async (sql) => {
    await schema(sql)
    await sql.run("INSERT INTO settings VALUES ('workspaceId','local')")
    await sql.run('INSERT INTO events VALUES (?,?)', [event.id, JSON.stringify(event)])
    for (const { memberId } of items) {
      await sql.run('INSERT INTO members (id,nonce,data) VALUES (?,?,?)', [
        memberId,
        randomUUID(),
        JSON.stringify({ ...member, id: memberId }),
      ])
    }
    await sql.run(
      "CREATE TRIGGER fail_log BEFORE INSERT ON audit BEGIN SELECT RAISE(ABORT,'Audit error'); END",
    )
  }, true)
  const save = () =>
    db.transaction(
      (sql) => importHistory(sql, who, { mode: 'commit', workspaceId: 'local', userId: who.id, items }),
      true,
    )
  await assert.rejects(save(), /Audit error/)
  await db.transaction(async (sql) => {
    assert.equal((await sql.all('SELECT id FROM attendance')).length, 0)
    await sql.run('DROP TRIGGER fail_log')
  }, true)
  const { results } = await save()
  assert.equal(results.filter((r) => r.status === 'Imported').length, historyLimit)
  assert.equal((await db.transaction((sql) => sql.all('SELECT id FROM audit'))).length, historyLimit)
})
