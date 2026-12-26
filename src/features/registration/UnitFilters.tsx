import { useMemo } from 'react'
import { hasUnit, isEnabled, unitNames } from '../../../shared/organization'
import type { Member, OrgSettings } from '../../../shared/types'

export const memberUnits = ['committee', 'zone', 'department', 'fellowship', 'branch'] as const
type Unit = (typeof memberUnits)[number]
export type UnitFilters = Partial<Record<Unit, string>>
export const unitLabel = (kind: Unit) => kind[0].toUpperCase() + kind.slice(1)

export function matchesUnits(member: Member, filters: UnitFilters, settings?: OrgSettings) {
  return memberUnits.every(
    (kind) => !filters[kind] || !isEnabled(settings, kind) || hasUnit(member, kind, filters[kind]),
  )
}

export function unitSummary(member: Member, settings?: OrgSettings) {
  return memberUnits
    .filter((kind) => isEnabled(settings, kind))
    .map((kind) => unitNames(member, kind).join(', '))
    .filter(Boolean)
    .join(' · ')
}

type Props = {
  members: Member[]
  settings?: OrgSettings
  filters: UnitFilters
  onChange: (filters: UnitFilters) => void
  cards?: boolean
}

export function AssignmentFilters({ members, settings, filters, onChange, cards }: Props) {
  const options = useMemo(
    () =>
      memberUnits
        .filter((kind) => isEnabled(settings, kind))
        .map((kind) => ({
          kind,
          names: [...new Set(members.flatMap((member) => unitNames(member, kind)))].sort((a, b) =>
            a.localeCompare(b),
          ),
        })),
    [members, settings],
  )
  return options.map(({ kind, names }) => {
    const selected = filters[kind] ?? ''
    if (!names.length && !selected) return null
    return (
      <select
        key={kind}
        aria-label={cards ? 'Card ' + kind : unitLabel(kind)}
        value={selected}
        onChange={(e) => onChange({ ...filters, [kind]: e.target.value })}
      >
        <option value="">All {kind === 'branch' ? 'branches' : kind + 's'}</option>
        {selected && !names.includes(selected) && <option>{selected}</option>}
        {names.map((name) => (
          <option key={name}>{name}</option>
        ))}
      </select>
    )
  })
}
