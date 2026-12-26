import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { createApp } from '../server/app'
import { openDatabase } from '../server/database'
import { schema, insertMember, lagosDay } from '../server/store'
import { accountSchema } from '../server/accounts'
import { migrate } from '../server/migrations'
import { configuration } from '../server/config'
import { listUnits } from '../server/organization'
import type { Bootstrap, Member, Milestone, OrgUnit } from '../shared/types'
import { celebrations } from '../src/features/milestones'

const profile = {
  firstName: 'Mary',
  surname: 'Test',
  registrationType: 'Existing Member',
  status: 'Active Member',
  signature: 'Mary Test',
  signedDate: '2023-12-12',
  registrationDate: '2023-12-12',
  consent: true,
  branch: 'Central',
  department: 'Music',
  household: 'Test Family',
  dob: '1992-02-29',
  anniversary: '2015-02-28',
} as const

async function fixture(t: TestContext) {
  const code = randomUUID()
  const app = await createApp({
    env: { GATHER_MODE: 'local', SETUP_CODE: code },
    sqlitePath: ':memory:',
  })
  t.after(() => app.close())
  const owner = await app.inject({
    method: 'POST',
    url: '/api/setup',
    payload: {
      churchName: 'Church',
      name: 'Admin',
      id: 'owner',
      password: randomUUID(),
      setupCode: code,
    },
  })
  assert.equal(owner.statusCode, 200)
  function session(cookie: string) {
    return async function call<T = unknown>(
      url: string,
      body?: object,
      status = 200,
      method: 'GET' | 'POST' | 'PATCH' = body ? 'POST' : 'GET',
    ): Promise<T> {
      const res = await app.inject({
        method,
        url: '/api/' + url,
        payload: body,
        cookies: { gather_local: cookie },
      })
      assert.equal(res.statusCode, status, url + ' ' + res.body.slice(0, 92))
      return res.json<T>()
    }
  }
  const api = session(owner.cookies[0]!.value)
  const member = await api<Member>('members', profile)
  const snapshot = () => api<Bootstrap>('bootstrap')
  async function staff(id: string, fields: object) {
    const password = randomUUID()
    await api('accounts', { name: 'Test user', password, id, ...fields })
    const login = await app.inject({
      method: 'POST',
      url: '/api/login',
      payload: { username: id, password },
    })
    const update = await app.inject({
      method: 'POST',
      url: '/api/password',
      payload: { currentPassword: password, password: randomUUID() },
      cookies: { gather_local: login.cookies[0]!.value },
    })
    assert.equal(update.statusCode, 200)
    return session(update.cookies[0].value)
  }
  return { api, member, snapshot, staff, path: 'members/' + member.id }
}
test('older profiles populate the directory exactly once, preserving similar household names', async (t) => {
  const db = await openDatabase(undefined, ':memory:')
  t.after(() => db.close())
  const config = configuration({ GATHER_MODE: 'local' }, ':memory:')
  await db.transaction(async (sql) => {
    await schema(sql)
    await accountSchema(sql)
    await sql.run("INSERT INTO settings(key_name,value) VALUES ('churchName','First Church')")
    await sql.run(
      'CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY,applied_at TEXT NOT NULL)',
    )
    await sql.run("INSERT INTO schema_migrations VALUES (1,'initial'),(2,'initial')")
    for (const [index, household] of ['Okoro', 'OKORO'].entries())
      await insertMember(sql, config.secret, { ...profile, id: 'm' + index, household })
    for (let i = 0; i < 2; i++) await migrate(sql, config, {})
    const units = await listUnits(sql)
    assert.deepEqual(
      units
        .filter((u) => u.kind === 'household')
        .map((u) => u.name)
        .sort(),
      ['OKORO', 'Okoro'],
    )
    assert.equal(units.length, 4)
  }, true)
})
test('branch constraints, stale directory changes and account scope follow real enrollment', async (t) => {
  const { api, member, snapshot, staff, path } = await fixture(t)
  const { units } = await snapshot()
  assert.ok(units)
  const branch = units.find((u) => u.kind === 'branch')!
  const music = units.find((u) => u.kind === 'department')!
  const route = 'units/' + music.id
  const leader = await staff('choir', { role: 'leader', unit: 'Music' })
  const first = await leader<Bootstrap>('bootstrap')
  assert(!first.units && !first.members[0].household && !first.members[0].anniversary)
  await leader('units', { kind: 'zone', name: 'Restricted' }, 403)
  await leader(path + '/milestones', undefined, 403)
  await api('units', { kind: 'fellowship', name: 'music' }, 409)
  await api(route + '/archive', { version: music.version }, 409)
  const scoped = await api<OrgUnit>(
    route,
    { version: music.version, branchId: branch.id, leaderId: member.id },
    200,
    'PATCH',
  )
  await api(route, { version: music.version, name: 'Bad rename' }, 409, 'PATCH')
  await api(
    'units/' + branch.id + '/members',
    { action: 'remove', memberId: member.id, reason: 'Move' },
    409,
  )
  await api('members', { ...profile, branch: 'Different', firstName: 'Tom' }, 409)
  assert(!(await snapshot()).units?.some((u) => u.name === 'Different'))
  await api(route, { version: scoped.version, name: 'Choir' }, 200, 'PATCH')
  await leader('bootstrap', undefined, 401)
  assert.equal(
    (await api<{ id: string; unit?: string }[]>('accounts')).find((a) => a.id === 'choir')?.unit,
    'Choir',
  )
  const current = (await snapshot()).members[0]
  assert.equal(current.department, 'Choir')
  await api(route + '/members', { action: 'remove', memberId: member.id, reason: 'Moving' }, 409)
  await api(route + '/members', {
    action: 'remove',
    memberId: member.id,
    reason: 'Moving',
    profileVersion: current.profileVersion,
  })
  assert.equal((await snapshot()).units?.find((u) => u.id === music.id)?.leaderId, undefined)
})
test('milestones, self-service privacy and departure preserve the historical register and revoke old credentials', async (t) => {
  const { api, member, snapshot, staff, path } = await fixture(t)
  const self = await staff('self', { role: 'member', memberId: member.id })
  const card = await api<{ token: string }>(path + '/card')
  await self(path, { ...profile, household: 'Other family', reason: 'Change' }, 403, 'PATCH')
  const milestone = { kind: 'Baptism', date: '2024-03-14', detail: 'Recorded at Central' }
  await self(path + '/milestones', milestone, 403)
  await api(path + '/milestones', milestone)
  const current = (await snapshot()).members[0]
  assert.equal(current.baptismYear, '2024')
  await api(path + '/milestones', { ...milestone, profileVersion: current.profileVersion }, 409)
  assert((await self<Milestone[]>(path + '/milestones')).every((m) => !m.detail && !m.by))
  const service = await api<{ id: string }>('events', {
    name: 'Worship',
    date: lagosDay(),
    time: '09:00',
    type: 'Special',
  })
  const workspaceId = (await snapshot()).workspace?.workspaceId
  await api('sync', {
    workspaceId,
    userId: 'owner',
    records: [
      {
        id: randomUUID(),
        eventId: service.id,
        memberId: member.id,
        method: 'QR',
        station: 'Desk',
        at: new Date().toISOString(),
        token: card.token,
      },
    ],
  })
  const change = {
    kind: 'Exited',
    date: lagosDay(),
    detail: 'Exit confirmed',
    profileVersion: current.profileVersion,
  }
  await api(path + '/departure', { ...change, date: '2020-01-01' }, 400)
  const exited = await api<Member>(path + '/departure', change)
  assert.equal(exited.status, 'Exited')
  await self('bootstrap', undefined, 401)
  await api(path + '/card', undefined, 409)
  assert.equal((await snapshot()).attendance.length, 1)
  assert(
    (await api<Milestone[]>(path + '/milestones')).some(
      (m) => m.kind === 'Exit' && m.detail.includes(change.detail),
    ),
  )
  await api(
    path,
    { ...profile, profileVersion: exited.profileVersion, baptismYear: '2024', reason: 'Reinstatement' },
    200,
    'PATCH',
  )
  assert.notEqual((await api<{ token: string }>(path + '/card')).token, card.token)
  await self('bootstrap', undefined, 401)
})
test('calendar groups recurring dates, observes leap birthdays and excludes former members and visitors', () => {
  const member: Member = { ...profile, id: 'CH-000001' }
  assert.equal(celebrations([member], '2028-02').get('2028-02-29')?.length, 1)
  const entries = celebrations(
    [
      member,
      { ...member, status: 'Transferred' },
      { ...member, status: 'Exited' },
      { ...member, status: 'Visitor' },
    ],
    '2027-02',
  ).get('2027-02-28')
  assert.equal(entries?.length, 2)
  assert(entries?.some((e) => e.kind === 'Birthday' && e.leap))
  assert.equal(celebrations([member], '2027-03').size, 0)
})

test('secondary unit accounts see only the assigned roster, with no inherited rights', async (t) => {
  const { api, snapshot, staff, member, path } = await fixture(t)
  const before = await snapshot()
  const changed = await api<Member>(
    path,
    {
      ...profile,
      profileVersion: member.profileVersion,
      additionalDepartments: ['Media'],
      committee: 'Planning',
      reason: 'Welcome team',
    },
    200,
    'PATCH',
  )
  const media = (await snapshot()).units!.find((u) => u.name === 'Media')!
  const leader = await staff('media-officer', { role: 'leader', unit: 'Media' })
  const result = await leader<Bootstrap>('bootstrap')
  assert.deepEqual(
    result.members.map((m) => m.id),
    [member.id],
  )
  assert.equal(result.members[0].department, 'Media')
  assert.equal(result.members[0].committee, undefined)
  assert.equal(result.members[0].additionalDepartments, undefined)
  await leader('units/' + media.id + '/history', undefined, 403)
  const settings = { ...before.orgSettings, department: false }
  await leader('organization/settings', settings, 403, 'PATCH')
  await api('organization/settings', settings, 409, 'PATCH')
  await api('units/' + media.id + '/members', {
    action: 'remove',
    memberId: member.id,
    profileVersion: changed.profileVersion,
    reason: 'Transferred teams',
  })
  assert.equal((await leader<Bootstrap>('bootstrap')).members.length, 0)
  assert.equal((await snapshot()).members[0].department, 'Music')
})

test('departure retains historical assignments for administrators and revokes unit visibility', async (t) => {
  const { api, snapshot, staff, member, path } = await fixture(t)
  const changed = await api<Member>(
    path,
    {
      ...profile,
      profileVersion: member.profileVersion,
      additionalDepartments: ['Media'],
      reason: 'Joined Media',
    },
    200,
    'PATCH',
  )
  const leader = await staff('media-officer', { role: 'leader', unit: 'Media' })
  assert.equal((await leader<Bootstrap>('bootstrap')).members.length, 1)
  await api(path + '/departure', {
    kind: 'Transferred',
    date: lagosDay(),
    detail: 'Moved to another church',
    profileVersion: changed.profileVersion,
  })
  assert.deepEqual((await leader<Bootstrap>('bootstrap')).members, [])
  assert.deepEqual((await snapshot()).members[0].additionalDepartments, ['Media'])
})
