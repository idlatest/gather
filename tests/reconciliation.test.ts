import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createApp } from '../server/app'
import { lagosDay } from '../server/store'
import { difference, registerLabel, type RegisterReview } from '../shared/reconciliation'
import type { Bootstrap, CheckIn, Service } from '../shared/types'
import { initialFilter, serviceReport, serviceSheets } from '../src/lib/service-report'

async function setup(t: TestContext) {
  const app = await createApp({ sqlitePath: ':memory:', env: { NODE_ENV: 'test', GATHER_MODE: 'demo' } })
  t.after(() => app.close())
  async function login(username: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/login',
      payload: { username, password: 'demo-church' },
    })
    assert.equal(res.statusCode, 200)
    return async function call<T>(path: string, payload?: object, code = 200): Promise<T> {
      const result = await app.inject({
        method: payload ? 'POST' : 'GET',
        url: '/api/' + path,
        payload,
        cookies: { church_session: res.cookies[0].value },
      })
      assert.equal(result.statusCode, code, path + ' ' + result.body.slice(0, 150))
      return result.json<T>()
    }
  }
  const admin = await login('admin')
  const officer = await login('attendance')
  const service = await admin<Service>('events', {
    name: 'Service review',
    attendanceTarget: 1,
    date: lagosDay(),
    time: '08:30',
    type: 'Special',
  })
  const path = 'events/' + service.id + '/register'
  const submit = async (input: CheckIn) =>
    (
      await officer<{ results: { status: string; reason?: string }[] }>('sync', {
        userId: 'attendance',
        records: [input],
      })
    ).results[0]
  const record: CheckIn = {
    id: randomUUID(),
    memberId: 'CH-000002',
    eventId: service.id,
    method: 'Manual',
    station: 'Main',
    at: new Date().toISOString(),
  }
  const snapshot = () => admin<Bootstrap>('bootstrap')
  return { admin, officer, login, snapshot, service, path, submit, record }
}

const counts = { physical: 5, unregisteredVisitors: 1, anonymous: 3 }
const headcount = { action: 'reconcile', version: 0, counts }
const close = { action: 'close', version: 1, qr: 0, manual: 1, checkedStations: true }

test('closing a service validates physical counts, station queues, pending corrections and concurrent changes', async (t) => {
  const { admin, officer, service, path, submit, record, snapshot, login } = await setup(t)
  const workspaceId = (await snapshot()).workspace!.workspaceId
  const stationId = randomUUID()
  const heartbeat = { id: stationId, workspaceId, userId: 'attendance', eventId: service.id, pending: 1 }
  const pastor = await login('pastor')
  for (const user of [officer, pastor]) {
    await user(path, undefined, 403)
    await user(path, headcount, 403)
  }
  assert.equal((await admin<RegisterReview>(path)).status, 'open')
  await admin(path, { ...headcount, counts: { ...counts, physical: 2 } }, 400)
  await admin(path, { ...headcount, counts: { ...counts, anonymous: -1 } }, 400)
  const review = await admin<RegisterReview>(path, headcount)
  assert.equal(review.status, 'reconciliation')
  await admin(path, headcount, 409)
  assert.equal((await submit({ ...record, stationId })).status, 'accepted')
  await admin(path, { ...close, manual: 0 }, 409)
  await admin(path, { ...close, checkedStations: false }, 400)
  await officer('stations/heartbeat', heartbeat)
  assert.equal((await admin<RegisterReview>(path)).stations[0].pending, 1)
  await admin(path, close, 409)
  await officer('stations/heartbeat', { ...heartbeat, pending: 0 })
  await officer('corrections', {
    memberId: record.memberId,
    eventId: service.id,
    attendanceId: record.id,
    action: 'remove',
    reason: 'Check service',
  })
  await admin(path, close, 409)
  const request = (await snapshot()).correctionRequests!.find((r) => r.eventId === service.id)!
  await admin('corrections/' + request.id + '/dismiss', { reason: 'Verified' })
  const final = await admin<RegisterReview>(path, close)
  assert.equal(final.status, 'closed')
  assert.equal(difference(final.counts!, final.qr + final.manual), 0)
  assert.equal((await submit({ ...record, id: randomUUID() })).status, 'duplicate')
  const restricted = (await officer<Bootstrap>('bootstrap')).events.find((s) => s.id === service.id)!
  assert.deepEqual(restricted.register, { status: 'closed' })
  assert(!('attendanceTarget' in restricted))
  const report = serviceReport(await pastor<Bootstrap>('bootstrap'), service.id)!
  assert.equal(report.total, 1)
  assert.equal(report.plan?.goal, 1)
  assert.deepEqual(
    report.plan?.actuals.map((item) => item.delta),
    [0, 4],
  )
  assert.equal(report.missing, 'Absent')
  assert.equal(
    Object.fromEntries(serviceSheets(report, 'Test', initialFilter)[0].rows)['Physical headcount'],
    5,
  )
  await admin('members/CH-000003/merge', { sourceId: record.memberId, reason: 'Duplicate' }, 409)
  await admin(path, { action: 'reopen', version: 2, reason: ' ' }, 400)
  assert.equal(
    (await admin<RegisterReview>(path, { action: 'reopen', version: 2, reason: 'Additional arrivals' }))
      .status,
    'reconciliation',
  )
  assert.equal((await submit({ ...record, memberId: 'CH-000003', id: randomUUID() })).status, 'accepted')
  await admin(path, { ...close, manual: 2, version: 3 }, 400)
  await admin(path, { ...close, manual: 2, version: 3, reason: 'One person counted twice' })
  assert.equal(serviceReport(await snapshot(), service.id)?.plan?.actuals[0].delta, 1)
  const events = (await snapshot()).audit.filter((e) => e.action === 'Register closed')
  assert.equal(events.length, 2)
  assert.ok(events.some((e) => e.detail.includes('One person counted twice')))
})

test('closed register preserves late QR evidence without credentials, deduplicates uploads and requires explicit approval', async (t) => {
  const { admin, path, record, submit, snapshot } = await setup(t)
  await admin(path, headcount)
  await admin(path, { ...close, manual: 0, reason: 'One unmatched scan' })
  const { token } = await admin<{ token: string }>('members/' + record.memberId + '/card')
  const late: CheckIn = { ...record, method: 'QR', token }
  assert.match((await submit(late)).reason!, /administrator review/)
  assert.equal((await submit(late)).status, 'rejected')
  await submit({ ...late, id: randomUUID() })
  const data = await snapshot()
  const requests = data.correctionRequests!.filter((r) => r.eventId === record.eventId)
  assert.equal(requests.length, 1)
  assert.ok(!JSON.stringify(requests).includes(token))
  assert.equal(data.attendance.filter((a) => a.eventId === record.eventId).length, 0)
  const add = {
    eventId: record.eventId,
    memberId: record.memberId,
    action: 'add',
    reason: 'Confirmed original scan',
    requestId: requests[0].id,
  }
  await admin('corrections', add)
  await admin('corrections', add, 409)
  assert.equal((await submit(late)).status, 'duplicate')
  const updated = await snapshot()
  assert.deepEqual(
    updated.attendance.find((a) => a.id === record.id),
    { ...record, method: 'QR' },
  )
  assert.ok(!JSON.stringify(updated.audit).includes(token))
  const remove = {
    eventId: record.eventId,
    memberId: record.memberId,
    action: 'remove',
    attendanceId: record.id,
    reason: 'Review',
  }
  assert.deepEqual(await admin('corrections', remove), { requested: true })
  const pending = await admin<RegisterReview>(path)
  assert.equal(pending.status, 'closed')
  assert.equal(pending.qr, 1)
  assert.equal(pending.corrections, 1)
  const requested = (await snapshot()).correctionRequests!.find((r) => r.eventId === record.eventId)!
  await admin('corrections', { ...remove, requestId: requested.id })
  const after = await admin<RegisterReview>(path)
  assert.equal(after.status, 'closed')
  assert.equal(after.qr, 0)
  assert.equal(after.version, 4)
})

test('future services cannot be reconciled and imports cannot add to closed registers', async (t) => {
  const { admin, snapshot } = await setup(t)
  const service = { name: 'Review dates', time: '12:00', type: 'Special' }
  const future = await admin<Service>('events', { ...service, date: '2099-12-31' })
  assert.equal(registerLabel(future, lagosDay()), 'Scheduled')
  await admin('events/' + future.id + '/register', headcount, 400)
  const past = await admin<Service>('events', { ...service, date: lagosDay(Date.now() - 86400000) })
  assert.equal(registerLabel(past, lagosDay()), 'Reconciliation')
  const path = 'events/' + past.id + '/register'
  await admin(path, headcount)
  await admin(path, { ...close, manual: 0, reason: 'Physical count only' })
  const data = await snapshot()
  const member = data.members[0]
  const payload = {
    workspaceId: data.workspace!.workspaceId,
    userId: 'admin',
    items: [
      {
        row: 2,
        memberId: member.id,
        version: member.profileVersion ?? 0,
        eventId: past.id,
        date: past.date,
        time: past.time,
        service: past.name,
        present: true,
      },
    ],
  }
  const preview = await admin<{ results: { detail: string }[] }>('attendance/import', {
    ...payload,
    mode: 'preview',
  })
  assert.match(preview.results[0].detail, /Closed register/)
  await admin('attendance/import', { ...payload, mode: 'commit' }, 409)
})
