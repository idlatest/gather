import 'fake-indexeddb/auto'
import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { createApp } from '../server/app'
import type { Bootstrap, Service, SyncResult } from '../shared/types'
import {
  pendingCheckIns,
  recordCheckIn,
  restoreStation,
  saveStation,
  syncStation,
} from '../src/lib/offline'

test('an offline station reconciles with Fastify after another station scans, a card changes and an acknowledgement is lost', async (t) => {
  const app = await createApp({ sqlitePath: ':memory:', env: { NODE_ENV: 'test', GATHER_MODE: 'demo' } })
  t.after(() => app.close())
  const login = await app.inject({ method: 'GET', url: '/api/bootstrap' })
  assert.equal(login.statusCode, 200)
  const session = login.cookies.find((item) => item.name === 'church_session')
  assert.ok(session)
  const cookies = { [session.name]: session.value }

  async function api<T>(path: string, body?: object): Promise<T> {
    const response = await app.inject({
      url: '/api/' + path,
      cookies,
      ...(body ? { method: 'POST' as const, payload: body } : { method: 'GET' as const }),
    })
    assert.ok(response.statusCode >= 200 && response.statusCode < 300, response.body.slice(0, 250))
    return response.json<T>()
  }

  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Lagos' }).format()
  const early = await api<Service>('events', {
    name: 'Early service',
    date,
    time: '07:00',
    type: 'Special',
  })
  const late = await api<Service>('events', {
    name: 'Late service',
    date,
    time: '12:00',
    type: 'Special',
  })
  const online = await api<Bootstrap>('bootstrap')
  const userId = online.user.id
  const ada = online.members[0]!.id
  const dan = online.members[1]!.id
  const grace = online.members[2]!.id
  const card = await api<{ token: string }>(`members/${ada}/card`)
  const otherCard = await api<{ token: string }>(`members/${grace}/card`)
  await saveStation(online)

  // No network calls are needed during capture. This operator's copy of the
  // roster cannot yet see the other entrance or a replacement card.
  await recordCheckIn(userId, early.id, card)
  const manual = await recordCheckIn(userId, early.id, { memberId: dan })
  const invalidated = await recordCheckIn(userId, early.id, otherCard)
  await recordCheckIn(userId, late.id, card)
  assert.equal((await pendingCheckIns(userId)).length, 4)

  const winner = { ...manual, id: randomUUID(), station: 'Other entrance' }
  await api('sync', { userId, records: [winner] })
  const replacement = await api<{ token: string }>(`members/${grace}/reissue`, {})
  assert.notEqual(replacement.token, otherCard.token)

  let loseResponse = true
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(url, '/api/sync')
    const reply = await api<{ results: SyncResult[] }>('sync', JSON.parse(options.body as string))
    if (loseResponse) {
      loseResponse = false
      throw new TypeError('Connection lost after server commit')
    }
    return Response.json(reply)
  })
  await assert.rejects(syncStation(userId), /after server commit/)
  assert.equal((await pendingCheckIns(userId)).length, 4)
  const outcomes = await syncStation(userId)
  assert.equal(outcomes.find((r) => r.id === manual.id)?.record?.id, winner.id)
  const rejected = outcomes.find((r) => r.id === invalidated.id)
  assert.equal(rejected?.status, 'rejected')
  assert.match(rejected?.reason || '', /revoked/i)
  assert.equal((await pendingCheckIns(userId)).length, 0)
  assert.equal(
    (await restoreStation())?.attendance.filter((r) => [early.id, late.id].includes(r.eventId)).length,
    3,
  )

  const refreshed = await api<Bootstrap>('bootstrap')
  assert.ok(
    refreshed.audit.some(
      (entry) => entry.action === 'Check-in rejected' && entry.detail.includes(grace),
    ),
  )
  await saveStation(refreshed)
  await assert.rejects(recordCheckIn(userId, early.id, otherCard), /eligible member/)
  await recordCheckIn(userId, early.id, replacement)
  assert.equal((await syncStation(userId))[0]?.status, 'accepted')
  const final = await api<Bootstrap>('bootstrap')
  const present = final.attendance.filter((r) => [early.id, late.id].includes(r.eventId))
  assert.equal(present.length, 4)
  assert.equal(present.filter((r) => r.memberId === ada).length, 2)
  assert.equal(present.filter((r) => r.memberId === dan).length, 1)
  assert.ok(present.every((r) => !('token' in r)))
})
