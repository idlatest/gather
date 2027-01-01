import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../server/app'
import { lagosDay } from '../server/store'
import { calendarComparison, comparisonError, customComparison } from '../shared/comparison'
import { dayOffset, summarize } from '../shared/analytics'
import type { Bootstrap, Member } from '../shared/types'
import {
  availableGroups,
  compare,
  comparisonSheets,
  defaultView,
  movementRows,
  parseViews,
} from '../src/features/insights/comparison'
import { serviceWorkbook } from '../src/lib/service-workbook'

test('calendar comparisons cover leap years, previous quarters and complete Monday weeks', () => {
  assert.deepEqual(calendarComparison('weekly', '2024-03-04'), {
    current: { start: '2024-02-26', end: '2024-03-03' },
    prior: { start: '2024-02-19', end: '2024-02-25' },
  })
  assert.deepEqual(calendarComparison('monthly', '2024-03-31'), {
    current: { start: '2024-02-01', end: '2024-02-29' },
    prior: { start: '2024-01-01', end: '2024-01-31' },
  })
  assert.deepEqual(calendarComparison('quarterly', '2024-04-08'), {
    current: { start: '2024-01-01', end: '2024-03-31' },
    prior: { start: '2023-10-01', end: '2023-12-31' },
  })
  assert.deepEqual(calendarComparison('yearly', '2025-01-01'), {
    current: { start: '2024-01-01', end: '2024-12-31' },
    prior: { start: '2023-01-01', end: '2023-12-31' },
  })
  assert.deepEqual(customComparison({ start: '2024-03-01', end: '2024-03-02' }).prior, {
    start: '2024-02-28',
    end: '2024-02-29',
  })
  for (const start of ['2022-01-01', '2024-02-30', '2024-12-31', '0000-12-31', '0001-01-01', '']) {
    assert(comparisonError({ start, end: '2024-04-01' }, '2024-04-02'))
  }
})

const person = (id: string, changes: Partial<Member> = {}): Member => ({
  id,
  firstName: 'Private',
  surname: id,
  status: 'Active Member',
  registrationType: 'Existing Member',
  registrationDate: '2023-01-01',
  zone: 'North',
  stateOfOrigin: 'Abia',
  lga: 'Aba North',
  ...changes,
})
function fixture(): Bootstrap {
  const data: Bootstrap = {
    user: { id: 'manager', role: 'admin', name: 'Admin' },
    demo: true,
    expiresAt: 0,
    audit: [],
    tasks: [],
    officers: [],
    members: [
      person('a', {
        committee: 'Choir',
        additionalCommittees: ['Care', 'choir'],
        gender: 'Male',
        dob: '2006-02-28',
      }),
      person('b', {
        zone: 'South',
        stateOfOrigin: 'Lagos',
        registrationType: 'New Member',
        registrationDate: '2024-02-01',
      }),
      person('c', { zone: 'South', registrationType: 'Distant Member' }),
      person('d', {
        registrationType: 'First-Time Visitor',
        status: 'Visitor',
        registrationDate: '2024-02-28',
      }),
    ],
    events: ['2024-01-03', '2024-02-28', '2024-02-28'].map((date, i) => ({
      id: 's' + i,
      name: 'Private service',
      time: '09:00',
      type: 'Sunday',
      date,
    })),
    attendance: [],
  }
  for (const [i, members] of [
    ['a', 'c'],
    ['a', 'b'],
    ['b', 'd'],
  ].entries()) {
    for (const memberId of members)
      data.attendance.push({
        id: i + memberId,
        eventId: 's' + i,
        memberId,
        at: '',
        method: 'Manual',
        station: 'Desk',
      })
  }
  return data
}
const day = '2024-03-01'
const windows = calendarComparison('monthly', day)
test('confirmed visits, distinct attendees and overlapping groups reconcile, unrecorded services suppress change', async () => {
  const data = fixture()
  const confirmed = summarize(data, day).confirmedByEvent
  const report = compare(data, confirmed, windows, defaultView, day, 0)
  assert.equal(report.current.count, 4)
  assert.equal(report.current.days.length, 29)
  assert.equal(report.current.days[27].checkIns, 4)
  assert.equal(report.current.days[27].recorded, 2)
  assert.equal(report.current.visits.size, 3)
  assert.equal(report.prior.visits.size, 2)
  assert.deepEqual(
    report.returning.map((m) => m.id),
    ['a'],
  )
  assert.deepEqual(
    report.onlyPrior.map((m) => m.id),
    ['c'],
  )
  assert.deepEqual(
    report.onlyCurrent.map((m) => m.id),
    ['b', 'd'],
  )
  assert.deepEqual(report.breakdown[0].values, {
    attending: 2,
    previous: 1,
    change: 1,
    visits: 2,
    eligible: 1,
    reach: '100%',
    repeat: 1,
  })
  assert.deepEqual(movementRows(report).slice(0, 2), [
    ['New member registrations', 1, 0],
    ['First-time visitor registrations', 1, 0],
  ])
  const sheets = comparisonSheets(report, defaultView, 'Gather')
  assert.doesNotMatch(JSON.stringify(sheets), /Private|memberId|Aba North|Abia|Lagos|2006/)
  assert.equal(sheets[1].rows[0].length, 1 + defaultView.columns.length)
  assert((await serviceWorkbook(sheets)).size > 500)
  const multi = compare(data, confirmed, windows, { ...defaultView, dimension: 'committee' }, day, 0)
  assert.equal(multi.breakdown.length, 3)
  assert.equal(multi.breakdown.find((g) => g.name === 'Choir')?.attending, 1)
  assert.equal(multi.breakdown.find((g) => g.name === 'Care')?.attending, 1)
  assert.equal(
    compare(data, confirmed, windows, { ...defaultView, dimension: 'lga' }, day, 0).breakdown.length,
    2,
  )
  assert.equal(
    compare(data, confirmed, windows, { ...defaultView, dimension: 'age' }, day, 0).breakdown.find(
      (g) => g.name === '18–29',
    )?.attending,
    1,
  )
  assert.match(compare(data, confirmed, windows, defaultView, day, 1).warning, /Sync/)
  assert.match(compare(data, confirmed, windows, defaultView, '2024-02-29', 0).warning, /in progress/)
  confirmed.delete('s1')
  const pending = compare(data, confirmed, windows, defaultView, day, 0)
  assert.equal(pending.current.count, 2)
  assert.equal(pending.breakdown[0].values.change, '—')
  assert.match(pending.insight, /Reconcile/)
})

test('view settings whitelist dimensions, dates and columns without retaining data or role-restricted fields', () => {
  const data = fixture()
  const allowed = availableGroups(data)
  assert(allowed.includes('gender'))
  const json = JSON.stringify([
    { ...defaultView, dimension: 'age' },
    { ...defaultView, names: ['Private'], columns: [...defaultView.columns, 'private'] },
    { period: 'custom', dates: { start: 'wrong' } },
    null,
  ])
  assert.equal(parseViews(json, allowed, day).length, 2)
  data.user.role = 'pastor'
  const pastoral = availableGroups(data)
  for (const key of ['age', 'gender', 'branch', 'stateOfOrigin', 'lga'])
    assert(!pastoral.some((k) => k === key))
  assert.deepEqual(parseViews(json, pastoral, day), [defaultView])
  assert.throws(() => compare(data, new Map(), windows, { ...defaultView, dimension: 'lga' }, day, 0))
  data.user.role = 'leader'
  assert.deepEqual(availableGroups(data), [])
  assert.deepEqual(parseViews('corrupt', allowed, day), [])
})

test('movement API restricts effective-dated transfer and exit totals and never exposes reasons', async (t) => {
  const app = await createApp({ sqlitePath: ':memory:', env: { NODE_ENV: 'test', GATHER_MODE: 'demo' } })
  t.after(() => app.close())
  const end = lagosDay(),
    prior = dayOffset(end, -1)
  const path = '/api/reports/movement?' + new URLSearchParams({ start: end, end, prior })
  async function login(username: string) {
    const result = await app.inject({
      method: 'POST',
      url: '/api/login',
      payload: { username, password: 'demo-church' },
    })
    assert.equal(result.statusCode, 200)
    const cookies = { church_session: result.cookies[0].value }
    return async (url: string, status = 200, payload?: object) => {
      const response = await app.inject({ url, cookies, method: payload ? 'POST' : 'GET', payload })
      assert.equal(response.statusCode, status, response.body.slice(0, 100))
      return response.json()
    }
  }
  assert.equal((await app.inject({ url: path })).statusCode, 401)
  const admin = await login('admin')
  const pastor = await login('pastor')
  const leader = await login('leader')
  await leader(path, 403)
  await admin(path + '&other=1', 400)
  await pastor(path.replace(prior, end), 400)
  const data: Bootstrap = await admin('/api/bootstrap')
  const members = data.members.filter((m) => m.status === 'Active Member' && m.registrationDate < prior)
  for (const [i, kind] of ['Transferred', 'Exited'].entries()) {
    const m = members[i]
    await admin('/api/members/' + m.id + '/departure', 200, {
      kind,
      date: i ? end : prior,
      detail: 'Private move',
      profileVersion: m.profileVersion,
    })
  }
  assert.deepEqual(await pastor(path), {
    current: { exits: 1, transfers: 0 },
    prior: { exits: 0, transfers: 1 },
  })
})
