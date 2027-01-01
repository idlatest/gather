import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { createApp } from '../server/app'
import { configuration } from '../server/config'
import { openDatabase, type Query } from '../server/database'
import { depart, merge, saveMember } from '../server/members'
import { listMilestones } from '../server/milestones'
import { migrate, schemaSteps } from '../server/migrations'
import {
  appoint,
  archiveUnit,
  assignMember,
  assignMembers,
  changeUnit,
  createUnit,
  listUnits,
  unitHistory,
} from '../server/organization'
import { updateOrgSettings } from '../server/org-settings'
import { insertMember, lagosDay, lookupMember } from '../server/store'
import { unitNames } from '../shared/organization'
import type { Bootstrap, User } from '../shared/types'

const owner: User = { id: 'owner', role: 'system', name: 'Administrator' }
const profile = {
  firstName: 'Ada',
  surname: 'John',
  registrationType: 'Existing Member',
  status: 'Active Member',
  registrationDate: '2022-01-01',
  consent: true,
  signature: 'Ada John',
  signedDate: '2022-01-01',
} as const

async function fixture(t: TestContext) {
  const db = await openDatabase(undefined, ':memory:')
  t.after(() => db.close())
  const config = configuration({ GATHER_MODE: 'local', SETUP_CODE: randomUUID() }, ':memory:')
  const run = <T>(fn: (sql: Query) => Promise<T>) => db.transaction(fn, true)
  await run((sql) => migrate(sql, config, {}))
  const register = (fields: object) =>
    run((sql) => saveMember(sql, owner, config.secret, { ...profile, ...fields }))
  const units = () => run(listUnits)
  return { run, register, units, secret: config.secret }
}

test('bulk assignment is atomic, versioned and preserves existing committees and history', async (t) => {
  const { run, register } = await fixture(t)
  const first = await register({ committee: 'Planning' })
  const second = await register({ firstName: 'James' })
  const target = await run((sql) => createUnit(sql, owner, { kind: 'committee', name: 'Welcome' }))
  const members = [first, second].map(({ id, profileVersion }) => ({ memberId: id, profileVersion }))
  const save = (changes: object = {}) =>
    run((sql) =>
      assignMembers(sql, owner, target.id, {
        version: target.version,
        reason: 'Volunteered',
        members,
        ...changes,
      }),
    )
  await assert.rejects(save({ version: target.version + 1 }), /group changed/)
  await assert.rejects(save({ members: [members[0], members[0]] }), /only once/)
  await assert.rejects(
    save({ members: [members[0], { ...members[1], profileVersion: 999 }] }),
    /profile changed/,
  )
  assert.equal((await run((sql) => unitHistory(sql, target.id))).length, 0)
  assert.deepEqual((await run((sql) => lookupMember(sql, first.id))).profile, first)
  assert.deepEqual(await save(), { assigned: 2 })
  const joined = await run((sql) => unitHistory(sql, target.id))
  assert.equal(joined.length, 2)
  assert.ok(joined.every((e) => e.action === 'Joined' && e.detail === 'Volunteered'))
  assert.deepEqual(unitNames((await run((sql) => lookupMember(sql, first.id))).profile, 'committee'), [
    'Planning',
    'Welcome',
  ])
  await assert.rejects(save(), /Already assigned/)
  assert.equal((await run((sql) => unitHistory(sql, target.id))).length, 2)
})

test('bulk zone changes cannot silently end appointments and household changes remain individual', async (t) => {
  const { run, register, units } = await fixture(t)
  const leader = await register({ zone: 'West' })
  const old = (await units())[0]
  await run((sql) =>
    appoint(sql, owner, old.id, {
      version: old.version,
      memberId: leader.id,
      position: 'Chair',
      startDate: lagosDay(),
    }),
  )
  const target = await run((sql) => createUnit(sql, owner, { kind: 'zone', name: 'East' }))
  const family = await run((sql) => createUnit(sql, owner, { kind: 'household', name: 'Family' }))
  const move = (id: string) =>
    run((sql) =>
      assignMembers(sql, owner, id, {
        version: 1,
        members: [{ memberId: leader.id, profileVersion: leader.profileVersion }],
        reason: 'Moved',
      }),
    )
  await assert.rejects(move(target.id), /Review leadership/)
  await assert.rejects(move(family.id), /supported unit/)
  assert.equal((await units()).find((unit) => unit.id === old.id)?.leaderId, leader.id)
})

test('registration, self-service and older clients preserve validated secondary assignments', async (t) => {
  const { run, register, units, secret } = await fixture(t)
  for (const fields of [
    { committee: 'Planning', additionalCommittees: ['  planning '] },
    { fellowship: 'Youth', additionalFellowships: ['Upper Room', 'UPPER  room'] },
    { additionalDepartments: ['Media'] },
    { department: 'Media', additionalDepartments: ['   '] },
    { committee: 'A', additionalCommittees: Array.from({ length: 50 }, (_, i) => String(i)) },
  ])
    await assert.rejects(register(fields))
  assert.equal((await units()).length, 0)
  const primary = { department: 'Media', committee: 'Planning', fellowship: 'Youth' }
  const member = await register({
    ...primary,
    additionalDepartments: [' Choir ', 'Welcome'],
    additionalCommittees: ['Building'],
    additionalFellowships: ['Students'],
  })
  assert.equal((await units()).length, 7)
  const building = (await units()).find((unit) => unit.name === 'Building')!
  const [joined] = await run((sql) => unitHistory(sql, building.id))
  assert.equal(joined.action, 'Joined')
  assert.equal(joined.date, member.registrationDate)
  const self: User = { id: 'personal', memberId: member.id, name: 'Ada John', role: 'member' }
  const edit = (user: User, fields: object) =>
    run((sql) =>
      saveMember(
        sql,
        user,
        secret,
        {
          ...profile,
          ...primary,
          reason: 'Edit',
          ...fields,
        },
        member.id,
      ),
    )
  await assert.rejects(edit(self, { additionalCommittees: [] }), { code: 403 })
  await assert.rejects(edit(self, { additionalDepartments: ['New team'] }), { code: 403 })
  const changed = await edit(self, { city: 'Lagos' })
  assert.deepEqual(changed.additionalDepartments, ['Choir', 'Welcome'])
  assert.deepEqual(changed.additionalCommittees, ['Building'])
  const cleared = await edit(owner, {
    profileVersion: changed.profileVersion,
    additionalDepartments: [],
  })
  assert.deepEqual(unitNames(cleared, 'department'), ['Media'])
  assert.deepEqual(cleared.additionalFellowships, ['Students'])
  const changes = await run((sql) => listMilestones(sql, owner, member.id))
  assert.equal(changes.filter((item) => item.kind === 'Assignment').length, 1)
  assert.ok(changes.some((item) => item.detail.includes('Choir, Welcome')))
})

test('secondary rosters follow renames and branch restrictions, support removal and preserve history', async (t) => {
  const { run, register, units } = await fixture(t)
  const member = await register({ branch: 'Central', zone: 'North', department: 'Music' })
  const create = (kind: string, name: string, branchId?: string) =>
    run((sql) => createUnit(sql, owner, { kind, name, branchId }))
  const east = await create('branch', 'East')
  const central = (await units()).find((u) => u.name === 'Central')!
  const music = (await units()).find((u) => u.name === 'Music')!
  const media = await create('department', 'Media', central.id)
  const eastZone = await create('zone', 'East district')
  const officer = await create('department', 'Protocol', east.id)
  const assign = (id: string, profileVersion?: number, action = 'assign') =>
    run((sql) =>
      assignMember(sql, owner, id, {
        memberId: member.id,
        action,
        profileVersion,
        reason: 'Roster review',
      }),
    )
  await assert.rejects(assign(officer.id), { code: 409 })
  const joined = await assign(media.id)
  assert.deepEqual(unitNames(joined, 'department'), ['Music', 'Media'])
  await assert.rejects(assign(media.id, joined.profileVersion), { code: 409 })
  await assert.rejects(assign(east.id, joined.profileVersion), { code: 409 })
  await assert.rejects(
    run((sql) => archiveUnit(sql, owner, media.id, { version: 1 })),
    { code: 409 },
  )
  await assert.rejects(
    run((sql) => changeUnit(sql, owner, media.id, { version: 1, branchId: east.id })),
    { code: 409 },
  )
  await run((sql) => changeUnit(sql, owner, media.id, { version: 1, name: 'Sound' }))
  const renamed = (await run((sql) => lookupMember(sql, member.id))).profile
  assert.deepEqual(unitNames(renamed, 'department'), ['Music', 'Sound'])
  await assert.rejects(assign(music.id, joined.profileVersion, 'remove'), { code: 409 })
  const promoted = await assign(music.id, renamed.profileVersion, 'remove')
  assert.equal(promoted.department, 'Sound')
  assert.equal(promoted.additionalDepartments, undefined)
  const moved = await assign(eastZone.id, promoted.profileVersion)
  assert.deepEqual(unitNames(moved, 'zone'), ['East district'])
  await assign(media.id, moved.profileVersion, 'remove')
  await run((sql) => archiveUnit(sql, owner, media.id, { version: 2 }))
  const log = await run((sql) => unitHistory(sql, media.id))
  assert.deepEqual(log.map((item) => item.action).sort(), ['Joined', 'Left'])
  assert.ok(log.every((e) => e.detail === 'Roster review'))
})

test('multiple leadership terms require current members, unique positions and valid dates', async (t) => {
  const { run, register, units, secret } = await fixture(t)
  const member = await register({ committee: 'Harvest', additionalCommittees: ['Planning'] })
  const other = await register({ firstName: 'Mike', committee: 'Planning' })
  const outsider = await register({ firstName: 'Jo' })
  const planning = async () => (await units()).find((u) => u.name === 'Planning')!
  const { id } = await planning()
  const date = lagosDay()
  const term = { version: 1, memberId: member.id, position: 'Chair', startDate: date }
  const submit = (body: object) => run((sql) => appoint(sql, owner, id, body))
  for (const fields of [
    { startDate: '2020-01-01' },
    { startDate: '2999-01-01' },
    { endDate: '2021-01-01' },
    { memberId: outsider.id },
  ])
    await assert.rejects(submit({ ...term, ...fields }))
  const first = await submit(term)
  await assert.rejects(submit({ ...term, version: first.version, position: ' chair ' }), { code: 409 })
  await assert.rejects(submit({ ...term, position: 'Secretary' }), { code: 409 })
  const next = await submit({
    ...term,
    version: first.version,
    memberId: other.id,
    position: 'Secretary',
  })
  assert.equal(next.appointments?.length, 2)
  await assert.rejects(
    run((sql) => changeUnit(sql, owner, id, { version: next.version, leaderId: null })),
    { code: 409 },
  )
  await run((sql) =>
    depart(sql, owner, secret, member.id, { kind: 'Transferred', date, detail: 'Moved away' }),
  )
  const after = await planning()
  assert.equal(after.leaderId, other.id)
  assert.deepEqual(
    after.appointments?.map((term) => term.position),
    ['Secretary'],
  )
  await run((sql) =>
    merge(sql, owner, outsider.id, { sourceId: other.id, reason: 'Duplicate' }, new Map()),
  )
  assert.equal((await planning()).leaderId, undefined)
  const history = await run((sql) => unitHistory(sql, id))
  for (const action of ['Joined', 'Appointed', 'Ended', 'Left'])
    assert.equal(history.filter((entry) => entry.action === action).length, 2)
  assert.ok(history.some((e) => e.memberName === 'Ada John' && e.detail === 'Chair'))
})

test('scheduled terms last through the final Lagos day and early endings do not expire twice', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-03-15T22:59:59Z') })
  const { run, register, units } = await fixture(t)
  const m = await register({ fellowship: 'Youth' })
  const [unit] = await units()
  const today = lagosDay()
  const submit = (body: object) => run((sql) => appoint(sql, owner, unit.id, body))
  const term = { memberId: m.id, position: 'President', startDate: today, endDate: today }
  const a = await submit({ ...term, version: unit.version })
  const b = await submit({ ...term, version: a.version, position: 'Treasurer' })
  assert.equal(b.appointments?.length, 2)
  await submit({ version: b.version, endId: b.appointments![1].id })
  assert.equal((await units())[0].leaderId, m.id)
  t.mock.timers.tick(1000)
  assert.equal((await units())[0].leaderId, undefined)
  const history = await run((sql) => unitHistory(sql, unit.id))
  assert.equal(history.filter((item) => item.action === 'Ended').length, 2)
  assert.equal(history.filter((item) => item.by === 'Scheduled expiry').length, 1)
  await submit({
    ...term,
    version: (await units())[0].version,
    startDate: lagosDay(),
    endDate: undefined,
  })
  assert.equal((await units())[0].appointments?.length, 1)
})

test('an optional category cannot be added through profile or roster while hidden', async (t) => {
  const { run, register } = await fixture(t)
  const unit = await run((sql) => createUnit(sql, owner, { kind: 'department', name: 'Choir' }))
  const branch = await run((sql) => createUnit(sql, owner, { kind: 'branch', name: 'North' }))
  await run((sql) =>
    updateOrgSettings(sql, owner, { version: 1, department: false, fellowship: false, branch: false }),
  )
  await assert.rejects(register({ department: 'Choir' }), { code: 409 })
  await assert.rejects(
    run((sql) => createUnit(sql, owner, { kind: 'fellowship', name: 'Youth' })),
    { code: 409 },
  )
  await assert.rejects(
    run((sql) => createUnit(sql, owner, { kind: 'zone', name: 'Area 1', branchId: branch.id })),
    { code: 409 },
  )
  const m = await register({ committee: 'Harvest' })
  await assert.rejects(
    run((sql) =>
      assignMember(sql, owner, unit.id, { action: 'assign', memberId: m.id, reason: 'Joined' }),
    ),
    { code: 409 },
  )
  await assert.rejects(
    run((sql) => changeUnit(sql, owner, unit.id, { name: 'Music', version: 1 })),
    { code: 409 },
  )
  await assert.rejects(
    run((sql) =>
      appoint(sql, owner, unit.id, {
        version: 1,
        memberId: m.id,
        position: 'Chair',
        startDate: lagosDay(),
      }),
    ),
    { code: 409 },
  )
})

test('legacy membership and leader dates are marked unknown and backfilled exactly once', async (t) => {
  const db = await openDatabase(undefined, ':memory:')
  t.after(() => db.close())
  const config = configuration({ GATHER_MODE: 'local' }, ':memory:')
  await db.transaction(async (sql) => {
    await sql.run(
      'CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)',
    )
    for (const [index, step] of schemaSteps.slice(0, 9).entries()) {
      await step(sql)
      await sql.run('INSERT INTO schema_migrations VALUES(?,?)', [index + 1, 'old'])
    }
    await sql.run("INSERT INTO settings (key_name,value) VALUES ('churchName','Test')")
    const m = await insertMember(sql, config.secret, { ...profile, id: 'CH-1', zone: 'North' })
    const u = { id: randomUUID(), kind: 'zone', name: 'North', leaderId: m.id, version: 1 }
    await sql.run('INSERT INTO org_units (id,kind,name,data) VALUES(?,?,?,?)', [
      u.id,
      u.kind,
      u.name,
      JSON.stringify(u),
    ])
    for (let i = 0; i < 2; i++) await migrate(sql, config, {})
    const [current] = await listUnits(sql)
    assert.equal(current.leaderId, m.id)
    assert.equal(current.appointments?.[0].startDate, undefined)
    const log = await unitHistory(sql, u.id)
    assert.deepEqual(log.map((e) => e.action).sort(), ['Appointed', 'Existing member'])
    assert.ok(log.every((e) => e.date === ''))
    const cleared = await appoint(sql, owner, u.id, { version: 1, endId: current.appointments![0].id })
    assert.equal(cleared.leaderId, undefined)
  }, true)
})

test('unit history and leadership changes remain private to administrators', async (t) => {
  const app = await createApp({ sqlitePath: ':memory:', env: { NODE_ENV: 'test', GATHER_MODE: 'demo' } })
  t.after(() => app.close())
  const initial = await app.inject({ url: '/api/bootstrap' })
  const unit = initial.json<Bootstrap>().units!.find((u) => u.name === 'Choir')!
  const url = '/api/units/' + unit.id
  const login = await app.inject({
    method: 'POST',
    url: '/api/login',
    payload: { username: 'leader', password: 'demo-church' },
  })
  const cookies = { church_session: login.cookies[0].value }
  assert.equal((await app.inject({ url: url + '/history', cookies })).statusCode, 403)
  assert.equal(
    (await app.inject({ method: 'POST', url: url + '/assignments', cookies, payload: {} })).statusCode,
    403,
  )
  assert.equal(
    (await app.inject({ method: 'POST', url: url + '/appointments', cookies, payload: {} })).statusCode,
    403,
  )
  const response = await app.inject({
    url: url + '/history',
    cookies: { church_session: initial.cookies[0].value },
  })
  assert.equal(response.statusCode, 200)
  assert.ok(response.json().length > 0)
})
