import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Bootstrap, CheckIn, Member } from '../shared/types'
import { csv } from '../src/lib/analytics'
import { filterRegister, initialFilter, serviceReport, serviceSheets } from '../src/lib/service-report'

const day = '2026-06-07'
const after = '2026-06-08'

function member(firstName: string, fields: Partial<Member> = {}): Member {
  return {
    id: 'internal-' + firstName,
    firstName,
    surname: 'Example',
    registrationDate: '2025-01-01',
    registrationType: 'Existing Member',
    status: 'Active Member',
    ...fields,
  }
}

function checkIn(name: string, eventId = 'morning'): CheckIn {
  return {
    id: 'scan-' + name,
    memberId: 'internal-' + name,
    eventId,
    method: 'QR',
    at: day + 'T08:14:00Z',
    station: 'Private station',
    token: 'Private credential',
  }
}

function fixture(): Bootstrap {
  return {
    user: { id: 'staff', role: 'admin', name: 'Operator' },
    demo: false,
    expiresAt: 0,
    audit: [],
    officers: [],
    tasks: [],
    events: [
      { id: 'morning', date: day, name: 'Worship', type: 'Sunday', time: '09:00' },
      { id: 'evening', date: day, name: 'Worship', type: 'Sunday', time: '18:00' },
    ],
    members: [
      member('Ada', {
        publicId: 'COC-4827-KM',
        middleName: 'Eno',
        zone: 'North',
        department: 'Ushers',
        additionalDepartments: ['Choir'],
        committee: 'Welcome',
        additionalCommittees: ['Music'],
        dob: '1996-06-08',
        gender: 'Female',
        phone: 'Private contact',
      }),
      member('Jo', { status: 'Visitor', registrationType: 'First-Time Visitor', committee: 'Welcome' }),
      member('Tunde', { department: 'Choir' }),
      member('Later', { registrationDate: after }),
      member('Away', { status: 'On Leave' }),
      member('Moved', { status: 'Transferred' }),
      member('Former', { status: 'Exited' }),
      member('Guest', { status: 'Visitor', registrationType: 'Returning Visitor' }),
    ],
    attendance: [
      checkIn('Ada'),
      { ...checkIn('Jo'), method: 'Manual', station: 'CSV import · scheduled time' },
      checkIn('Tunde', 'evening'),
    ],
  }
}

test('one register per service counts each person once and includes all their committees', () => {
  const data = fixture()
  data.attendance.push({ ...checkIn('Ada'), id: 'retry' }, checkIn('unknown'))
  const report = serviceReport(data, 'morning', [], after)!
  assert.deepEqual(
    [report.total, report.members, report.visitors, report.qr, report.manual, report.absent],
    [2, 1, 1, 1, 1, 1],
  )
  // Scheduled import times, retries and out-of-scope scans do not create arrivals.
  assert.deepEqual(report.arrivals.slots, [{ start: '09:10', end: '09:15', count: 1 }])
  assert.deepEqual(
    report.rows.map((r) => [r.name, r.status, r.method, r.time]),
    [
      ['Ada Eno Example', 'Present', 'QR', '9:14 AM'],
      ['Jo Example', 'Visitor', 'Manual', '9:14 AM (scheduled)'],
      ['Tunde Example', 'Absent', '', ''],
    ],
  )
  const counts = Object.fromEntries(
    report.breakdowns.map((b) => [b.title, Object.fromEntries(b.counts)]),
  )
  assert.deepEqual(counts.Zone, { North: 1, Unassigned: 1 })
  assert.deepEqual(counts.Committee, { Welcome: 2, Music: 1 })
  assert.deepEqual(counts.Gender, { Female: 1, Unknown: 1 })
  // Ada turned 30 after the service date.
  assert.deepEqual(counts['Age group'], { '18–29': 1, Unknown: 1 })
})

test('provisional, pending and unrecorded services cannot turn missing scans into absences', () => {
  const data = fixture()
  assert.equal(serviceReport(data, 'morning', [], '2026-06-06'), undefined)
  const current = serviceReport(data, 'morning', [], day)!
  assert.equal(current.rows.at(-1)?.status, 'Not checked in')
  const pending = serviceReport(data, 'morning', [checkIn('Tunde')], after)!
  assert.equal(pending.total, 2)
  assert.equal(pending.absent, null)
  assert.ok(pending.rows.every((r) => r.method))
  assert.equal(serviceReport(data, 'morning', [checkIn('Ada', 'evening')], after)?.absent, 1)
  data.attendance = []
  const empty = serviceReport(data, 'morning', [], after)!
  assert.equal(empty.absent, null)
  assert.equal(empty.arrivals.total, 0)
  assert.deepEqual(empty.rows, [])
  assert.match(empty.unavailable, /No confirmed check-ins/)
})

test('a visitor who joined later remains a visitor on the earlier register', () => {
  const data = fixture()
  data.members.push(member('Converted', { registrationDate: after, registrationType: 'New Member' }))
  data.priorVisitorRegistrations = { 'internal-Converted': day }
  data.attendance.push(checkIn('Converted'))
  const report = serviceReport(data, 'morning', [], after)!
  const visitors = filterRegister(report.rows, { ...initialFilter, status: 'visitors' })
  assert.deepEqual(
    visitors.map((r) => r.name),
    ['Converted Example', 'Jo Example'],
  )
  assert.equal(report.visitors, 2)
  assert.equal(report.members, 1)
})

test('exports filter the register, preserve service totals and exclude private fields and CSV formulas', () => {
  const data = fixture()
  data.events[0].name = '=SUM(1,2)'
  const report = serviceReport(data, 'morning', [], after)!
  const filter = { search: 'coc4827km', zone: 'North', committee: 'Music', status: 'present' }
  const [summary, register, breakdowns] = serviceSheets(report, 'Church', filter)
  assert.equal(Object.fromEntries(summary.rows)['Total present'], 2)
  assert.equal(register.rows.length, 2)
  assert.deepEqual(register.rows[1], [
    'Ada Eno Example',
    'COC-4827-KM',
    'North',
    'Welcome, Music',
    'Present',
    '9:14 AM',
    'QR',
  ])
  const text = csv([...summary.rows, ...register.rows, ...breakdowns.rows])
  assert.ok(text.includes(`"'=SUM(1,2)"`))
  assert.doesNotMatch(text, /internal-|Private|1996-06-08|Jo Example|Tunde Example/)
  const anonymous = serviceSheets(report, 'Church', { ...filter, status: 'summary', search: 'Ada' })
  assert.deepEqual(
    anonymous.map((s) => s.name),
    ['Summary', 'Breakdowns'],
  )
  assert.doesNotMatch(JSON.stringify(anonymous), /Ada|Example|COC-/)
  assert.equal(filterRegister(report.rows, { ...filter, zone: 'South' }).length, 0)
  assert.equal(filterRegister(report.rows, { ...filter, search: 'Ada Example' }).length, 1)
})

test('exports respect account roles and include secondary assignments in a leader’s scope', () => {
  const data = fixture()
  for (const role of ['attendance', 'member', 'care'] as const) {
    data.user.role = role
    assert.equal(serviceReport(data, 'morning', [], after), undefined)
  }
  data.user.role = 'pastor'
  const pastoral = serviceReport(data, 'morning', [], after)!
  assert.deepEqual(
    pastoral.breakdowns.map((b) => b.title),
    ['Zone', 'Committee'],
  )
  data.user.role = 'leader'
  assert.equal(serviceReport(data, 'morning', [], after), undefined)
  data.attendance[1].station = 'Private desk'
  data.user.unit = 'Choir'
  const scoped = serviceReport(data, 'morning', [], after)!
  assert.equal(scoped.total, 1)
  assert.equal(scoped.arrivals.total, 1)
  assert.equal(scoped.absent, 1)
  const sheets = serviceSheets(scoped, 'Church', initialFilter)
  assert.match(JSON.stringify(sheets), /Ada Example/)
  assert.doesNotMatch(JSON.stringify(sheets), /Jo Example|Eno|Music|Welcome|North|Zone|Committee|Female/)
  data.events[0] = { ...data.events[0], type: 'Unit', unit: 'Ushers' }
  assert.equal(serviceReport(data, 'morning', [], after), undefined)
})

test('unit services restrict missing members to a single identifiable group', () => {
  const data = fixture()
  data.events[0] = { ...data.events[0], type: 'Unit', unit: ' choir ' }
  data.members.push(member('Other', { department: 'Ushers' }))
  const report = serviceReport(data, 'morning', [], after)!
  const absent = filterRegister(report.rows, { ...initialFilter, status: 'absent' })
  assert.deepEqual(
    absent.map((r) => r.name),
    ['Tunde Example'],
  )
  data.members.push(member('Ambiguous', { committee: 'Choir' }))
  assert.equal(serviceReport(data, 'morning', [], after)?.absent, null)
  data.events[0].unit = 'Unknown unit'
  assert.equal(serviceReport(data, 'morning', [], after)?.absent, null)
})
