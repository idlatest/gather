import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Bootstrap, CheckIn, Member, Service } from '../shared/types'
import { csv, dayOffset, summarize, visitorReturn } from '../src/lib/analytics'
import { leadershipBrief } from '../src/lib/briefing'

function fixture(): Bootstrap {
  const member: Member = {
    id: 'regular',
    firstName: 'Example',
    surname: 'Member',
    status: 'Active Member',
    registrationType: 'Existing Member',
    registrationDate: '2020-01-01',
    department: 'Choir',
  }
  const members: Member[] = [
    member,
    { ...member, id: 'moved', status: 'Transferred' },
    { ...member, id: 'leave', status: 'On Leave' },
    { ...member, id: 'absent' },
    { ...member, id: 'decline' },
    { ...member, id: 'new', registrationDate: '2026-12-19', status: 'New Member' },
    { ...member, id: 'visitor', status: 'Visitor', registrationType: 'First-Time Visitor' },
  ]
  const events: Service[] = Array.from({ length: 18 }, (_, i) => ({
    id: String(i),
    name: 'Worship',
    time: '09:00',
    date: dayOffset('2026-12-20', -7 * i),
    type: 'Sunday',
  }))
  events.push({ ...events[0], id: 'evening', time: '18:00' })
  events.push({ ...events[0], id: 'not-recorded', date: '2026-12-27' })
  const attendance: CheckIn[] = []
  for (const e of events) {
    if (e.id === 'not-recorded') continue
    for (const id of [
      'regular',
      ...(+e.id >= 6 || +e.id <= 1 ? ['decline'] : []),
      ...(['12', '9'].includes(e.id) ? ['visitor'] : []),
    ]) {
      attendance.push({
        id: id + e.id,
        eventId: e.id,
        memberId: id,
        at: e.date + 'T08:00:00Z',
        station: 'Test',
        method: 'Manual',
      })
    }
  }
  return {
    user: { id: 'admin', name: 'Reviewer', role: 'admin' },
    expiresAt: 0,
    demo: true,
    events,
    members,
    attendance,
    tasks: [],
    officers: [],
    audit: [],
  }
}
test('engagement combines same-day services, skips empty records and excludes leave and transfers', () => {
  const data = fixture(),
    stats = summarize(data, '2026-12-29')
  assert.equal(stats.sundays.length, 18)
  assert.equal(stats.sundays[0].total, 2)
  assert.deepEqual(stats.counts, [1, 1, 1, 1])
  assert.deepEqual(stats.alerts.map((a) => a.member.id).sort(), ['absent', 'decline', 'new'])
  assert.match(
    stats.alerts.find((a) => a.member.id === 'decline')!.evidence,
    /12 of 12 previous Sundays, then 2 of 6/,
  )
  data.tasks.push({
    id: '1',
    memberId: 'absent',
    reason: 'Review',
    officer: 'care',
    due: '2026-12-10',
    history: [],
    status: 'Open',
  })
  assert(!summarize(data, '2026-12-29').alerts.some((a) => a.member.id === 'absent'))
})
test('visitors need 30 days of observation and a separate visit day', () => {
  const data = fixture()
  assert.deepEqual(visitorReturn(data, '2026-12-25'), { mature: 1, returned: 1 })
  assert.deepEqual(visitorReturn(data, '2026-10-24'), { mature: 0, returned: 0 })
  data.attendance = data.attendance.filter((r) => r.id !== 'visitor9')
  assert.deepEqual(visitorReturn(data, '2026-12-25'), { mature: 1, returned: 0 })
})
test('leadership briefing restricts output to grounded aggregate answers', () => {
  const data = fixture()
  const report = leadershipBrief(data, summarize(data, '2026-12-25'), '2026-12-25')
  assert.match(report.answer('Did visitors return within 30 days?')!.answer, /1 of 1 visitors/)
  assert.equal(report.answer('Which members missed six Sundays?'), undefined)
  assert.match(
    report.answer('How many members have declining attendance?')!.answer,
    /1 declining and 0 improving among 3/,
  )
  assert.match(report.answer('What is new member retention?')!.answer, /No new members have a complete/)
  assert.match(
    report.answer('Which departments saw a decline?')!.answer,
    /departments with at least five/,
  )
  assert(!report.download.includes('Example Member'))
  data.user.role = 'leader'
  assert.equal(leadershipBrief(data, summarize(data)).answer('Overdue follow-ups'), undefined)
  assert.equal(csv([['=SUM(1,2)', 'name "one"']]), '"\'=SUM(1,2)","name ""one"""')
})

test('pastoral review uses server permission and separates integration from a completed welcome', () => {
  const data = fixture()
  data.user.role = 'pastor'
  const visitor = data.members.find((m) => m.id === 'visitor')!
  visitor.registrationDate = '2026-12-21'
  const reason = () =>
    summarize(data, '2026-12-25').alerts.find((a) => a.member.id === visitor.id)?.reason
  data.contactEligibility = { visitor: false }
  assert.equal(reason(), undefined)
  data.contactEligibility.visitor = true
  assert.equal(reason(), 'Visitor welcome')
  const task = {
    id: 'task',
    memberId: visitor.id,
    reason: 'Visitor welcome',
    officer: 'care',
    due: '2026-12-23',
    history: [{ by: 'Care', at: '2026-12-23T12:00:00Z', outcome: 'Welcome complete' }],
  }
  data.tasks.push({ ...task, status: 'Completed' })
  assert.equal(reason(), undefined)
  visitor.status = 'New Member'
  visitor.registrationType = 'New Member'
  assert.equal(reason(), 'New member welcome')
  data.tasks.push({ ...task, id: 'integration', kind: 'New member integration', status: 'In progress' })
  assert.equal(reason(), undefined)
})

test('flexible schedules keep recorded visits and prevent false alerts during and after time away', () => {
  const data = fixture()
  const regular = data.members[0]
  regular.registrationType = 'Distant Member'
  const away = data.members.find((m) => m.id === 'absent')!
  away.attendanceExpectation = { mode: 'flexible', from: '2026-12-01', until: '2026-12-26' }
  const now = '2026-12-29'
  const stats = summarize(data, now)
  assert.equal(stats.sundays[0].total, 2)
  assert.ok(!stats.engagement.some((row) => row.member.id === regular.id))
  assert.equal(
    stats.engagement.find((row) => row.member.id === away.id)?.pattern,
    'Insufficient history',
  )
  assert.ok(!stats.alerts.some((row) => row.member.id === away.id))
  regular.attendanceExpectation = { mode: 'regular' }
  away.attendanceExpectation.until = '2026-12-31'
  const updated = summarize(data, now)
  assert.equal(updated.engagement.find((row) => row.member.id === regular.id)?.score, 100)
  assert.ok(!updated.engagement.some((row) => row.member.id === away.id))
})

test('operational answers use scoped counts, approved links and fixed questions', () => {
  const data = fixture()
  data.cardPrints = {}
  data.portalPending = 3
  const day = '2026-12-29'
  const ask = (query: string) => leadershipBrief(data, summarize(data, day), day).answer(query)
  assert.equal(ask('How many services need reconciliation?')?.action?.page, 'Services')
  assert.match(ask('how many member requests are pending')!.answer, /^3 member portal/)
  assert.equal(ask('How many cards are ready for collection?')?.action?.page, 'Members')
  assert.equal(ask('How many cards are ready for collection for Example?'), undefined)
  assert.equal(ask('How many members have declining attendance?')?.action?.section, 'engagement')
  data.user.role = 'pastor'
  assert.equal(ask('How many member requests are pending?'), undefined)
  assert.equal(ask('How many members are missing phone numbers?'), undefined)
})
