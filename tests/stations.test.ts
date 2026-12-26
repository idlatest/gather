import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { createApp } from '../server/app'
import { lagosDay } from '../server/store'
import type {
  Bootstrap,
  CheckIn,
  Desk,
  DeskStatus,
  Member,
  Service,
  SyncResult,
  Workspace,
} from '../shared/types'

test('station administration, heartbeat scope and paused offline batches', async (t) => {
  let setupCode = ''
  const app = await createApp({
    sqlitePath: ':memory:',
    env: { NODE_ENV: 'test', GATHER_MODE: 'local' },
    onSetup(code) {
      setupCode = code
    },
  })
  t.after(() => app.close())

  function browser() {
    const cookies: Record<string, string> = {}
    async function send(
      method: 'GET' | 'PATCH' | 'POST',
      path: string,
      expected: number,
      payload?: object,
      headers?: Record<string, string>,
    ) {
      const reply = await app.inject({ method, url: '/api/' + path, payload, cookies, headers })
      assert.equal(reply.statusCode, expected, method + ' ' + path + ' returned ' + reply.statusCode)
      for (const cookie of reply.cookies) cookies[cookie.name] = cookie.value
      return reply
    }
    return {
      get: (path: string, status = 200, headers?: Record<string, string>) =>
        send('GET', path, status, undefined, headers),
      post: (path: string, payload: object, status = 200) => send('POST', path, status, payload),
      patch: (id: string, payload: object, status = 200) =>
        send('PATCH', 'stations/' + id, status, payload),
    }
  }
  const guest = browser()
  const owner = browser()
  await owner.post('setup', {
    setupCode,
    id: 'owner',
    name: 'Test Owner',
    password: 'test owner phrase',
    churchName: 'Test Assembly',
  })
  const { workspaceId } = (await guest.get('workspace')).json<Workspace>()
  const date = lagosDay()
  const event = (
    await owner.post('events', { name: 'Test Service', date, type: 'Special', time: '08:00' })
  ).json<Service>()
  async function register(firstName: string) {
    return (
      await owner.post('members', {
        firstName,
        surname: 'Member',
        department: 'Choir',
        registrationDate: date,
        registrationType: 'Existing Member',
        status: 'Active Member',
        consent: true,
        signedDate: date,
        signature: firstName + ' Member',
      })
    ).json<Member>()
  }
  const first = await register('First')
  const second = await register('Second')
  const stationId = randomUUID()
  const heartbeat = { id: stationId, workspaceId, userId: 'attendance', eventId: event.id, pending: 1 }
  const pulse = 'stations/heartbeat'
  async function operator(role: 'admin' | 'attendance' | 'leader') {
    const account = browser()
    const password = 'temporary test phrase'
    await owner.post('accounts', {
      id: role,
      name: 'Test ' + role,
      role,
      password,
      ...(role === 'leader' ? { unit: 'Choir' } : {}),
    })
    await account.post('login', { username: role, password })
    if (role === 'attendance') await account.post(pulse, heartbeat, 403)
    await account.post('password', { currentPassword: password, password: 'personal test phrase' })
    return account
  }
  const admin = await operator('admin')
  const officer = await operator('attendance')
  const leader = await operator('leader')
  const headers = { 'x-gather-station': stationId }
  const stations = async () =>
    (await admin.get('stations')).json<{ stations: DeskStatus[]; asOf: string }>()
  const overview = async () => (await admin.get('bootstrap')).json<Bootstrap>()

  await t.test(
    'only eligible, authenticated operators can register stations in the correct workspace',
    async () => {
      await guest.get('stations', 401)
      await guest.post(pulse, heartbeat, 401)
      await officer.get('stations', 403)
      await leader.get('stations', 403)
      await leader.post(pulse, { ...heartbeat, userId: 'leader' }, 403)
      await officer.post(pulse, { ...heartbeat, workspaceId: randomUUID() }, 409)
      await officer.post(pulse, { ...heartbeat, userId: 'admin' }, 409)
      await officer.post(pulse, { ...heartbeat, eventId: randomUUID() }, 409)
      await officer.post(pulse, { ...heartbeat, pending: -1 }, 400)
      await officer.post(pulse, { ...heartbeat, id: 'not a station' }, 400)
      assert.equal((await leader.get('bootstrap', 200, headers)).json<Bootstrap>().desk, undefined)
      assert.deepEqual((await stations()).stations, [])
    },
  )

  const initial = await officer.get('bootstrap', 200, headers)
  assert.equal(initial.json<Bootstrap>().desk?.version, 0)
  const north = (await officer.post(pulse, heartbeat)).json<Desk>()
  assert.equal(north.id, stationId)
  assert.equal(north.version, 1)
  assert.equal(north.paused, false)
  // A second browser with the same short prefix must be independently identifiable.
  const secondId = stationId.slice(0, 8) + randomUUID().slice(8)
  const south = (
    await admin.post(pulse, { id: secondId, userId: 'admin', workspaceId, pending: 0 })
  ).json<Desk>()
  assert.notEqual(south.name, north.name)
  const snapshot = await officer.get('bootstrap', 200, {
    ...headers,
    'if-none-match': String(initial.headers.etag),
  })
  const etag = String(snapshot.headers.etag)
  assert.deepEqual(snapshot.json<Bootstrap>().desk, north)

  await t.test('heartbeats update the operational list without invalidating roster caches', async () => {
    const adminTag = String((await admin.get('bootstrap')).headers.etag)
    const repeated = await officer.post(pulse, { ...heartbeat, pending: 2 })
    assert.deepEqual(repeated.json<Desk>(), north)
    const same = await officer.get('bootstrap', 304, { ...headers, 'if-none-match': etag })
    assert.equal(same.headers.etag, etag)
    assert.equal(same.body, '')
    await admin.get('bootstrap', 304, { 'if-none-match': adminTag })
    const other = await officer.get('bootstrap', 200, {
      'x-gather-station': secondId,
      'if-none-match': etag,
    })
    assert.deepEqual(other.json<Bootstrap>().desk, south)
    const list = await stations()
    assert.equal(list.stations.length, 2)
    const current = list.stations.find((row) => row.id === stationId)!
    assert.equal(current.operator, 'Test attendance')
    assert.equal(current.eventId, event.id)
    assert.equal(current.pending, 2)
    assert.ok(Date.parse(current.lastSeen) <= Date.parse(list.asOf))
    assert.equal(list.stations.find((row) => row.id === secondId)?.operator, 'Test admin')
  })

  const rename = { version: north.version, name: '  North   desk ' }
  await officer.patch(stationId, rename, 403)
  await leader.patch(stationId, rename, 403)
  await admin.patch(randomUUID(), rename, 404)
  const renamed = (await admin.patch(stationId, rename)).json<Desk>()
  await t.test(
    'administrative edits enforce unique names, optimistic versions and updated roster tags',
    async () => {
      assert.deepEqual(renamed, { ...north, name: 'North desk', version: 2 })
      await admin.patch(secondId, { version: south.version, name: 'NORTH DESK' }, 409)
      await admin.patch(stationId, { version: north.version, paused: true }, 409)
      await admin.patch(stationId, { version: renamed.version, name: ' ' }, 400)
      const refreshed = await officer.get('bootstrap', 200, { ...headers, 'if-none-match': etag })
      assert.notEqual(refreshed.headers.etag, etag)
      assert.deepEqual(refreshed.json<Bootstrap>().desk, renamed)
      assert.deepEqual((await officer.post(pulse, heartbeat)).json<Desk>(), renamed)
    },
  )

  function checkIn(member: Member, desk: Desk): CheckIn {
    return {
      id: randomUUID(),
      at: new Date().toISOString(),
      method: 'Manual',
      stationId: desk.id,
      station: 'Outdated client label',
      memberId: member.id,
      eventId: event.id,
    }
  }
  // Put the paused station last to prove the first write and its receipt are rolled back.
  const records = [checkIn(first, south), checkIn(second, north)]
  const batch = { userId: 'attendance', workspaceId, records }
  const paused = (await admin.patch(stationId, { version: renamed.version, paused: true })).json<Desk>()
  await t.test(
    'pause blocks the entire upload with no attendance, receipts or check-in audit entries',
    async () => {
      assert.equal(paused.paused, true)
      assert.deepEqual((await officer.post(pulse, heartbeat)).json<Desk>(), paused)
      const blocked = await officer.post('sync', batch, 423)
      assert.match(blocked.json().error, /paused/i)
      const data = await overview()
      assert.deepEqual(data.attendance, [])
      assert.ok(!data.audit.some((entry) => entry.action === 'Check-in'))
    },
  )
  await t.test(
    'resume accepts the same operations once and uses the server station labels',
    async () => {
      const resumed = (
        await admin.patch(stationId, { version: paused.version, paused: false })
      ).json<Desk>()
      assert.equal(resumed.paused, false)
      const sync = async () =>
        (await officer.post('sync', batch)).json<{ results: SyncResult[] }>().results
      const accepted = await sync()
      assert.deepEqual(
        accepted.map((r) => r.status),
        ['accepted', 'accepted'],
      )
      assert.deepEqual(
        accepted.map((r) => r.record?.station),
        [south.name, renamed.name],
      )
      assert.deepEqual(
        accepted.map((r) => r.record?.stationId),
        [south.id, north.id],
      )
      const retry = await sync()
      assert.deepEqual(
        retry.map((r) => r.status),
        ['duplicate', 'duplicate'],
      )
      assert.deepEqual(
        retry.map((r) => r.record?.id),
        records.map((r) => r.id),
      )
      const data = await overview()
      assert.equal(data.attendance.length, 2)
      assert.equal(data.attendance.find((row) => row.memberId === second.id)?.station, renamed.name)
      const registrations = data.audit.filter((entry) => entry.action === 'Station registered')
      assert.equal(registrations.length, 2)
      assert.ok(
        registrations.some((entry) => entry.by === 'Test attendance' && entry.detail.includes(north.id)),
      )
      for (const action of ['Station renamed', 'Station paused', 'Station resumed']) {
        const matching = data.audit.filter((entry) => entry.action === action)
        assert.equal(matching.length, 1)
        assert.equal(matching[0].by, 'Test admin')
        assert.ok(matching[0].detail.includes(stationId))
      }
      const scans = data.audit.filter((entry) => entry.action === 'Check-in')
      assert.equal(scans.length, 2)
      assert.ok(scans.some((entry) => entry.detail.includes(renamed.name)))
      assert.ok(!scans.some((entry) => entry.detail.includes('Outdated client label')))
      await officer.post('logout', {})
      await officer.post(pulse, heartbeat, 401)
    },
  )
})
