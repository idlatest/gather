import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { createApp } from '../server/app'
import type { Bootstrap, Member, Service } from '../shared/types'
import {
  clearStation,
  pendingCheckIns,
  recordCheckIn,
  restoreStation,
  saveStation,
  stationOwner,
  syncStation,
} from '../src/lib/offline'

async function church(t: TestContext, churchName: string) {
  let setupCode = ''
  const app = await createApp({
    sqlitePath: ':memory:',
    env: { NODE_ENV: 'test', GATHER_MODE: 'local' },
    onSetup(code) {
      setupCode = code
    },
  })
  t.after(() => app.close())
  const setup = await app.inject({
    method: 'POST',
    url: '/api/setup',
    payload: { churchName, setupCode, id: 'owner', name: 'Test Owner', password: 'test owner password' },
  })
  assert.equal(setup.statusCode, 200)
  const cookie = setup.cookies.find((c) => c.name === 'gather_local')
  assert.ok(cookie)
  const cookies = { [cookie.name]: cookie.value }
  async function api<T>(path: string, payload?: object) {
    const reply = await app.inject({
      url: '/api/' + path,
      method: payload ? 'POST' : 'GET',
      cookies,
      payload,
    })
    assert.equal(reply.statusCode, 200, path)
    return reply.json<T>()
  }
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Lagos' }).format()
  const member = await api<Member>('members', {
    firstName: 'Test',
    surname: 'Member',
    status: 'Active Member',
    registrationType: 'Existing Member',
    registrationDate: date,
    consent: true,
    signature: 'Test Member',
    signedDate: date,
  })
  const event = await api<Service>('events', { name: 'Worship', type: 'Sunday', date, time: '09:00' })
  const bootstrap = () => api<Bootstrap>('bootstrap')
  const data = await bootstrap()
  const owner = stationOwner(data)
  return {
    owner,
    data,
    member,
    event,
    bootstrap,
    card: () => api<{ token: string }>(`members/${member.id}/card`),
    sync: (payload: object) => app.inject({ url: '/api/sync', method: 'POST', cookies, payload }),
  }
}

test('a local station keeps offline scans isolated across churches sharing an owner username', async (t) => {
  const original = await church(t, 'First Assembly')
  const other = await church(t, 'Second Assembly')
  assert.equal(original.data.user.id, other.data.user.id)
  assert.equal(original.member.id, other.member.id)
  assert.notEqual(original.owner, other.owner)

  const card = await original.card()
  await saveStation(original.data)
  const scan = await recordCheckIn(original.owner, original.event.id, card)
  assert.equal(scan.method, 'QR')
  assert.ok(!('token' in scan))

  // The device reconnects to a different database with a valid session for the same username.
  let connected = other
  const fetch = t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(url, '/api/sync')
    const reply = await connected.sync(JSON.parse(options.body as string))
    return Response.json(reply.json(), { status: reply.statusCode })
  })
  await assert.rejects(syncStation(original.owner), {
    status: 409,
    message: /different church workspace/i,
  })
  assert.deepEqual(await pendingCheckIns(original.owner), [scan])
  assert.deepEqual((await other.bootstrap()).attendance, [])

  // Changing the signed-in workspace hides the first queue and permits independent capture.
  await clearStation()
  await saveStation(other.data)
  const restored = await restoreStation()
  assert.ok(restored)
  assert.equal(stationOwner(restored), other.owner)
  assert.deepEqual(await pendingCheckIns(original.owner), [])
  assert.deepEqual(await pendingCheckIns(other.owner), [])
  const manual = await recordCheckIn(other.owner, other.event.id, { memberId: other.member.id })
  assert.deepEqual(await pendingCheckIns(other.owner), [manual])
  assert.deepEqual(await syncStation(original.owner), [])
  assert.equal(fetch.mock.callCount(), 1)

  connected = original
  await saveStation(await original.bootstrap())
  assert.deepEqual(await pendingCheckIns(original.owner), [scan])
  assert.deepEqual(await pendingCheckIns(other.owner), [])
  assert.equal((await syncStation(original.owner))[0]?.status, 'accepted')
  assert.deepEqual(await pendingCheckIns(original.owner), [])
  assert.deepEqual((await original.bootstrap()).attendance, [scan])
  assert.deepEqual((await other.bootstrap()).attendance, [])

  connected = other
  await saveStation(await other.bootstrap())
  assert.deepEqual(await pendingCheckIns(other.owner), [manual])
  assert.equal((await syncStation(other.owner))[0]?.status, 'accepted')
  assert.deepEqual(await pendingCheckIns(other.owner), [])
  assert.deepEqual((await other.bootstrap()).attendance, [manual])
})
