import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { createApp } from '../server/app'
import { buildIntelligence } from '../server/intelligence'
import { dayOffset } from '../shared/analytics'
import type { IntelligenceReport } from '../shared/intelligence'
import type { Bootstrap, Member, Role, Service, SyncResult } from '../shared/types'

const today = '2026-12-21'
const last = '2026-12-20'
const endpoint = '/api/reports/intelligence'

function example(weeks = 18) {
  const members: Member[] = Array.from({ length: 12 }, (_, i) => ({
    id: 'CH-' + String(i + 1).padStart(6, '0'),
    firstName: 'PrivatePerson',
    surname: 'PrivateFamily',
    phone: '08000000000',
    registrationType: i === 9 ? 'First-Time Visitor' : 'Existing Member',
    registrationDate: i === 11 ? today : '2025-02-01',
    status: i === 9 ? 'Visitor' : i === 10 ? 'On Leave' : 'Active Member',
    branch: i < 5 ? 'Central' : 'PrivateBranch',
    department: i < 5 ? 'Choir' : 'PrivateDepartment',
  }))
  const data: Bootstrap = {
    members,
    user: { id: 'private-account', name: 'PrivateAccount', role: 'admin' },
    audit: [],
    officers: [],
    events: [],
    attendance: [],
    demo: true,
    expiresAt: 0,
    tasks: [
      {
        id: 'case-one',
        memberId: members[0].id,
        officer: 'PrivateOfficer',
        reason: 'PrivateReason',
        due: last,
        status: 'In progress',
        escalation: { at: last, cause: 'Requested' },
        history: [{ at: last, by: 'PrivateOfficer', outcome: 'PrivatePastoralNote' }],
      },
    ],
  }
  const add = (date: string, time: string, ids: number[], type: Service['type'] = 'Sunday') => {
    const eventId = 'event-' + data.events.length
    data.events.push({ id: eventId, date, time, type, name: 'PrivateService' })
    for (const i of ids)
      data.attendance.push({
        id: 'record-' + data.attendance.length,
        memberId: members[i].id,
        eventId,
        station: 'PrivateStation',
        at: date + 'T' + time + ':00+01:00',
        method: 'Manual',
      })
  }
  for (let week = 0; week < weeks; week++) {
    const date = dayOffset(last, -week * 7)
    add(date, '08:00', week < 4 ? [0, 1, 5] : [0, 1, 2, 3, 4, 5])
    // Two repeat attendees and one first-time visitor in the later service.
    add(date, '11:00', [0, 1, 9])
  }
  return { data, add }
}

function aggregatesOnly(report: IntelligenceReport) {
  const text = JSON.stringify(report)
  assert.doesNotMatch(
    text,
    /Private|CH-\d+|08000000000|@example\.invalid|event-\d+|record-\d+|care-\d+|Emmanuel Sunday|Visit arranged|Welcomed by phone/,
  )
  assert.doesNotMatch(
    text,
    /"(?:firstName|surname|user|memberId|phone|email|qrHash|officer|reason|outcome|station|signature|dob|address|household|audit|contactEligibility|ids|attendance|tasks|members|events)"\s*:/,
  )
}

test('Sunday intelligence counts unique visitors and members, suppresses small groups and keeps recommendations aggregate', () => {
  const { data, add } = example()
  add(last, '17:00', [2, 3, 4], 'Special')
  add(today, '09:00', [1, 2, 3, 4])
  add(dayOffset(last, 7), '09:00', [0])
  const report = buildIntelligence(data, today)
  aggregatesOnly(report)
  assert.equal(report.through, last)
  assert.deepEqual(report.history.at(-1), { date: last, total: 4, scheduled: 2, recorded: 2 })
  assert.equal(report.history.at(-5)?.total, 7)
  assert.equal(report.forecast.sampleSize, 18)
  assert.notEqual(report.forecast.estimate, null)
  assert.equal(report.comparable, true)
  assert.equal(report.recentDates[0], last)
  assert.equal(report.priorDates[0], dayOffset(last, -28))
  // The smaller group has four eligible members, plus a visitor, one on leave
  // and someone who joined after the report cutoff.
  assert.deepEqual(report.branches, [{ name: 'Central', eligible: 5, recent: 2, prior: 5 }])
  assert.deepEqual(report.departments, [{ name: 'Choir', eligible: 5, recent: 2, prior: 5 }])
  assert.deepEqual(report.engagement, {
    scored: 9,
    absent: 3,
    comparable: 9,
    declining: 3,
    improving: 0,
  })
  assert.equal(report.priorities.length, 3)
  const evidence = (target: string) => report.priorities.find((p) => p.target === target)?.evidence ?? ''
  assert.match(evidence('participation'), /7 to 4/)
  assert.match(evidence('care'), /1 overdue.*1 awaiting/)
  assert.match(evidence('engagement'), /3 of 9/)
})

test('partial registers and missing dates remain visible and interrupt comparison and prediction', () => {
  const { data, add } = example()
  add(last, '18:00', [])
  const gap = dayOffset(last, -14)
  data.events = data.events.filter((event) => event.date !== gap)
  const report = buildIntelligence(data, today)
  assert.deepEqual(report.history.at(-1), { date: last, total: 4, scheduled: 3, recorded: 2 })
  assert.deepEqual(report.history.at(-3), { date: gap, total: 0, scheduled: 0, recorded: 0 })
  assert.equal(report.comparable, false)
  assert.deepEqual(report.branches, [])
  assert.deepEqual(report.departments, [])
  assert.equal(report.forecast.estimate, null)
  assert.match(report.coverageNote, /6 of (the last )?8/)
  assert.equal(report.priorities[0].evidence, report.coverageNote)
  assert(!report.priorities.some((p) => p.target === 'participation'))
})

test('new workspaces expose coverage gaps and allow comparisons before there is enough history to forecast', () => {
  const { data } = example(0)
  data.tasks = []
  data.members = []
  const empty = buildIntelligence(data, today)
  assert.equal(empty.forecast.estimate, null)
  assert.equal(empty.forecast.mae, null)
  assert.equal(empty.engagement.scored, 0)
  assert.match(empty.coverageNote, /0 of (the last )?8/)
  assert.deepEqual(
    empty.priorities.map((p) => p.target),
    ['services'],
  )
  const early = buildIntelligence(example(8).data, today)
  assert.equal(early.comparable, true)
  assert.equal(early.engagement.comparable, 0)
  assert.equal(early.forecast.sampleSize, 8)
  assert.equal(early.forecast.estimate, null)
  assert.doesNotMatch(JSON.stringify(early), /NaN|Infinity/)
})

test('visitor retention recommendations require five complete windows and use distinct return dates', () => {
  const { data, add } = example(0)
  data.tasks = []
  data.members = data.members.slice(0, 5).map((m) => ({
    ...m,
    status: 'Visitor',
    registrationType: 'First-Time Visitor',
  }))
  for (let week = 11; week >= 0; week--) {
    const date = dayOffset(last, -7 * week)
    add(date, '08:00', week === 11 ? [0, 1, 2, 3, 4] : [0, 1, 2, 3])
    if (week === 11) add(date, '15:00', [4])
  }
  const report = buildIntelligence(data, today)
  aggregatesOnly(report)
  assert.match(report.priorities.find((p) => p.target === 'retention')!.evidence, /4 of 5.*80%/)
  assert(report.priorities.some((p) => p.target === 'services'))
  data.members[4].registrationType = 'Returning Visitor'
  assert(!buildIntelligence(data, today).priorities.some((p) => p.target === 'retention'))
})

test('intelligence API audits authorized reads, restricts access and counts confirmed check-ins only', async (t) => {
  const app = await createApp({ sqlitePath: ':memory:', env: { NODE_ENV: 'test', GATHER_MODE: 'demo' } })
  t.after(() => app.close())
  async function login(username: Role) {
    const response = await app.inject({
      method: 'POST',
      url: '/api/login',
      payload: { username, password: 'demo-church' },
    })
    assert.equal(response.statusCode, 200)
    const cookies = { church_session: response.cookies[0].value }
    return async (url: string, payload?: object, status = 200) => {
      const result = await app.inject({ url, method: payload ? 'POST' : 'GET', cookies, payload })
      assert.equal(result.statusCode, status, username + ' ' + url + ' ' + result.body.slice(0, 110))
      assert.match(String(result.headers['cache-control']), /no-store/)
      return result
    }
  }
  assert.equal((await app.inject({ url: endpoint })).statusCode, 401)
  const admin = await login('admin')
  const pastor = await login('pastor')
  const system = await login('system')
  const attendance = await login('attendance')
  for (const request of [
    attendance,
    await login('care'),
    await login('member'),
    await login('leader'),
  ]) {
    const denied = await request(endpoint, undefined, 403)
    assert(!('history' in denied.json()))
  }
  const snapshot = async () => (await admin('/api/bootstrap')).json<Bootstrap>()
  const before = await snapshot()
  const report = (await admin(endpoint)).json<IntelligenceReport>()
  aggregatesOnly(report)
  assert.equal(report.branches.length, 3)
  assert.notEqual(report.forecast.estimate, null)
  assert.deepEqual((await pastor(endpoint)).json(), report)
  assert.deepEqual((await system(endpoint)).json(), report)
  const audit = (await snapshot()).audit.filter((row) => row.action === 'Intelligence report viewed')
  assert.equal(audit.length, 3)
  assert(audit.every((row) => row.detail === report.through))
  assert.equal(new Set(audit.map((row) => row.by)).size, 3)

  const latest = report.history.at(-1)!
  const services = new Set(
    before.events.filter((e) => e.date === latest.date && e.type === 'Sunday').map((e) => e.id),
  )
  const present = new Set(
    before.attendance.filter((a) => services.has(a.eventId)).map((a) => a.memberId),
  )
  assert.equal(latest.total, present.size)
  const missing = before.members.find((m) => m.status === 'Active Member' && !present.has(m.id))
  assert(missing)
  const event = (
    await admin('/api/events', {
      date: latest.date,
      type: 'Sunday',
      time: '16:30',
      name: 'PrivateAdditionalService',
    })
  ).json<Service>()
  const record = {
    id: randomUUID(),
    eventId: event.id,
    memberId: missing.id,
    station: 'PrivateDesk',
    method: 'Manual',
    at: latest.date + 'T16:30:00+01:00',
  }
  const view = async () => (await pastor(endpoint)).json<IntelligenceReport>()
  const partial = await view()
  assert.equal(partial.forecast.estimate, null)
  assert.equal(partial.history.at(-1)?.total, latest.total)
  assert.equal(partial.comparable, false)
  const sync = async () =>
    (await attendance('/api/sync', { userId: 'attendance', records: [record] })).json<{
      results: SyncResult[]
    }>().results[0]
  assert.equal((await sync()).status, 'accepted')
  assert.equal((await sync()).status, 'duplicate')
  const updated = await view()
  aggregatesOnly(updated)
  assert.equal(updated.history.at(-1)?.total, latest.total + 1)
  assert.equal(updated.comparable, true)
  assert.notEqual(updated.forecast.estimate, null)
  await admin('/api/corrections', {
    action: 'remove',
    attendanceId: record.id,
    memberId: record.memberId,
    eventId: event.id,
    reason: 'PrivateCorrection',
  })
  assert.deepEqual(await view(), partial)
})
