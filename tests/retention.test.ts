import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Bootstrap, Member } from '../shared/types'
import { retention } from '../shared/retention'
import { retentionPeople } from '../src/lib/participation'

function sample() {
  const data: Pick<Bootstrap, 'members' | 'events' | 'attendance'> = {
    members: [],
    events: [],
    attendance: [],
  }
  function add(
    id: string,
    registrationType: Member['registrationType'],
    registrationDate: string,
    status: Member['status'] = registrationType.endsWith('Visitor') ? 'Visitor' : 'Active Member',
  ) {
    data.members.push({
      id,
      registrationDate,
      registrationType,
      status,
      firstName: 'Private',
      surname: 'Example',
      phone: 'Private contact',
    })
  }
  function attend(memberId: string, date: string) {
    const id = 'service-' + data.events.length
    data.events.push({ id, name: 'Private service name', date, time: '09:00', type: 'Sunday' })
    data.attendance.push({
      id: 'check-' + id,
      eventId: id,
      memberId,
      method: 'Manual',
      station: 'Private station',
      at: date + 'T08:00:00Z',
    })
  }
  return { data, add, attend }
}

test('new members need a later date within the complete window, and a later departure preserves the group', () => {
  const { data, add, attend } = sample()
  add('first', 'New Member', '2024-01-30')
  add('left', 'New Member', '2024-01-30', 'Exited')
  add('new', 'New Member', '2024-01-31', 'New Member')
  add('later', 'New Member', '2024-03-01')
  add('existing', 'Existing Member', '2024-01-01')
  attend('first', '2024-01-29')
  attend('first', '2024-01-30')
  attend('first', '2024-01-30')
  attend('first', '2024-03-01')
  attend('left', '2024-02-29')
  attend('new', '2024-02-01')
  attend('existing', '2024-02-11')
  const summary = retention(data, '2024-02-29')
  assert.deepEqual(summary.members, { total: 2, retained: 1, pending: 1, uncovered: 0, unanchored: 0 })
  assert.equal(summary.cohorts.length, 1)
  assert.equal(summary.cohorts[0].month, '2024-01')
  assert.deepEqual(summary.cohorts[0].members, summary.members)
  assert.doesNotMatch(JSON.stringify(summary), /Private|existing|first|left|service-|check-/)
  assert.equal(retention(data, '2024-03-02').members.retained, 2)
  assert.equal(retention(data, '2024-03-30', 60).members.retained, 2)
  assert.equal(retention(data, '2024-04-29', 90).members.retained, 2)
})

test('visitor windows start at the first recorded visit, with unsorted scans, duplicates and ongoing groups', () => {
  const { data, add, attend } = sample()
  for (const id of ['returned', 'late', 'missing', 'pending'])
    add(id, 'First-Time Visitor', '2025-12-20')
  add('repeat', 'Returning Visitor', '2025-12-20')
  attend('missing', '2025-12-19')
  attend('missing', '2026-02-01')
  attend('repeat', '2025-12-23')
  attend('repeat', '2025-12-24')
  attend('pending', '2026-01-02')
  attend('pending', '2026-01-03')
  attend('late', '2025-12-31')
  attend('late', '2025-12-31')
  attend('late', '2026-01-31')
  attend('returned', '2026-01-31')
  attend('returned', '2026-01-01')
  attend('returned', '2026-01-01')
  const summary = retention(data, '2026-01-31')
  assert.deepEqual(summary.visitors, { total: 2, retained: 1, pending: 1, uncovered: 0, unanchored: 1 })
  const visitors = (options?: Parameters<typeof retentionPeople>[4]) =>
    retentionPeople(data, '2026-01-31', 30, 'visitors', options).map((r) => r.member.id)
  assert.deepEqual(visitors(), ['returned', 'late', 'missing', 'pending'])
  assert.deepEqual(visitors({ month: '2026-01' }), ['returned', 'pending'])
  assert.deepEqual(visitors({ scope: 'observed' }), ['returned', 'late'])
  assert.deepEqual(visitors({ scope: 'returned' }), ['returned'])
  assert.deepEqual(
    summary.cohorts.map((c) => c.month),
    ['2026-01', '2025-12'],
  )
  assert.equal(summary.cohorts[0].visitors.retained, 1)
  assert.equal(summary.cohorts[0].visitors.pending, 1)
  assert.equal(summary.cohorts[1].visitors.retained, 0)
  assert.deepEqual(
    retention({ ...data, attendance: [...data.attendance].reverse() }, '2026-01-31'),
    summary,
  )
})

test('missing service records do not imply non-return, and date coverage is limited to visible profiles and events', () => {
  const { data, add, attend } = sample()
  add('new', 'New Member', '2026-01-01')
  add('visitor', 'First-Time Visitor', '2026-01-01')
  add('existing', 'Existing Member', '2025-01-01')
  attend('visitor', '2026-01-01')
  attend('other-unit', '2026-01-04')
  attend('existing', '2026-01-05')
  data.events.pop()
  data.events.push({ id: 'empty', name: 'Empty', type: 'Sunday', time: '10:00', date: '2026-01-09' })
  attend('existing', '2026-02-01')
  const result = retention(data, '2026-03-31')
  assert.deepEqual(result.members, { total: 0, retained: 0, pending: 0, uncovered: 1, unanchored: 0 })
  assert.deepEqual(result.visitors, result.members)
  assert.equal(retention(data, '2026-03-31', 60).members.total, 1)
  assert.equal(retention(data, '2026-03-31', 90).visitors.pending, 1)
  assert.throws(() => retention(data, '2026-02-29'), /valid retention date/)
  assert.throws(() => retention(data, '2026-03-31', -1 as 30), /window/)
})

test('converted visitors keep a separate first-visit window, including before joining and after conversion', () => {
  const { data, add, attend } = sample()
  add('joined', 'New Member', '2026-02-01')
  add('current', 'First-Time Visitor', '2026-01-15')
  attend('joined', '2025-11-01')
  attend('joined', '2025-12-20')
  attend('joined', '2025-12-22')
  attend('joined', '2026-02-01')
  attend('joined', '2026-02-10')
  attend('current', '2025-12-25')
  attend('current', '2025-12-26')
  attend('invisible', '2025-12-26')
  const withHistory = {
    ...data,
    priorVisitorRegistrations: { joined: '2025-12-10', current: '2025-12-10', invisible: '2025-12-10' },
  }
  const before = retention(withHistory, '2026-01-31')
  assert.equal(before.members.total, 0)
  assert.equal(before.members.pending, 0)
  assert.deepEqual(before.visitors, { total: 2, retained: 2, pending: 0, uncovered: 0, unanchored: 0 })
  assert.equal(before.cohorts.length, 1)
  assert.equal(before.cohorts[0].month, '2025-12')
  const after = retention(withHistory, '2026-04-01')
  assert.deepEqual(after.visitors, before.visitors)
  assert.equal(after.members.total, 1)
  assert.equal(after.members.retained, 1)
  assert.equal(after.cohorts[0].month, '2026-02')
})
