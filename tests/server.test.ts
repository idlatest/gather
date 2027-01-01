import { strict as assert } from 'node:assert'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { test, type TestContext } from 'node:test'
import { createApp } from '../server/app'
import { lagosDay } from '../server/store'
import type { Bootstrap, CheckIn, Member, SyncResult } from '../shared/types'

const registration = {
  firstName: 'Tosin',
  surname: 'Adesuyi',
  registrationType: 'New Member',
  status: 'New Member',
  phone: '0803 987 6543',
  registrationDate: lagosDay(),
  consent: true,
  signature: 'Tosin Adesuyi',
  signedDate: lagosDay(),
}

async function fixture(t: TestContext) {
  const app = await createApp({ sqlitePath: ':memory:', env: { NODE_ENV: 'test', GATHER_MODE: 'demo' } })
  t.after(() => app.close())
  const res = await app.inject({ url: '/api/bootstrap' })
  assert.equal(res.statusCode, 200)
  const initial = res.json<Bootstrap>()
  const admin = res.cookies[0]!.value
  function as(token: string) {
    const perform = async (
      method: 'GET' | 'POST' | 'PATCH',
      url: string,
      payload?: object,
      code = 200,
    ) => {
      const response = await app.inject({
        method,
        url: '/api/' + url,
        payload,
        cookies: { church_session: token },
      })
      assert.equal(response.statusCode, code, response.body.slice(0, 120))
      return response
    }
    return {
      get: async (url: string, code = 200) => (await perform('GET', url, undefined, code)).json(),
      post: async (url: string, data: object, code = 200) =>
        (await perform('POST', url, data, code)).json(),
      patch: async (url: string, data: object, code = 200) =>
        (await perform('PATCH', url, data, code)).json(),
      snapshot: async () => (await perform('GET', 'bootstrap')).json<Bootstrap>(),
    }
  }
  async function login(username: string) {
    const response = await app.inject({
      method: 'POST',
      url: '/api/login',
      payload: { username, password: 'demo-church' },
    })
    assert.equal(response.statusCode, 200)
    return as(response.cookies[0]!.value)
  }
  return { app, initial, admin: as(admin), login }
}

test('sessions, production configuration and cross-origin requests fail closed', async (t) => {
  await assert.rejects(createApp({ env: { NODE_ENV: 'production' } }), /DATABASE_URL/)
  await assert.rejects(createApp({ env: { NODE_ENV: 'test', API_HOST: '0.0.0.0' } }), /loopback/)
  const { app, admin } = await fixture(t)
  const compressed = await app.inject({
    url: '/api/bootstrap',
    headers: { 'accept-encoding': 'gzip, br' },
  })
  assert.equal(compressed.headers['content-encoding'], 'gzip')
  assert.match(String(compressed.headers['cache-control']), /no-store/)
  assert.equal(JSON.parse(gunzipSync(compressed.rawPayload).toString()).members.length, 278)
  const unauth = await app.inject({ method: 'POST', url: '/api/events', payload: {} })
  assert.equal(unauth.statusCode, 401)
  const rejected = await app.inject({
    method: 'POST',
    url: '/api/login',
    payload: { username: 'admin', password: 'bad' },
  })
  assert.equal(rejected.statusCode, 401)
  const crossOrigin = await app.inject({
    method: 'POST',
    url: '/api/login',
    headers: { origin: 'https://other.invalid' },
    payload: {},
  })
  assert.equal(crossOrigin.statusCode, 403)
  const gate = await app.inject({ url: '/api/bootstrap', headers: { host: 'other.invalid' } })
  assert.equal(gate.statusCode, 403)
  await admin.post('logout', {})
  await admin.get('bootstrap', 401)
  const signedOut = await app.inject({
    url: '/api/bootstrap',
    cookies: { church_session: 'signed-out' },
  })
  assert.equal(signedOut.statusCode, 401)
})

test('shared phones or names need a reviewed exception and never bypass the unique email check', async (t) => {
  const { admin, login } = await fixture(t)
  const first = await admin.post('members', { ...registration, email: 'tosin@example.org' })
  const duplicateOverrideReason = 'Checked separate family records'
  const second = {
    ...registration,
    firstName: 'Kelechi',
    phone: '+2348039876543',
    signature: 'Kelechi Adesuyi',
  }
  await admin.post('members', second, 409)
  await admin.post('members', { ...second, duplicateOverrideReason: 'short' }, 400)
  await admin.post('members', { ...second, duplicateOverrideReason, email: 'TOSIN@example.org' }, 409)
  const saved = await admin.post('members', { ...second, duplicateOverrideReason })
  assert.notEqual(first.id, saved.id)
  assert.equal('duplicateOverrideReason' in saved, false)
  await admin.patch('members/' + saved.id, { ...second, zone: 'South', reason: 'Corrected zone' })
  const third = await admin.post('members', {
    ...registration,
    phone: '08100001111',
    duplicateOverrideReason,
  })
  const data = await admin.snapshot()
  const reviewed = data.audit.filter((entry) => entry.action === 'Duplicate match reviewed')
  assert.equal(reviewed.length, 2)
  for (const member of [saved, third]) {
    assert.ok(
      reviewed.some(
        (e) =>
          e.detail.includes(member.id) &&
          e.detail.includes(first.id) &&
          e.detail.includes(duplicateOverrideReason),
      ),
    )
  }
  const self = await login('member')
  const { id, publicId, qrHash, ...profile } = (await self.snapshot()).members[0]!
  await self.patch(
    'members/' + id,
    { ...profile, phone: registration.phone, duplicateOverrideReason, reason: 'Phone change' },
    403,
  )
})

test('confidence checks enforce identity conflicts on registration and edits without exposing details', async (t) => {
  const { admin, login } = await fixture(t)
  const original = { ...registration, middleName: 'James', dob: '1985-02-09' }
  const first = await admin.post('members', original)
  const duplicateOverrideReason = 'Checked both signed declarations'
  const namesake = { ...registration, middleName: 'Peter', dob: '1983-03-10', phone: '08032105678' }
  const second = await admin.post('members', namesake)
  const blocked = await admin.post(
    'members',
    { ...original, phone: '+2348039876543', duplicateOverrideReason },
    409,
  )
  assert.match(blocked.error, /Very high confidence.*All three names/)
  assert.ok(blocked.error.includes(first.publicId))
  await admin.patch(
    'members/' + second.id,
    { ...original, reason: 'Updated details', duplicateOverrideReason },
    409,
  )
  const typo = { ...original, firstName: 'Tossin', phone: '07000011122' }
  const conflict = await admin.post('members', typo, 409)
  assert.match(conflict.error, /High confidence.*Similar name.*date of birth/)
  const saved = await admin.post('members', { ...typo, duplicateOverrideReason })
  const reviewed = (await admin.snapshot()).audit.filter((e) => e.action === 'Duplicate match reviewed')
  assert.equal(reviewed.length, 1)
  assert.match(reviewed[0].detail, /High confidence/)
  assert.ok(reviewed[0].detail.includes(saved.id))
  assert.doesNotMatch(reviewed[0].detail, /1985|07000011122|James/)
  const self = await login('member')
  const { id, publicId, qrHash, ...profile } = (await self.snapshot()).members[0]!
  const privateError = await self.patch(
    'members/' + id,
    { ...profile, phone: original.phone, reason: 'Changed number' },
    403,
  )
  assert.doesNotMatch(privateError.error, /COC-|CH-|duplicate|Tosin/)
})

test('consent, normalization, member edits and self-service authorization', async (t) => {
  const { admin, login } = await fixture(t)
  await admin.post('members', { ...registration, consent: false }, 400)
  await admin.post('members', { ...registration, signature: undefined }, 400)
  await admin.post('members', { ...registration, id: 'CH-000001' }, 400)
  await admin.post('members', { ...registration, publicId: 'COC-4827-KM' }, 400)
  const member = (await admin.post('members', registration)) as Member
  assert.match(member.id, /^CH-\d{6}$/)
  await admin.post('members', { ...registration, firstName: 'Someone', phone: '+2348039876543' }, 409)
  await admin.post(
    'members',
    { ...registration, firstName: 'adesúyi', surname: 'TOSIN', phone: undefined },
    409,
  )
  await admin.patch('members/' + member.id, { ...registration, status: 'Transferred' }, 400)
  await admin.patch('members/' + member.id, {
    ...registration,
    status: 'Transferred',
    reason: 'Moving away',
  })
  await admin.get('members/' + member.id + '/card', 409)
  const self = await login('member')
  const own = await self.snapshot()
  assert.equal(own.members.length, 1)
  assert.ok(own.attendance.every((a) => a.memberId === own.user.memberId))
  assert.equal(own.tasks.length + own.audit.length, 0)
  await self.get('members/' + member.id + '/card', 403)
  const { id, publicId, qrHash, ...profile } = own.members[0]!
  await self.get('members/' + id + '/card')
  await self.patch('members/' + id, { ...profile, status: 'On Leave', reason: 'testing' }, 403)
  await self.patch('members/' + id, { ...profile, phone: '08000009999', reason: 'Number changed' }, 403)
  await self.post('portal/requests', {
    kind: 'Profile correction',
    field: 'phone',
    value: '08000009999',
  })
  const [request] = await admin.get('portal/requests')
  assert.equal((await self.snapshot()).members[0].phone, profile.phone)
  await admin.post('portal/requests/' + request.id + '/decision', { approve: true, verified: true })
  const updated = (await self.snapshot()).members[0]
  assert.equal(updated.phone, '08000009999')
  assert.equal(updated.publicId, publicId)
})

test('distant members have working cards and private, editable origin details', async (t) => {
  const { admin, login } = await fixture(t)
  const distant = {
    ...registration,
    registrationType: 'Distant Member',
    status: 'Active Member',
    state: 'Lagos',
    stateOfOrigin: 'Ogun',
    lga: 'Abeokuta South',
  }
  await admin.post('members', { ...distant, status: 'Visitor' }, 400)
  for (const key of ['stateOfOrigin', 'lga']) {
    await admin.post('members', { ...distant, [key]: 'x'.repeat(121) }, 400)
  }
  const person = (await admin.post('members', distant)) as Member
  const path = 'members/' + person.id
  const token = (await admin.get(path + '/card')).token
  const saved = (await admin.snapshot()).members.find((m) => m.id === person.id)!
  assert.equal(saved.state, 'Lagos')
  assert.equal(saved.stateOfOrigin, 'Ogun')
  assert.equal(saved.lga, 'Abeokuta South')
  assert.equal(saved.registrationType, 'Distant Member')
  for (const role of ['attendance', 'pastor']) {
    const session = await login(role)
    const limited = (await session.snapshot()).members.find((m) => m.id === person.id)!
    assert.equal(limited.registrationType, 'Distant Member')
    assert.ok(!('lga' in limited) && !('stateOfOrigin' in limited))
  }
  const edited = await admin.patch(path, { ...distant, lga: 'Abeokuta North', reason: 'Correct area' })
  assert.equal(edited.lga, 'Abeokuta North')
  assert.equal(edited.stateOfOrigin, 'Ogun')
  assert.equal(edited.publicId, person.publicId)
  assert.equal((await admin.get(path + '/card')).token, token)
})

test('concurrent stations resolve duplicates, permit a second service and preserve corrections on retry', async (t) => {
  const { admin, login } = await fixture(t)
  const station = await login('attendance')
  const memberId = 'CH-000001'
  const events = await Promise.all(
    ['08:00', '10:00'].map((time) =>
      admin.post('events', { name: 'Special meeting', date: lagosDay(), time, type: 'Special' }),
    ),
  )
  const eventId = events[0].id
  const input: CheckIn = {
    id: randomUUID(),
    memberId,
    eventId,
    method: 'Manual',
    station: 'Entrance',
    at: new Date().toISOString(),
  }
  const submit = async (record: CheckIn) =>
    (await station.post('sync', { userId: 'attendance', records: [record] })).results[0] as SyncResult
  await station.post('sync', { userId: 'admin', records: [input] }, 403)
  const results = await Promise.all(
    [input, { ...input, id: randomUUID(), station: 'North' }].map(submit),
  )
  assert.deepEqual(results.map((r) => r.status).sort(), ['accepted', 'duplicate'])
  assert.equal(results[0]?.record?.id, results[1]?.record?.id)
  assert.equal((await submit({ ...input, eventId: events[1].id })).status, 'rejected')
  assert.equal((await submit({ ...input, eventId: events[1].id, id: randomUUID() })).status, 'accepted')
  const change = {
    action: 'remove',
    memberId,
    eventId,
    attendanceId: results[0]?.record?.id,
    reason: 'Incorrect service',
  }
  assert.deepEqual(await station.post('corrections', change), { requested: true })
  assert.equal((await submit(input)).status, 'duplicate')
  const request = (await admin.snapshot()).correctionRequests![0]!
  assert.equal(request.attendanceId, change.attendanceId)
  await admin.post('corrections', { ...change, requestId: request.id })
  assert.equal((await submit(input)).status, 'rejected')
  const stale = await submit({ ...input, id: randomUUID(), station: 'Offline station' })
  assert.equal(stale.status, 'rejected')
  assert.match(stale.reason!, /corrected after/)
  await admin.post('corrections', { action: 'add', eventId, memberId, reason: 'Confirmed' })
  const data = await admin.snapshot()
  assert.deepEqual(data.correctionRequests, [])
  assert.equal(data.attendance.filter((r) => r.memberId === memberId && r.eventId === eventId).length, 1)
  assert.ok(data.audit.some((e) => e.action === 'Correction requested'))
  assert.equal(data.audit.filter((e) => e.action === 'Attendance corrected').length, 2)
})

test('pending corrections are private, require an exact match and cannot be reviewed twice', async (t) => {
  const { admin, login, initial } = await fixture(t)
  const attendance = await login('attendance')
  const pastor = await login('pastor')
  const system = await login('system')
  const item = {
    action: 'add',
    eventId: initial.events.find((e) => e.date === lagosDay())!.id,
    memberId: 'CH-000001',
    reason: 'Confirmed on the backup list',
  }
  await attendance.post('corrections', item)
  await attendance.post('corrections', item, 409)
  const queue = (await admin.snapshot()).correctionRequests!
  assert.equal(queue.length, 1)
  assert.equal(queue[0]!.by, 'Michael Lawal')
  assert.equal(queue[0]!.reason, item.reason)
  assert.equal((await pastor.snapshot()).correctionRequests, undefined)
  assert.equal((await attendance.snapshot()).correctionRequests, undefined)
  assert.deepEqual((await system.snapshot()).correctionRequests, queue)
  const requestId = queue[0]!.id
  const path = 'corrections/' + requestId + '/dismiss'
  const review = { ...item, requestId, reason: 'Validated by service lead' }
  await attendance.post('corrections', review, 403)
  await attendance.post(path, { reason: 'Test' }, 403)
  await pastor.post(path, { reason: 'Test' }, 403)
  await admin.post('corrections', { ...review, memberId: 'CH-000002' }, 409)
  await admin.post(path, { reason: '' }, 400)
  assert.deepEqual((await admin.snapshot()).correctionRequests, queue)
  await system.post('corrections', review)
  await admin.post('corrections', review, 409)
  await admin.post(path, { reason: 'Already reviewed' }, 409)
  const updated = await admin.snapshot()
  assert.deepEqual(updated.correctionRequests, [])
  assert.ok(
    updated.audit.some((e) => e.action === 'Attendance corrected' && e.detail.includes(requestId)),
  )
  const found = updated.attendance.find(
    (r) => r.eventId === item.eventId && r.memberId === item.memberId,
  )!
  const removal = { ...item, action: 'remove', attendanceId: found.id }
  await attendance.post('corrections', removal)
  const pending = (await admin.snapshot()).correctionRequests![0]!
  await admin.post('corrections/' + pending.id + '/dismiss', { reason: 'Attendance was confirmed' })
  await admin.post('corrections', { ...removal, requestId: pending.id }, 409)
  const complete = await admin.snapshot()
  assert.deepEqual(complete.correctionRequests, [])
  assert.ok(complete.attendance.some((row) => row.id === found.id))
  assert.ok(
    complete.audit.some((e) => e.action === 'Correction dismissed' && e.detail.includes(pending.id)),
  )
})

test('QR proofs are verified at synchronization and not sent back in history or audit', async (t) => {
  const { admin, initial } = await fixture(t)
  const member = initial.members[0]!
  const eventId = initial.events.find((e) => e.date === lagosDay())!.id
  const { token: old } = await admin.get('members/' + member.id + '/card')
  assert.equal(createHash('sha256').update(old).digest('hex'), member.qrHash)
  const { token } = await admin.post('members/' + member.id + '/reissue', {})
  assert.notEqual(token, old)
  const base = {
    eventId,
    memberId: member.id,
    method: 'QR',
    at: new Date().toISOString(),
    station: 'Main',
  }
  const records = [
    { ...base, token: old },
    { ...base, qrHash: member.qrHash },
    { ...base, token, at: '2000-10-01T05:00:00Z' },
    { ...base, token },
  ].map((r) => ({ ...r, id: randomUUID() }))
  const { results } = await admin.post('sync', { userId: 'admin', records })
  assert.deepEqual(
    results.map((r: SyncResult) => r.status),
    ['rejected', 'rejected', 'rejected', 'accepted'],
  )
  assert.ok(!JSON.stringify(results).includes(token))
  assert.ok(!JSON.stringify(await admin.snapshot()).includes(token))
})

test('department, pastoral and care access is scoped on the server', async (t) => {
  const { admin, login, initial } = await fixture(t)
  const attendance = await login('attendance')
  const roster = await attendance.snapshot()
  assert.ok(roster.members.every((m) => m.qrHash && !m.email && !m.phone && !m.emergencyName && !m.dob))
  assert.deepEqual(roster.tasks, [])
  await attendance.get('members/CH-000001/card', 403)
  await attendance.post('members', registration, 403)
  const leader = await login('leader')
  const scoped = await leader.snapshot()
  assert.ok(scoped.members.length && scoped.members.length < initial.members.length)
  assert.ok(scoped.members.every((m) => m.department === scoped.user.unit && !m.phone && !m.qrHash))
  assert.ok(scoped.attendance.every((a) => scoped.members.some((m) => m.id === a.memberId)))
  assert.equal(scoped.tasks.length + scoped.officers.length + scoped.audit.length, 0)
  const exposedFields = new Set([
    'id',
    'publicId',
    'firstName',
    'surname',
    'registrationDate',
    'registrationType',
    'status',
    'zone',
    'department',
    'fellowship',
    'committee',
  ])
  assert.ok(scoped.members.every((m) => Object.keys(m).every((key) => exposedFields.has(key))))
  const pastor = await login('pastor')
  const overview = await pastor.snapshot()
  assert.ok(overview.members.every((m) => Object.keys(m).every((key) => exposedFields.has(key))))
  assert.ok(overview.members.every((m) => !m.email && !m.phone && !m.dob && !m.qrHash))
  assert.equal(overview.tasks.length, initial.tasks.length)
  const created = await pastor.post('tasks', {
    memberId: 'CH-000001',
    officer: 'care',
    due: lagosDay(),
    reason: 'Welcome',
  })
  const care = await login('care')
  const assigned = await care.snapshot()
  assert.ok(assigned.tasks.every((t) => t.officer === 'care'))
  assert.ok(assigned.members.every((m) => assigned.tasks.some((t) => t.memberId === m.id)))
  assert.ok(
    assigned.members.every(
      (m) => !m.dob && !m.qrHash && !m.emergencyName && (!m.phone || m.contactConsent),
    ),
  )
  assert.deepEqual(assigned.attendance, [])
  await care.patch(
    'tasks/' + initial.tasks.find((t) => t.officer === 'care2')!.id,
    { outcome: 'Denied' },
    404,
  )
  await care.patch('tasks/' + created.id, { officer: 'care2' }, 403)
  await care.patch('tasks/' + created.id, { status: 'Completed' }, 400)
  await care.patch('tasks/' + created.id, { status: 'Completed', outcome: 'Welcomed' })
  await admin.patch('tasks/' + created.id, { officer: 'care2' })
  assert.ok(!(await care.snapshot()).tasks.some((t) => t.id === created.id))
})

test('reviewed merges carry history and assignments without double counting', async (t) => {
  const { admin, initial } = await fixture(t)
  const target = 'CH-000002',
    source = 'CH-000004'
  const eventIds = new Set(
    initial.attendance.filter((r) => [target, source].includes(r.memberId)).map((r) => r.eventId),
  )
  await admin.post('members/' + target + '/merge', { sourceId: source, reason: 'Confirmed duplicate' })
  const data = await admin.snapshot()
  assert.equal(data.members.length, initial.members.length - 1)
  assert.equal(data.attendance.filter((r) => r.memberId === target).length, eventIds.size)
  assert.ok(!data.attendance.some((a) => a.memberId === source))
  assert.ok(data.tasks.some((task) => task.id === 'care-4' && task.memberId === target))
  await admin.get('members/' + source + '/card', 404)
  assert.ok(data.audit.some((e) => e.action === 'Members merged' && e.detail.includes(source)))
})

test('restart preserves durable demo records and card credentials', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'church-records-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const options = { sqlitePath: join(dir, 'test.db'), env: { NODE_ENV: 'test', GATHER_MODE: 'demo' } }
  const app = await createApp(options)
  const first = await app.inject({ url: '/api/bootstrap' })
  const res = await app.inject({
    method: 'POST',
    url: '/api/members',
    payload: registration,
    cookies: { church_session: first.cookies[0]!.value },
  })
  assert.equal(res.statusCode, 200)
  const member = res.json<Member>()
  const login = await app.inject({
    method: 'POST',
    url: '/api/login',
    payload: { username: 'attendance', password: 'demo-church' },
  })
  const eventId = first.json<Bootstrap>().events.find((event) => event.date === lagosDay())!.id
  const request = await app.inject({
    method: 'POST',
    url: '/api/corrections',
    cookies: { church_session: login.cookies[0]!.value },
    payload: { action: 'add', memberId: member.id, eventId, reason: 'Paper attendance entry' },
  })
  assert.equal(request.statusCode, 200)
  await app.close()
  const second = await createApp(options)
  t.after(() => second.close())
  const current = (await second.inject({ url: '/api/bootstrap' })).json<Bootstrap>()
  assert.equal(current.members.find((m) => m.id === member.id)?.qrHash, member.qrHash)
  assert.equal(current.correctionRequests?.[0]?.memberId, member.id)
})
