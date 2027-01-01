import { unitNames } from '../../shared/organization'
import { retention, type RetentionWindow } from '../../shared/retention'
import type { Member, OrgKind, Service } from '../../shared/types'

const outcomes = {
  retained: 'Returned',
  notReturned: 'No recorded return',
  pending: 'Pending',
  uncovered: 'No service records',
  unanchored: 'No first visit',
}

// Use the same window classification as the aggregate, including conversions.
export function retentionPeople(
  data: Parameters<typeof retention>[0],
  through: string,
  days: RetentionWindow,
  group: 'members' | 'visitors',
  { month, scope }: { month?: string; scope?: 'observed' | 'returned' } = {},
) {
  const categories = new Map<string, string>()
  retention(data, through, days, (id, kind, outcome, startMonth) => {
    if (kind !== group || (month && month !== startMonth)) return
    if (scope === 'observed' && outcome !== 'retained' && outcome !== 'notReturned') return
    if (scope === 'returned' && outcome !== 'retained') return
    categories.set(id, outcomes[outcome])
  })
  return data.members
    .filter((m) => categories.has(m.id))
    .map((member) => ({
      member,
      category: categories.get(member.id)!,
    }))
}

export function periodAttendance(services: Service[], confirmed: Map<string, Set<string>>) {
  const visits = new Map<string, number>()
  let count = 0
  for (const service of services) {
    const ids = confirmed.get(service.id)
    if (!ids) continue
    count += ids.size
    for (const id of ids) visits.set(id, (visits.get(id) ?? 0) + 1)
  }
  return { visits, count }
}

export function participationRows(
  members: Member[],
  visits: Map<string, number>,
  includeUnrecorded = false,
) {
  return members
    .filter((m) => includeUnrecorded || visits.has(m.id))
    .map((member) => {
      const n = visits.get(member.id) ?? 0
      return {
        member,
        category: includeUnrecorded ? (n ? 'Attended' : 'No recorded check-in') : undefined,
        detail: n ? n + (n === 1 ? ' check-in' : ' check-ins') : undefined,
      }
    })
}

export function ageBand(member: Member, end: string) {
  if (!member.dob) return 'Unknown'
  const age =
    Number(end.slice(0, 4)) - Number(member.dob.slice(0, 4)) - Number(end.slice(5) < member.dob.slice(5))
  if (age < 18) return 'Under 18'
  if (age < 30) return '18–29'
  if (age < 45) return '30–44'
  if (age < 60) return '45–59'
  return '60+'
}

export function participationGroups(member: Member, kind: OrgKind | 'age', end: string) {
  const names = kind === 'age' ? [ageBand(member, end)] : unitNames(member, kind)
  return names.length ? names : ['Unassigned']
}

// The same participant can appear in separate rows. Church totals must come from the roster.
export function participationBreakdown(
  members: Member[],
  kind: OrgKind | 'age',
  end: string,
  present: Pick<Set<string>, 'has'>,
  previous: Pick<Set<string>, 'has'>,
) {
  const groups = new Map<string, { total: number; present: number; previous: number }>()
  for (const member of members) {
    for (const name of participationGroups(member, kind, end)) {
      const row = groups.get(name) ?? { total: 0, present: 0, previous: 0 }
      row.total++
      if (present.has(member.id)) row.present++
      if (previous.has(member.id)) row.previous++
      groups.set(name, row)
    }
  }
  return [...groups].sort((a, b) => b[1].present - a[1].present || a[0].localeCompare(b[0]))
}
