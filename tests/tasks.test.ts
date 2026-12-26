import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { openDatabase, type Query } from '../server/database'
import { insertMember, lagosDay, rows, schema } from '../server/store'
import { task } from '../server/tasks'
import type { Audit, Member, Task, User } from '../shared/types'

const manager: User = { id: 'pastor', name: 'Pastor', role: 'pastor' }
const officer: User = { id: 'care', name: 'Officer', role: 'care' }
const peer: User = { id: 'peer', name: 'Peer', role: 'care' }
const desk: User = { id: 'desk', name: 'Desk', role: 'attendance' }
const users = new Map([manager, officer, peer, desk].map((u) => [u.id, u]))
const date = (offset: number) => lagosDay(Date.now() + offset * 86400000)
const member: Member = {
  id: 'CH-000001',
  firstName: 'Test',
  surname: 'Member',
  registrationDate: date(-10),
  registrationType: 'Existing Member',
  status: 'Active Member',
  contactConsent: true,
}
const assignment = {
  memberId: member.id,
  officer: officer.id,
  due: date(5),
  reason: 'Private reason',
}

async function fixture(t: TestContext) {
  const db = await openDatabase(undefined, ':memory:')
  t.after(() => db.close())
  const write = <T>(fn: (sql: Query) => Promise<T>) => db.transaction(fn, true)
  await write(async (sql) => {
    await schema(sql)
    await insertMember(sql, 'test', member)
  })
  return {
    write,
    profile: (fields: Partial<Member>) =>
      write((sql) =>
        sql.run('UPDATE members SET data=? WHERE id=?', [
          JSON.stringify({ ...member, ...fields }),
          member.id,
        ]),
      ),
    create: (fields = {}, user = manager) =>
      write((sql) => task(sql, user, users, { ...assignment, ...fields })),
    patch: (id: string, fields: object, user = officer) =>
      write((sql) => task(sql, user, users, fields, id)),
    tasks: () => db.transaction((sql) => rows<Task>(sql, 'SELECT data FROM tasks')),
    audit: () => db.transaction((sql) => rows<Audit>(sql, 'SELECT data FROM audit')),
  }
}

test('only one open assignment can be created or reopened, even under competing writes', async (t) => {
  const { create, patch, tasks, audit } = await fixture(t)
  await assert.rejects(create({}, officer), { code: 403 })
  await assert.rejects(create({ officer: desk.id }), { code: 400 })
  await assert.rejects(create({ remindOn: date(6) }), { code: 400 })
  await assert.rejects(create({ escalation: { cause: 'Requested' } }))
  const writes = await Promise.allSettled([create(), create({ officer: peer.id })])
  assert.deepEqual(
    writes.map((r) => r.status),
    ['fulfilled', 'rejected'],
  )
  const [initial] = await tasks()
  assert.equal(initial.version, 1)
  assert.equal(initial.kind, 'General')
  assert.equal(initial.remindOn, date(4))
  assert.ok(Number.isFinite(Date.parse(initial.createdAt!)))
  const { id } = initial
  await assert.rejects(patch(id, { outcome: 'Denied' }, peer), { code: 404 })
  await assert.rejects(patch(id, { outcome: 'Denied' }, desk), { code: 403 })
  await assert.rejects(patch(id, { due: date(2) }), { code: 403 })
  await assert.rejects(patch(id, { officer: peer.id }), { code: 403 })
  await assert.rejects(patch(id, { version: 1, status: 'Completed', result: 'Contacted' }), {
    code: 400,
  })
  await patch(id, { version: 1, status: 'Completed', result: 'Contacted', outcome: 'Private notes' })
  await assert.rejects(patch(id, { status: 'Open', version: 2 }), { code: 403 })
  await patch(id, { officer: peer.id }, manager)
  const next = await create()
  await assert.rejects(patch(id, { version: 3, status: 'Open' }, manager), { code: 409 })
  await patch(next.id, { status: 'Completed', outcome: 'Closed' })
  const reopened = await patch(id, { version: 3, status: 'In progress' }, manager)
  assert.equal(reopened.version, 4)
  assert.equal(reopened.history[0].result, 'Contacted')
  assert.equal(reopened.officer, peer.id)
  assert.equal((await audit()).length, 6)
  assert.doesNotMatch(JSON.stringify(await audit()), /Private|Contacted/)
})

test('welcome assignments validate profile, age and consent, including after withdrawal', async (t) => {
  const { create, patch, profile } = await fixture(t)
  const visitor = { status: 'Visitor', registrationType: 'First-Time Visitor' } as const
  const welcome = { kind: 'Visitor welcome' }
  const integration = { kind: 'New member integration' }
  await assert.rejects(create(welcome), { code: 400 })
  await assert.rejects(create(integration), { code: 400 })
  await profile({ ...visitor, contactConsent: false })
  await assert.rejects(create(), { code: 400 })
  await assert.rejects(create(welcome), { code: 400 })
  await profile({ ...visitor, dob: date(-3650) })
  await assert.rejects(create(welcome), { code: 400 })
  await profile(visitor)
  const first = await create(welcome)
  await assert.rejects(create(), { code: 409 })
  await profile({ ...visitor, contactConsent: false })
  for (const result of ['Contacted', 'Unable to reach', 'Welcomed', 'Support offered', 'Visit arranged'])
    await assert.rejects(patch(first.id, { version: 1, result }), { code: 400 })
  await patch(first.id, { version: 1, result: 'Referred' })
  await patch(first.id, {
    version: 2,
    result: 'No further contact',
    outcome: 'Permission withdrawn',
    status: 'Completed',
  })
  await assert.rejects(patch(first.id, { status: 'Open', version: 3 }, manager), { code: 400 })
  await profile({ registrationType: 'New Member', contactConsent: false })
  await assert.rejects(create(integration), { code: 400 })
  await profile({ registrationType: 'New Member', status: 'On Leave' })
  await assert.rejects(create(integration), { code: 400 })
  await profile({ status: 'Exited' })
  await assert.rejects(create(), { code: 400 })
  await profile({ contactConsent: false })
  const review = await create()
  await patch(review.id, { status: 'Completed', outcome: 'Internal review' })
  await profile({ registrationType: 'New Member', status: 'New Member' })
  assert.equal((await create(integration)).kind, integration.kind)
})

test('escalation and acknowledgement require separate, versioned and authorized decisions', async (t) => {
  const { create, patch, tasks, audit } = await fixture(t)
  const { id } = await create()
  const request = { action: 'escalate', version: 1, outcome: 'Private request' }
  const acknowledge = { action: 'acknowledge', version: 2, outcome: 'Private plan' }
  await assert.rejects(patch(id, { ...request, version: undefined }))
  await assert.rejects(patch(id, { ...request, status: 'Completed' }))
  await assert.rejects(patch(id, { ...request, outcome: '  ' }))
  await assert.rejects(patch(id, request, peer), { code: 404 })
  await assert.rejects(patch(id, { ...acknowledge, version: 1 }, manager), { code: 409 })
  const raised = await patch(id, request)
  assert.equal(raised.escalation?.cause, 'Requested')
  assert.equal(raised.escalation?.at, raised.history[0].at)
  await assert.rejects(patch(id, { ...request, version: 2 }), { code: 409 })
  await assert.rejects(patch(id, acknowledge), { code: 403 })
  await assert.rejects(patch(id, { ...acknowledge, version: 1 }, manager), { code: 409 })
  const reviewed = await patch(id, acknowledge, manager)
  assert.equal(reviewed.escalation?.acknowledgedBy, manager.name)
  assert.equal(reviewed.escalation?.acknowledgedAt, reviewed.history[1].at)
  await assert.rejects(patch(id, { ...acknowledge, version: 3 }, manager), { code: 409 })
  await assert.rejects(patch(id, { due: date(8), version: 3 }, manager), { code: 400 })
  const moved = await patch(id, { due: date(8), version: 3, outcome: 'Private reason' }, manager)
  assert.equal(moved.escalation, undefined)
  assert.equal(moved.remindOn, date(7))
  await patch(id, { ...request, version: 4 })
  await patch(id, { version: 5, status: 'Completed', outcome: 'Private completion' })
  await assert.rejects(patch(id, { ...request, version: 6 }, manager), { code: 409 })
  const [stored] = await tasks()
  assert.equal(stored.escalation, undefined)
  assert.deepEqual(
    stored.history.map((h) => h.event),
    ['escalation', 'acknowledgement', 'update', 'escalation', 'update'],
  )
  const log = await audit()
  assert.equal(log.length, 6)
  assert.doesNotMatch(JSON.stringify(log), /Private/)
})

test('legacy tasks accept version zero, preserve notes, and reject stale concurrent edits', async (t) => {
  const { write, patch, tasks, audit } = await fixture(t)
  const history = [{ by: 'Former officer', outcome: 'Earlier note', at: new Date().toISOString() }]
  const id = 'legacy'
  await write((sql) =>
    sql.run('INSERT INTO tasks (id,member_id,data) VALUES (?,?,?)', [
      id,
      member.id,
      JSON.stringify({ id, ...assignment, status: 'Open', history }),
    ]),
  )
  await assert.rejects(patch(id, { result: 'Contacted' }), { code: 400 })
  await assert.rejects(patch(id, { remindOn: date(1) }), { code: 400 })
  await assert.rejects(patch(id, { version: 0, remindOn: date(6) }), { code: 400 })
  await assert.rejects(patch(id, { version: 0, status: 'Open' }), { code: 400 })
  await assert.rejects(patch(id, { version: 0, result: 'Other' }))
  const writes = await Promise.allSettled([
    patch(id, { version: 0, result: 'Unable to reach', remindOn: date(3) }),
    patch(id, { version: 0, officer: peer.id }, manager),
  ])
  assert.deepEqual(
    writes.map((r) => r.status),
    ['fulfilled', 'rejected'],
  )
  await assert.rejects(patch(id, { version: 0, outcome: 'Stale' }), { code: 409 })
  const updated = await patch(id, { version: 1, due: date(2) }, manager)
  assert.equal(updated.remindOn, date(1))
  assert.equal(updated.history[1].result, 'Unable to reach')
  assert.deepEqual(updated.history[0], history[0])
  assert.equal(updated.officer, officer.id)
  await write((sql) =>
    sql.run(
      "CREATE TRIGGER fail_audit BEFORE INSERT ON audit BEGIN SELECT RAISE(ABORT, 'audit failed'); END",
    ),
  )
  await assert.rejects(patch(id, { version: 2, outcome: 'Rolled back' }), /audit failed/)
  assert.deepEqual(await tasks(), [updated])
  assert.equal((await audit()).length, 2)
})
