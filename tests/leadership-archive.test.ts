import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { openDatabase, type Query } from '../server/database'
import { ensureReports, leadershipSchema, listReports, regenerateReport } from '../server/leadership'
import { milestoneSchema } from '../server/milestones'
import { insertMember, rows, saveAttendance, schema } from '../server/store'
import type { Audit, Service, User } from '../shared/types'

const system: User = { id: 'system', role: 'system', name: 'Test owner' }
const admin: User = { id: 'admin', role: 'admin', name: 'Test administrator' }
const pastor: User = { id: 'pastor', role: 'pastor', name: 'Test pastor' }
const day = '2020-07-08'
const weekly = 'weekly-2020-07-05'
const monthly = 'monthly-2020-06-30'

async function fixture(t: TestContext) {
  const db = await openDatabase(undefined, ':memory:')
  t.after(() => db.close())
  const write = <T>(fn: (sql: Query) => Promise<T>) => db.transaction(fn, true)
  await write(async (sql) => {
    await schema(sql)
    await milestoneSchema(sql)
    await leadershipSchema(sql)
    await sql.run("INSERT INTO settings (key_name,value) VALUES ('mode','local'),('revision','stable')")
    await insertMember(sql, 'test', {
      id: 'CH-700001',
      firstName: 'PrivateGivenName',
      surname: 'PrivateSurname',
      email: 'private@example.invalid',
      registrationDate: '2018-06-01',
      registrationType: 'Existing Member',
      status: 'Active Member',
    })
    const service: Service = {
      id: 'test-service',
      name: 'Worship',
      date: '2020-07-05',
      time: '09:00',
      type: 'Sunday',
    }
    await sql.run('INSERT INTO events (id,data) VALUES (?,?)', [service.id, JSON.stringify(service)])
    const task = {
      id: 'task',
      memberId: 'CH-700001',
      officer: 'officer',
      status: 'Open',
      history: [],
      reason: 'Confidential concern',
      due: '2020-07-04',
    }
    await sql.run('INSERT INTO tasks (id,member_id,data) VALUES (?,?,?)', [
      task.id,
      task.memberId,
      JSON.stringify(task),
    ])
  })
  return {
    write,
    enable: () =>
      write((sql) => sql.run("INSERT INTO settings (key_name,value) VALUES ('churchName','Example')")),
    schedule: (today = day) => write((sql) => ensureReports(sql, today)),
    list: (user = admin) => write((sql) => listReports(sql, user)),
    regenerate: (user: User, body: unknown) => write((sql) => regenerateReport(sql, user, body)),
    archive: () =>
      db.transaction((sql) =>
        sql.all<{ id: string; version: number; data: string }>(
          'SELECT id,version,data FROM leadership_reports ORDER BY id,version',
        ),
      ),
    audit: () => db.transaction((sql) => rows<Audit>(sql, 'SELECT data FROM audit')),
  }
}

test('automatic reports wait for setup and generate each completed period once across competing runs', async (t) => {
  const { enable, schedule, list, archive, audit, write } = await fixture(t)
  await schedule()
  assert.deepEqual(await archive(), [])
  assert.deepEqual(await audit(), [])
  await enable()
  await Promise.all([schedule(), schedule(), schedule()])
  assert.deepEqual(
    (await archive()).map((row) => row.id),
    [monthly, weekly],
  )
  assert.equal((await audit()).length, 2)
  await schedule('2020-07-15')
  await schedule('2020-08-03')
  const { reports } = await list(pastor)
  assert.deepEqual(
    reports.map((item) => item.id),
    [
      'weekly-2020-08-02',
      'monthly-2020-07-31',
      'weekly-2020-07-26',
      'weekly-2020-07-19',
      'weekly-2020-07-12',
      weekly,
      monthly,
    ],
  )
  assert(
    reports.every((report) => report.version === 1 && Number.isFinite(Date.parse(report.generatedAt))),
  )
  assert.equal(
    (await audit()).filter((event) => event.action === 'Leadership report generated').length,
    7,
  )
  assert(
    (await audit()).some(
      (event) => event.by === pastor.name && event.action === 'Leadership reports viewed',
    ),
  )
  const [revision] = await write((sql) =>
    sql.all("SELECT value FROM settings WHERE key_name='revision'"),
  )
  assert.equal(revision.value, 'stable')
})

test('demo uses Lagos calendar boundaries even when there is no church name setting', async (t) => {
  const { write, archive } = await fixture(t)
  await write((sql) => sql.run("UPDATE settings SET value='demo' WHERE key_name='mode'"))
  t.mock.method(Date, 'now', () => Date.parse('2020-07-05T22:59:59Z'))
  await write((sql) => ensureReports(sql))
  assert(!(await archive()).some((row) => row.id === weekly))
  t.mock.restoreAll()
  t.mock.method(Date, 'now', () => Date.parse('2020-07-05T23:00:00Z'))
  await write((sql) => ensureReports(sql))
  assert((await archive()).some((row) => row.id === weekly))
})

test('the archive restricts access, accepts only a stored period and preserves all versions after late sync', async (t) => {
  const { write, enable, schedule, regenerate, list, audit, archive } = await fixture(t)
  await enable()
  await schedule()
  const body = { id: weekly, version: 1 }
  for (const role of ['leader', 'attendance', 'member', 'care'] as const) {
    const user = { ...admin, role }
    await assert.rejects(list(user), { code: 403 })
    await assert.rejects(regenerate(user, body), { code: 403 })
  }
  await assert.rejects(regenerate(pastor, body), { code: 403 })
  await assert.rejects(regenerate(admin, { ...body, id: 'weekly-2019-08-04' }), { code: 404 })
  await assert.rejects(regenerate(admin, { ...body, end: '2030-12-31' }))
  await assert.rejects(regenerate(admin, { ...body, version: 0 }))
  assert.equal((await audit()).length, 2)
  const original = await archive()
  await write((sql) =>
    saveAttendance(sql, {
      id: 'private-check-in',
      memberId: 'CH-700001',
      eventId: 'test-service',
      station: 'Private entrance',
      at: '2020-07-05T08:03:00Z',
      method: 'Manual',
    }),
  )
  await schedule()
  assert.deepEqual(await archive(), original)
  const changes = await Promise.allSettled([regenerate(admin, body), regenerate(system, body)])
  assert.equal(changes.filter((c) => c.status === 'fulfilled').length, 1)
  assert(changes.some((c) => c.status === 'rejected' && c.reason.code === 409))
  const updated = await archive()
  assert.equal(updated.length, 3)
  assert.deepEqual(updated.slice(0, 2), original)
  assert.equal(JSON.parse(original[1].data).current.checkIns, 0)
  assert.equal(JSON.parse(updated[2].data).current.checkIns, 1)
  const { reports } = await list(system)
  assert.deepEqual(
    reports.map((item) => [item.id, item.version]),
    [
      [weekly, 2],
      [monthly, 1],
    ],
  )
  assert.deepEqual(reports[0].report, JSON.parse(updated[2].data))
  assert.equal(reports[0].report.current.distinct, 1)
  const auditLog = await audit()
  assert.equal(auditLog.filter((event) => event.action === 'Leadership report refreshed').length, 1)
  assert.doesNotMatch(
    JSON.stringify([updated, reports, auditLog]),
    /PrivateGivenName|PrivateSurname|private@example.invalid|CH-700001|private-check-in|Private entrance|Confidential concern/,
  )
})

test('failure to audit rolls back the entire automatic report transaction and any failed refresh', async (t) => {
  const { enable, schedule, regenerate, archive, write, audit } = await fixture(t)
  await enable()
  await write((sql) =>
    sql.run(`CREATE TRIGGER refuse_audit BEFORE INSERT ON audit
    WHEN (SELECT COUNT(*) FROM leadership_reports)>1
    BEGIN SELECT RAISE(ABORT,'audit unavailable'); END`),
  )
  await assert.rejects(schedule(), /audit unavailable/)
  assert.deepEqual(await archive(), [])
  assert.deepEqual(await audit(), [])
  await write((sql) => sql.run('DROP TRIGGER refuse_audit'))
  await schedule()
  await write((sql) =>
    sql.run(
      "CREATE TRIGGER refuse_audit BEFORE INSERT ON audit BEGIN SELECT RAISE(ABORT,'audit unavailable'); END",
    ),
  )
  await assert.rejects(regenerate(admin, { id: weekly, version: 1 }), /audit unavailable/)
  assert.deepEqual(
    (await archive()).map((row) => row.version),
    [1, 1],
  )
})

test('repeated checks fill missed weeks and months in bounded batches without duplicates', async (t) => {
  const { enable, schedule, archive } = await fixture(t)
  await enable()
  await schedule()
  await schedule('2020-11-02')
  const first = await archive()
  assert.equal(first.length, 8)
  assert(first.some((row) => row.id === 'weekly-2020-11-01'))
  assert(first.some((row) => row.id === 'monthly-2020-10-31'))
  for (let run = 0; run < 8; run++) await schedule('2020-11-02')
  const done = await archive()
  assert.equal(done.filter((row) => row.id.startsWith('weekly-')).length, 18)
  assert.equal(done.filter((row) => row.id.startsWith('monthly-')).length, 5)
  assert.equal(new Set(done.map((row) => row.id)).size, done.length)
  assert(done.every((row) => row.version === 1))
})
