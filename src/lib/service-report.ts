import { hasUnit, isEnabled, unitNameKey, unitNames } from '../../shared/organization'
import { scheduledImport } from '../../shared/history-import'
import { orgKinds, type Bootstrap, type CheckIn, type Member, type Service } from '../../shared/types'
import { displayTime, expectedAttendance, fullName, nameWithMiddle, today } from './analytics'
import { ageBand } from './participation'
import { arrivalTimes } from './report-charts'
import { difference, registerLabel } from '../../shared/reconciliation'
import { serviceForDesk } from '../../shared/schedules'

export const canReport = (data: Bootstrap) =>
  ['system', 'admin', 'pastor', 'leader'].includes(data.user.role)

export type RegisterEntry = {
  name: string
  number: string
  zone: string
  committees: string[]
  status: 'Present' | 'Visitor' | 'Absent' | 'Not checked in'
  time: string
  method: string
}

export type RegisterFilter = { status: string; search: string; zone: string; committee: string }
export const initialFilter = { status: 'all', search: '', zone: '', committee: '' }

export function filterRegister(rows: RegisterEntry[], filter: RegisterFilter) {
  if (filter.status === 'summary') return []
  const query = filter.search.toLowerCase().trim().split(/\s+/)
  return rows.filter((row) => {
    if (filter.zone && filter.zone !== row.zone) return false
    if (filter.committee && !row.committees.includes(filter.committee)) return false
    if (filter.status === 'attendees' && !row.method) return false
    if (filter.status === 'present' && row.status !== 'Present') return false
    if (filter.status === 'visitors' && row.status !== 'Visitor') return false
    if (filter.status === 'absent' && row.method) return false
    if (!query[0]) return true
    const name = row.name.toLowerCase()
    const number = row.number.toLowerCase().replaceAll('-', '')
    return query.every((word) => {
      const code = word.replaceAll('-', '')
      return name.includes(word) || (code.length > 0 && number.includes(code))
    })
  })
}

// A unit service stores a free-text name. Avoid guessing an absence list when
// that name is unknown or shared by different kinds of group.
function unitRoster(data: Bootstrap, event: Service) {
  if (event.type !== 'Unit') return () => true
  if (!event.unit) return
  const key = unitNameKey(event.unit)
  const matches = orgKinds.filter(
    (kind) =>
      kind !== 'household' &&
      isEnabled(data.orgSettings, kind) &&
      (data.units?.some((u) => u.kind === kind && unitNameKey(u.name) === key) ||
        data.members.some((m) => unitNames(m, kind).some((v) => unitNameKey(v) === key))),
  )
  if (matches.length !== 1) return
  return (m: Member) => unitNames(m, matches[0]).some((v) => unitNameKey(v) === key)
}

function distribution(title: string, values: string[]) {
  const counts = new Map<string, number>()
  for (const label of values) counts.set(label, (counts.get(label) ?? 0) + 1)
  return { title, counts: [...counts].sort(([a, n], [b, m]) => m - n || a.localeCompare(b)) }
}

// Each count compares directly with the same goal. The physical headcount
// already includes everyone present, including people with a check-in.
function attendancePlan(goal: number, confirmed: number, physical?: number) {
  function actual(label: string, count: number) {
    const delta = count - goal
    const rounded = Math.round((count * 100) / goal)
    const percent =
      count > 0 && !rounded
        ? '<1%'
        : rounded === 100 && delta
          ? delta < 0
            ? '>99%'
            : '>100%'
          : rounded + '%'
    return { label, count, delta, percent }
  }
  return {
    goal,
    actuals: [
      actual('Confirmed check-ins', confirmed),
      ...(physical !== undefined ? [actual('Physical headcount', physical)] : []),
    ],
  }
}

// Use the server-scoped snapshot, never the desk's optimistic list of arrivals.
export function serviceReport(data: Bootstrap, id: string, pending: CheckIn[] = [], day = today()) {
  const service = data.events.find((s) => s.id === id && s.date <= day)
  if (!service || !canReport(data)) return
  const { user } = data
  const leader = user.role === 'leader'
  const admin = user.role === 'system' || user.role === 'admin'
  if (leader && (!user.unit || (service.type === 'Unit' && service.unit !== user.unit))) return
  const people = leader
    ? data.members.filter(
        (m) => hasUnit(m, 'department', user.unit!) || hasUnit(m, 'fellowship', user.unit!),
      )
    : data.members
  const records = new Map<string, CheckIn>()
  for (const row of data.attendance) {
    if (row.eventId === id && !records.has(row.memberId)) records.set(row.memberId, row)
  }
  const waiting = pending.some((r) => r.eventId === id)
  const attendees = people.filter((m) => records.has(m.id))
  const roster = unitRoster(data, service)
  const provisional = service.date === day && service.register?.status !== 'closed'
  const missing = provisional ? 'Not checked in' : 'Absent'
  const unavailable = !attendees.length
    ? 'No confirmed check-ins. Absences cannot be determined.'
    : waiting
      ? 'Check-ins are waiting to sync on this device. Absences are hidden until they sync.'
      : !roster
        ? 'The service unit could not be matched to a single group. Absences are hidden.'
        : ''
  const rows: RegisterEntry[] = []
  let visitors = 0,
    qr = 0,
    absent = 0
  for (const m of people) {
    const record = records.get(m.id)
    if (
      !record &&
      (unavailable ||
        !expectedAttendance(m, service.date) ||
        m.registrationDate > service.date ||
        !roster?.(m))
    )
      continue
    const firstVisit = data.priorVisitorRegistrations?.[m.id]
    const visitor =
      m.status === 'Visitor' ||
      (firstVisit && firstVisit <= service.date && service.date < m.registrationDate)
    if (visitor) visitors++
    if (record?.method === 'QR') qr++
    if (!record) absent++
    const committees = leader ? [] : unitNames(m, 'committee')
    rows.push({
      name: admin ? nameWithMiddle(m) : fullName(m),
      number: m.publicId ?? '',
      zone: leader ? '' : m.zone || 'Unassigned',
      committees: leader || committees.length ? committees : ['Unassigned'],
      status: !record ? missing : visitor ? 'Visitor' : 'Present',
      time: record
        ? displayTime(record.at) + (record.station === scheduledImport ? ' (scheduled)' : '')
        : '',
      method: record?.method ?? '',
    })
  }
  rows.sort(
    (a, b) =>
      Number(!a.method) - Number(!b.method) ||
      a.name.localeCompare(b.name) ||
      a.number.localeCompare(b.number),
  )
  const total = attendees.length
  const breakdowns = []
  if (!leader && total) {
    breakdowns.push(
      distribution(
        'Zone',
        attendees.map((m) => m.zone || 'Unassigned'),
      ),
    )
    breakdowns.push(
      distribution(
        'Committee',
        attendees.flatMap((m) => {
          const values = unitNames(m, 'committee')
          return values.length ? values : ['Unassigned']
        }),
      ),
    )
    if (admin) {
      breakdowns.push(
        distribution(
          'Gender',
          attendees.map((m) => m.gender || 'Unknown'),
        ),
      )
      breakdowns.push(
        distribution(
          'Age group',
          attendees.map((m) => (!m.dob || m.dob > service.date ? 'Unknown' : ageBand(m, service.date))),
        ),
      )
    }
  }
  const scope = leader ? 'Assigned unit · ' + user.unit : 'Church-wide'
  const counts = leader ? undefined : service.register?.counts
  const status = registerLabel(service, day)
  const notes = [
    'Confirmed check-ins only. Sync all stations before sharing.',
    ...(provisional ? ['Today’s figures are provisional.'] : []),
    ...(counts
      ? [
          status +
            ' · Physical headcount ' +
            counts.physical +
            ' · Unregistered visitors ' +
            counts.unregisteredVisitors +
            ' · Other anonymous ' +
            counts.anonymous +
            ' · Difference ' +
            difference(counts, total) +
            '. Headcount additions are separate from confirmed check-ins.',
        ]
      : []),
    unavailable ||
      'Missing check-ins use current eligible members registered by the service date' +
        (service.type === 'Unit' ? ' in the selected unit.' : '.'),
    ...(!leader
      ? ['Current assignments apply. People serving on several committees count once in each.']
      : []),
  ]
  return {
    service: leader ? serviceForDesk(service) : service,
    plan:
      !leader && service.attendanceTarget
        ? attendancePlan(service.attendanceTarget, total, counts?.physical)
        : undefined,
    counts,
    status,
    scope,
    rows,
    breakdowns,
    notes,
    unavailable,
    total,
    arrivals: arrivalTimes(
      service.date,
      attendees.map((m) => records.get(m.id)!),
    ),
    members: total - visitors,
    visitors,
    missing,
    absent: unavailable ? null : absent,
    qr,
    manual: total - qr,
    leader,
  }
}

export type ServiceReport = NonNullable<ReturnType<typeof serviceReport>>

export function registerOptions(report: ServiceReport) {
  return {
    all: 'All entries',
    attendees: 'Total present',
    present: 'Members present',
    absent: report.missing === 'Absent' ? 'Members absent' : report.missing,
    visitors: 'Visitors',
    summary: 'Summary only',
  } as Record<string, string>
}

export function registerScope(report: ServiceReport, filter: RegisterFilter) {
  if (filter.status === 'summary') return 'Summary only'
  return [
    registerOptions(report)[filter.status],
    filter.zone && 'Zone · ' + filter.zone,
    filter.committee && 'Committee · ' + filter.committee,
    filter.search.trim() && 'Search applied',
  ]
    .filter(Boolean)
    .join(' / ')
}

export function serviceSheets(report: ServiceReport, church: string, filter: RegisterFilter) {
  const { service, scope, total, members, visitors, qr, manual, missing, absent, breakdowns, leader } =
    report
  const rows = filterRegister(report.rows, filter)
  const sheets = [
    {
      name: 'Summary',
      rows: [
        ['Service attendance', 'Value'],
        ['Church', church],
        ['Service', service.name],
        ['Date', service.date],
        ['Time (WAT)', service.time],
        ['Type', service.type],
        ...(service.unit ? [['Unit', service.unit]] : []),
        ['Scope', scope],
        ['Register status', report.status],
        ...(report.plan
          ? [
              ['Attendance target', report.plan.goal],
              ...report.plan.actuals.flatMap(({ label, delta, percent }) => [
                [label + ' minus target', delta],
                [label + ' as share of target', percent],
              ]),
            ]
          : []),
        ...(report.counts
          ? [
              ['Physical headcount', report.counts.physical],
              ['Unregistered visitors', report.counts.unregisteredVisitors],
              ['Other anonymous attendees', report.counts.anonymous],
              ['Unreconciled difference', difference(report.counts, total)],
            ]
          : []),
        ['Total present', total],
        ['Members present', members],
        ['Visitors', visitors],
        [missing, absent ?? 'Unavailable'],
        ['QR', qr],
        ['Manual', manual],
        ['Register', registerScope(report, filter)],
        ['Rows exported', rows.length],
        ...report.notes.map((note) => ['Note', note]),
      ],
    },
  ]
  if (filter.status !== 'summary')
    sheets.push({
      name: 'Register',
      rows: [
        [
          'Name',
          'Membership number',
          ...(leader ? [] : ['Zone', 'Committee']),
          'Status',
          'Check-in (WAT)',
          'Method',
        ],
        ...rows.map((r) => [
          r.name,
          r.number,
          ...(leader ? [] : [r.zone, r.committees.join(', ')]),
          r.status,
          r.time,
          r.method,
        ]),
      ],
    })
  if (breakdowns.length)
    sheets.push({
      name: 'Breakdowns',
      rows: [
        ['Breakdown', 'Group', 'Present'],
        ...breakdowns.flatMap(({ title, counts }) =>
          counts.map(([label, count]) => [title, label, count]),
        ),
      ],
    })
  return sheets
}
