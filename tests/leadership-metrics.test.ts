import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Bootstrap, Member } from '../shared/types'
import { buildLeadershipReport, completedPeriods } from '../shared/leadership'
import { attendanceIndex } from '../shared/analytics'
import { leadershipPeople } from '../src/lib/leadership-people'
import { reportDetails, reportFilename, reportText } from '../src/lib/report-text'

test('weekly and monthly periods close only after the last day, including leap day and year boundaries', () => {
  assert.deepEqual(completedPeriods('2024-01-01'), [
    { kind: 'weekly', start: '2023-12-25', end: '2023-12-31' },
    { kind: 'monthly', start: '2023-12-01', end: '2023-12-31' },
  ])
  assert.equal(completedPeriods('2024-03-03')[0].end, '2024-02-25')
  assert.deepEqual(completedPeriods('2024-03-04')[0], {
    kind: 'weekly',
    start: '2024-02-26',
    end: '2024-03-03',
  })
  assert.deepEqual(completedPeriods('2024-03-01')[1], {
    kind: 'monthly',
    start: '2024-02-01',
    end: '2024-02-29',
  })
  assert.equal(completedPeriods('2024-02-29')[1].end, '2024-01-31')
})

function example() {
  const member: Member = {
    id: 'one',
    status: 'Active Member',
    firstName: 'Private',
    surname: 'Name',
    registrationDate: '2023-01-01',
    registrationType: 'Existing Member',
  }
  const data: Bootstrap = {
    demo: true,
    expiresAt: 0,
    user: { id: 'staff', name: 'Private', role: 'system' },
    members: [
      member,
      { ...member, id: 'two', registrationType: 'New Member', registrationDate: '2024-02-28' },
      { ...member, id: 'three', status: 'On Leave' },
      {
        ...member,
        id: 'four',
        registrationType: 'First-Time Visitor',
        status: 'Visitor',
        registrationDate: '2024-03-02',
      },
      { ...member, id: 'future', registrationDate: '2024-03-04', registrationType: 'New Member' },
    ],
    events: [],
    attendance: [],
    tasks: [],
    officers: [],
    audit: [],
  }
  const service = (date: string, ids: string[]) => {
    const eventId = 'event-' + data.events.length
    data.events.push({ id: eventId, name: 'Private service', time: '10:00', type: 'Sunday', date })
    for (const memberId of ids)
      data.attendance.push({
        id: 'record-' + data.attendance.length,
        memberId,
        eventId,
        at: date + 'T09:00:00Z',
        method: 'QR',
        station: 'Private station',
      })
  }
  service('2024-02-25', ['one', 'three'])
  service('2024-03-03', ['one', 'one', 'two', 'four'])
  service('2024-03-03', ['one'])
  service('2024-03-10', ['one', 'future'])
  const results = () => buildLeadershipReport(data, completedPeriods('2024-03-04')[0], '2024-03-18')
  return { data, results }
}
test('periods separate confirmed service visits, unique people, eligible participants and changes in registrations', () => {
  const { results } = example()
  const report = results()
  assert.deepEqual(report.current, {
    scheduled: 2,
    recorded: 2,
    checkIns: 4,
    distinct: 3,
    eligible: 2,
    reached: 2,
    newMembers: 1,
    newVisitors: 1,
    byType: [{ type: 'Sunday', scheduled: 2, recorded: 2, checkIns: 4 }],
  })
  assert.equal(report.prior.checkIns, 2)
  assert.equal(report.prior.eligible, 1)
  assert.deepEqual(report.engagement.dates, ['2024-03-03', '2024-02-25'])
  assert.equal(report.retention.members.pending, 1)
  assert.equal(report.retention.visitors.pending, 1)
  assert.match(reportDetails(report).summary, /rose by 100%/)
  const text = reportText(
    { report, id: 'weekly-2024-03-03', version: 2, generatedAt: '2024-03-17T23:01:00Z' },
    'Sample Church',
  )
  assert.match(text, /18 Mar 2024, 00:01 WAT · Version 2/)
  assert.doesNotMatch(text, /Private|event-|record-|NaN|Infinity/)
})
test('only matching live leadership totals open lists, counting visits and conversions separately', () => {
  const { data, results } = example()
  data.priorVisitorRegistrations = { two: '2024-02-27' }
  const confirmed = attendanceIndex(data.attendance)
  assert.equal(leadershipPeople(data, confirmed, results()), undefined)
  const period = { kind: 'custom', start: '2024-02-26', end: '2024-03-03' } as const
  const live = buildLeadershipReport(data, period, '2024-03-18')
  const lists = leadershipPeople(data, confirmed, live)!
  assert.equal(lists.distinct().length, live.current.distinct)
  assert.deepEqual(
    lists.visits().map((r) => r.detail),
    ['2 check-ins', '1 check-in', '1 check-in'],
  )
  assert.deepEqual(
    lists.reach().map((r) => r.member.id),
    ['one', 'two'],
  )
  assert.deepEqual(
    lists.registered().map((r) => r.category),
    ['First-time visitor and new member', 'First-time visitor'],
  )
  assert.doesNotMatch(JSON.stringify(live), /Private|event-|record-/)
  data.user.role = 'leader'
  assert.equal(leadershipPeople(data, confirmed, live), undefined)
  data.user.role = 'pastor'
  assert.ok(leadershipPeople(data, confirmed, live))
  confirmed.delete('event-1')
  assert.equal(leadershipPeople(data, confirmed, live), undefined)
})

test('a missing register suppresses growth claims, with a specific action for reconciliation', () => {
  const { data, results } = example()
  data.events.push({ ...data.events[1], id: 'missing' })
  const details = reportDetails(results())
  assert.match(details.summary, /incomplete/)
  assert.doesNotMatch(details.summary, /rose|fell/)
  assert.match(details.actions[0], /reconcile offline/)
  data.attendance = []
  const empty = reportDetails(results())
  assert.equal(empty.metrics[0].value, '—')
  assert.equal(empty.metrics[2].value, '—')
  assert.match(empty.summary, /No confirmed/)
})

test('custom leadership dates include both endpoints and compare the preceding equal number of days', () => {
  const { data } = example()
  const period = { kind: 'custom' as const, start: '2024-02-28', end: '2024-03-03' }
  const report = buildLeadershipReport(data, period, '2024-03-18')
  assert.deepEqual(report.previous, { kind: 'custom', start: '2024-02-23', end: '2024-02-27' })
  assert.equal(report.current.newMembers, 1)
  assert.equal(report.current.newVisitors, 1)
  assert.equal(report.current.checkIns, 4)
  assert.equal(report.current.distinct, 3)
  assert.equal(report.prior.checkIns, 2)
  const result = { report, generatedAt: '2024-03-17T23:01:00Z' }
  assert.equal(reportFilename(result), 'leadership-2024-02-28-to-2024-03-03')
  const text = reportText(result, 'Sample Church')
  assert.match(text, /Custom leadership report\n28 Feb – 3 Mar 2024/)
  assert.match(text, /18 Mar 2024, 00:01 WAT · Not archived/)
  assert.match(text, /rose by 100%.*23 Feb – 27 Feb 2024/)
  assert.doesNotMatch(text, /Version|Private|event-|record-|NaN|Infinity/)

  const single = buildLeadershipReport(data, { ...period, start: period.end }, '2024-03-18')
  assert.deepEqual(single.previous, { kind: 'custom', start: '2024-03-02', end: '2024-03-02' })
  assert.equal(single.current.checkIns, 4)
  assert.equal(single.prior.newVisitors, 1)
})

test('today counts provisional check-ins and registrations without scoring an incomplete Sunday', () => {
  const { data } = example()
  const period = { kind: 'custom' as const, start: '2024-03-04', end: '2024-03-10' }
  data.members.find((m) => m.id === 'future')!.registrationDate = period.end
  const report = buildLeadershipReport(data, period, period.end)
  assert.equal(report.current.newMembers, 1)
  assert.equal(report.current.checkIns, 2)
  assert.equal(report.current.reached, 2)
  assert.equal(report.prior.checkIns, 4)
  assert.equal(report.engagement.dates[0], '2024-03-03')
  assert.equal(report.retention.members.pending, 1)
  const details = reportDetails(report)
  assert.match(details.summary, /Today is still in progress/)
  assert.doesNotMatch(details.summary + details.actions.join(' '), /rose|fell/)
  assert.match(details.observations[1].note, /through 9 Mar 2024/)
  const completed = buildLeadershipReport(data, period, '2024-03-11')
  assert.equal(completed.engagement.dates[0], '2024-03-10')
  assert.equal(completed.retention.members.pending, 2)
  assert.match(reportDetails(completed).summary, /fell by 50%/)
})

test('leadership publication counts escalations without exposing case notes or officer names', () => {
  const { data, results } = example()
  const escalation = { at: '2024-03-15T12:00:00Z', cause: 'Requested' as const }
  const task = {
    id: 'case-1',
    memberId: 'one',
    reason: 'Private reason',
    status: 'Open' as const,
    officer: 'Private officer',
    due: '2024-03-16',
    escalation,
    history: [{ at: escalation.at, by: 'Private person', outcome: 'Private notes' }],
  }
  data.tasks = [
    task,
    {
      ...task,
      id: 'case-2',
      memberId: 'two',
      due: '2024-03-20',
      escalation: { ...escalation, acknowledgedBy: 'Private pastor', acknowledgedAt: escalation.at },
    },
    { ...task, id: 'case-3', memberId: 'three', status: 'Completed', escalation: undefined },
  ]
  const report = results()
  assert.deepEqual(report.care, {
    asOf: '2024-03-18',
    open: 2,
    completed: 1,
    overdue: 1,
    escalated: 2,
    awaitingReview: 1,
  })
  const saved = { report, id: 'weekly-2024-03-03', version: 1, generatedAt: '2024-03-18T12:00:00Z' }
  const printed = reportText(saved, 'Sample Church')
  assert.match(printed, /2 escalated · 1 awaiting acknowledgement/)
  assert.doesNotMatch(printed + JSON.stringify(report), /Private|case-1/)
  const archive = JSON.parse(JSON.stringify(saved))
  delete archive.report.care.escalated
  delete archive.report.care.awaitingReview
  assert.doesNotMatch(reportText(archive, 'Sample Church'), /undefined|NaN|awaiting acknowledgement/)
})
