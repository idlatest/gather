import type { Member, OrgKind, OrgUnit } from '../../../shared/types'
import { unitNames } from '../../../shared/organization'
import {
  csv,
  dayOffset,
  download,
  expectedAttendance,
  fullName,
  pct,
  type Summary,
} from '../../lib/analytics'

export const labels: Record<OrgKind, string> = {
  committee: 'Committee',
  zone: 'Zone',
  department: 'Department',
  fellowship: 'Fellowship',
  branch: 'Branch',
  household: 'Household',
}
const kinds = Object.keys(labels) as OrgKind[]
export const unitKinds = kinds.filter((kind) => kind !== 'household')
export const canHaveBranch = (kind: OrgKind) => kind !== 'branch' && kind !== 'household'
export const byName = (a: Member, b: Member) => fullName(a).localeCompare(fullName(b))

type Visits = { count: number; dates: Set<string>; last: string }

// Count people once per group, even if they checked in at multiple services.
export function directory(units: OrgUnit[], stats: Summary, end: string, days: number) {
  const start = dayOffset(end, 1 - days)
  const visits = new Map<string, Visits>()
  let services = 0
  for (const [eventId, ids] of stats.byEvent) {
    const date = stats.eventById.get(eventId)?.date
    if (!date || date < start || date > end || !ids.size) continue
    services++
    for (const id of ids) {
      const entry = visits.get(id) ?? { count: 0, dates: new Set<string>(), last: date }
      entry.count++
      entry.dates.add(date)
      if (entry.last < date) entry.last = date
      visits.set(id, entry)
    }
  }
  const names = new Map(units.map((unit) => [unit.kind + ':' + unit.name, [] as Member[]]))
  const branches = units
    .filter((unit) => unit.kind === 'branch')
    .sort((a, b) => a.name.localeCompare(b.name))
  const byId = new Map(branches.map((branch) => [branch.id, branch]))
  const parents = new Set(units.map((unit) => unit.branchId))
  for (const member of stats.memberById.values()) {
    for (const kind of kinds) {
      for (const name of unitNames(member, kind)) names.get(kind + ':' + name)?.push(member)
    }
  }
  const groups = units
    .map((unit) => {
      const people = names.get(unit.kind + ':' + unit.name)!.sort(byName)
      const current = people.filter((m) => expectedAttendance(m, end) && m.registrationDate <= end)
      let reached = 0,
        returning = 0,
        checkIns = 0
      for (const member of current) {
        const record = visits.get(member.id)
        if (!record) continue
        reached++
        if (record.dates.size > 1) returning++
        checkIns += record.count
      }
      const positions = (unit.appointments ?? []).filter((a) => !a.endDate || a.endDate >= end)
      const leaderId = unit.appointments ? positions[0]?.memberId : unit.leaderId
      return {
        unit,
        people,
        branch: unit.branchId ? byId.get(unit.branchId) : undefined,
        hasChildren: parents.has(unit.id),
        positions,
        leader: leaderId ? stats.memberById.get(leaderId) : undefined,
        total: current.length,
        reached,
        returning,
        checkIns,
        rate: services ? pct(reached, current.length) : '—',
      }
    })
    .sort(
      (a, b) =>
        kinds.indexOf(a.unit.kind) - kinds.indexOf(b.unit.kind) ||
        a.unit.name.localeCompare(b.unit.name),
    )
  return { visits, services, groups, branches, start, end }
}

export type Directory = ReturnType<typeof directory>
export type Group = Directory['groups'][number]

export function exportGroups(report: Directory, groups: Group[], families: boolean) {
  download(
    (families ? 'households-' : 'organization-') + report.end + '.csv',
    csv([
      ['Reporting period', report.start, report.end],
      ['Church services with attendance', report.services],
      [
        'Group',
        'Type',
        'Branch',
        'People',
        'Eligible members',
        'Attended',
        'Participation',
        'Attended on multiple dates',
        'Check-ins',
      ],
      ...groups.map((g) => [
        g.unit.name,
        labels[g.unit.kind],
        g.branch?.name ?? '',
        g.people.length,
        g.total,
        report.services ? g.reached : '',
        g.rate,
        report.services ? g.returning : '',
        report.services ? g.checkIns : '',
      ]),
    ]),
  )
}
