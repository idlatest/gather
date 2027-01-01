import type { Bootstrap, Member, Service } from '../../../shared/types'
import type { CalendarPeriod, Departures, Range, WindowPair } from '../../../shared/comparison'
import { comparisonError } from '../../../shared/comparison'
import { isEnabled, unitNameKey, unitNames } from '../../../shared/organization'
import { leadershipRoster } from '../../../shared/leadership'
import { dayOffset, pct } from '../../lib/analytics'
import { ageBand, periodAttendance } from '../../lib/participation'
import { labels } from '../organization/directory'

export const periods = {
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
  custom: 'Custom dates',
}
export const groups = {
  zone: labels.zone,
  committee: labels.committee,
  department: labels.department,
  fellowship: labels.fellowship,
  branch: labels.branch,
  age: 'Age group',
  gender: 'Gender',
  stateOfOrigin: 'State of origin',
  lga: 'LGA and state',
  status: 'Membership status',
}
export const columns = {
  attending: 'Attended',
  previous: 'Previous',
  change: 'Change',
  visits: 'Check-ins',
  eligible: 'Eligible',
  reach: 'Participation',
  repeat: 'Both periods',
}
export type Column = keyof typeof columns
export type Group = keyof typeof groups
export const serviceTypes = ['All services', 'Sunday', 'Midweek', 'Special', 'Unit'] as const
export type View = {
  period: CalendarPeriod | 'custom'
  dates?: Range
  through?: string
  dimension: Group
  type: (typeof serviceTypes)[number]
  columns: Column[]
}
export const defaultView: View = {
  period: 'monthly',
  dimension: 'zone',
  type: 'All services',
  columns: ['attending', 'previous', 'change', 'visits', 'reach'],
}

export function availableGroups(data: Bootstrap) {
  const admin = ['admin', 'system'].includes(data.user.role)
  if (!admin && data.user.role !== 'pastor') return []
  return (Object.keys(groups) as Group[]).filter((g) => {
    if (g === 'status') return true
    if (g === 'age' || g === 'gender' || g === 'stateOfOrigin' || g === 'lga') return admin
    return (g !== 'branch' || admin) && isEnabled(data.orgSettings, g)
  })
}

// Persist filters only. Never store group values, free-text names or a snapshot of a report.
export function parseViews(json: string, allowed: Group[], today: string): View[] {
  try {
    const input: unknown = JSON.parse(json)
    if (!Array.isArray(input)) return []
    const list: View[] = []
    for (const v of input.slice(0, 12)) {
      if (
        !v ||
        typeof v.period !== 'string' ||
        !Object.hasOwn(periods, v.period) ||
        !allowed.includes(v.dimension) ||
        !serviceTypes.includes(v.type) ||
        !Array.isArray(v.columns)
      )
        continue
      const picked = (Object.keys(columns) as Column[]).filter((c) => v.columns.includes(c))
      if (!picked.length) continue
      const view: View = { period: v.period, dimension: v.dimension, type: v.type, columns: picked }
      if (v.period === 'custom') {
        if (
          typeof v.dates?.start !== 'string' ||
          typeof v.dates.end !== 'string' ||
          comparisonError(v.dates, today)
        )
          continue
        view.dates = { start: v.dates.start, end: v.dates.end }
      }
      if (v.period !== 'custom' && v.through !== undefined) {
        if (
          typeof v.through !== 'string' ||
          v.through < '0003-01-01' ||
          v.through >= today ||
          comparisonError({ start: v.through, end: v.through }, today)
        )
          continue
        view.through = v.through
      }
      list.push(view)
    }
    return list
  } catch {
    return []
  }
}

function buckets(member: Member, dimension: Group, end: string) {
  switch (dimension) {
    case 'age':
      return [ageBand(member, end)]
    case 'gender':
    case 'stateOfOrigin':
    case 'status':
      return [member[dimension]?.trim() || 'Unknown']
    case 'lga':
      return [
        (member.lga?.trim() || 'Unknown') + ' · ' + (member.stateOfOrigin?.trim() || 'Unknown state'),
      ]
    default: {
      const names = unitNames(member, dimension)
      return names.length ? names : ['Unassigned']
    }
  }
}

export type Day = { date: string; scheduled: number; recorded: number; checkIns: number }
function summarizePeriod(
  data: Bootstrap,
  confirmed: Map<string, Set<string>>,
  range: Range,
  type: View['type'],
) {
  const services = data.events.filter(
    (e) => e.date >= range.start && e.date <= range.end && (type === 'All services' || e.type === type),
  )
  const days = new Map<string, Day>()
  for (let date = range.start; date <= range.end; date = dayOffset(date, 1))
    days.set(date, { date, recorded: 0, scheduled: 0, checkIns: 0 })
  const missing: Service[] = []
  for (const event of services) {
    const day = days.get(event.date)!
    day.scheduled++
    const size = confirmed.get(event.id)?.size ?? 0
    if (size) {
      day.recorded++
      day.checkIns += size
    } else missing.push(event)
  }
  const { visits, count } = periodAttendance(services, confirmed)
  const recorded = services.length - missing.length
  return {
    ...range,
    visits,
    count,
    days: [...days.values()],
    missing,
    recorded,
    scheduled: services.length,
    average: recorded ? Math.round((count / recorded) * 10) / 10 : '—',
    coverage: recorded + ' of ' + services.length,
    ...leadershipRoster(data, range.start, range.end),
    transfersIn: data.members.filter(
      (m) =>
        m.registrationType === 'Transferred Member' &&
        m.registrationDate >= range.start &&
        m.registrationDate <= range.end,
    ),
  }
}

export function compare(
  data: Bootstrap,
  confirmed: Map<string, Set<string>>,
  windows: WindowPair,
  view: View,
  today: string,
  pending: number,
) {
  if (!availableGroups(data).includes(view.dimension))
    throw Error('This breakdown is unavailable for your role.')
  const current = summarizePeriod(data, confirmed, windows.current, view.type)
  const prior = summarizePeriod(data, confirmed, windows.prior, view.type)
  const missing = [...current.missing, ...prior.missing].sort((a, b) => b.date.localeCompare(a.date))
  const warning = pending
    ? 'Sync this device before comparing attendance.'
    : current.end === today
      ? 'Today is still in progress. Choose completed dates to compare attendance.'
      : !current.scheduled || !prior.scheduled
        ? 'Choose two periods with scheduled services to compare attendance.'
        : missing.length
          ? missing.length +
            (missing.length === 1 ? ' service register has' : ' service registers have') +
            ' no confirmed check-ins. Reconcile them before interpreting changes.'
          : ''
  const eligible = new Set(current.roster.map((m) => m.id))
  const returning: Member[] = [],
    onlyCurrent: Member[] = [],
    onlyPrior: Member[] = []
  const grouped = new Map<string, { name: string; people: Member[] }>()
  for (const m of data.members) {
    const now = current.visits.has(m.id),
      before = prior.visits.has(m.id)
    if (now && before) returning.push(m)
    else if (now) onlyCurrent.push(m)
    else if (before) onlyPrior.push(m)
    else if (!eligible.has(m.id)) continue
    const seen = new Set<string>()
    for (const name of buckets(m, view.dimension, current.end)) {
      const key = unitNameKey(name)
      if (seen.has(key)) continue
      seen.add(key)
      const entry = grouped.get(key) ?? { name, people: [] }
      entry.people.push(m)
      grouped.set(key, entry)
    }
  }
  const breakdown = [...grouped.values()]
    .map(({ name, people }) => {
      let attending = 0,
        previous = 0,
        visits = 0,
        repeat = 0,
        reached = 0,
        total = 0
      for (const m of people) {
        const n = current.visits.get(m.id) ?? 0
        const before = prior.visits.has(m.id)
        if (n) {
          attending++
          visits += n
        }
        if (before) previous++
        if (n && before) repeat++
        if (eligible.has(m.id)) {
          total++
          if (n) reached++
        }
      }
      const values: Record<Column, string | number> = {
        attending: current.recorded ? attending : '—',
        previous: prior.recorded ? previous : '—',
        visits: current.recorded ? visits : '—',
        repeat: warning ? '—' : repeat,
        change: warning ? '—' : attending - previous,
        eligible: total,
        reach: current.recorded ? pct(reached, total) : '—',
      }
      return { name, people, values, attending }
    })
    .sort((a, b) => b.attending - a.attending || a.name.localeCompare(b.name))
  const net = onlyCurrent.length - onlyPrior.length
  const change = pct(Math.abs(net), prior.visits.size)
  const trend = net
    ? (net > 0 ? 'rose' : 'fell') +
      ' by ' +
      Math.abs(net) +
      (Math.abs(net) === 1 ? ' person' : ' people') +
      ' (' +
      (change === '0%' ? 'less than 1%' : change) +
      ')'
    : 'was unchanged'
  const insight =
    warning ||
    'Distinct attendance ' +
      trend +
      ' across ' +
      current.scheduled +
      (current.scheduled === 1 ? ' service, compared with ' : ' services, compared with ') +
      prior.scheduled +
      ' previously. ' +
      (current.count * prior.scheduled < prior.count * current.scheduled
        ? 'Average check-ins per service fell. Review the mix of services and check for missing records.'
        : onlyPrior.length
          ? 'Review people seen only in the previous period. Check leave and changes of service before offering support.'
          : 'Compare service types and check the welcome queue for new registrations.')
  return {
    current,
    prior,
    breakdown,
    missing,
    returning,
    onlyPrior,
    onlyCurrent,
    eligible,
    warning,
    insight,
    net,
  }
}

export type Comparison = ReturnType<typeof compare>
export function movementRows(report: Comparison, departures?: Departures) {
  const { current, prior } = report
  return [
    ['New member registrations', current.newMembers.length, prior.newMembers.length],
    ['First-time visitor registrations', current.newVisitors.length, prior.newVisitors.length],
    ['Transferred member registrations', current.transfersIn.length, prior.transfersIn.length],
    ['Transfers out', departures?.current.transfers ?? '—', departures?.prior.transfers ?? '—'],
    ['Exits', departures?.current.exits ?? '—', departures?.prior.exits ?? '—'],
  ]
}

export function comparisonSheets(
  report: Comparison,
  view: View,
  church: string,
  departures?: Departures,
) {
  const { current, prior, warning, returning, onlyCurrent, onlyPrior } = report
  const span = (p: Range) => p.start + ' to ' + p.end
  return [
    {
      name: 'Summary',
      rows: [
        [church, 'Current', 'Previous'],
        [view.type + ' · WAT', span(current), span(prior)],
        ['Services recorded', current.coverage, prior.coverage],
        ['Check-ins', current.count, prior.count],
        ['Average per recorded service', current.average, prior.average],
        ['Distinct attendees', current.visits.size, prior.visits.size],
        ['Both periods', warning ? '—' : returning.length, ''],
        ['One period only', warning ? '—' : onlyCurrent.length, warning ? '—' : onlyPrior.length],
        ['Review', report.insight, ''],
        ['Membership activity · church-wide', 'Current', 'Previous'],
        ...movementRows(report, departures),
        ['Coverage', 'Missing registers suppress change. A dash means unavailable.', ''],
        ['People', 'Current group assignments can overlap. Participation uses eligible members.', ''],
        [
          'Movement',
          'Registrations and dated departures count separately. People can appear in more than one row.',
          '',
        ],
      ],
    },
    {
      name: 'Groups',
      rows: [
        [groups[view.dimension], ...view.columns.map((c) => columns[c])],
        ...report.breakdown.map((r) => [r.name, ...view.columns.map((c) => r.values[c])]),
      ],
    },
    {
      name: 'Calendar',
      rows: [
        ['Date (WAT)', 'Scheduled', 'Recorded', 'Check-ins'],
        ...current.days.map((d) => [d.date, d.scheduled, d.recorded, d.recorded ? d.checkIns : '—']),
      ],
    },
  ]
}
