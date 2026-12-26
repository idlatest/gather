import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Bootstrap, Member } from '../shared/types'
import { buildLeadershipReport, completedPeriods } from '../shared/leadership'
import { reportDetails, reportText } from '../src/lib/report-text'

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
