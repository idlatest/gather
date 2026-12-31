import { unitNames } from '../../shared/organization'
import type { Member, OrgKind } from '../../shared/types'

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

// The same participant can appear in separate rows. Church totals must come from the roster.
export function participationBreakdown(
  members: Member[],
  kind: OrgKind | 'age',
  end: string,
  present: Set<string>,
  previous: Set<string>,
) {
  const groups = new Map<string, { total: number; present: number; previous: number }>()
  for (const member of members) {
    const names = kind === 'age' ? [ageBand(member, end)] : unitNames(member, kind)
    for (const name of names.length ? names : ['Unassigned']) {
      const row = groups.get(name) ?? { total: 0, present: 0, previous: 0 }
      row.total++
      if (present.has(member.id)) row.present++
      if (previous.has(member.id)) row.previous++
      groups.set(name, row)
    }
  }
  return [...groups].sort((a, b) => b[1].present - a[1].present || a[0].localeCompare(b[0]))
}
