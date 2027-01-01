import { memberTypes, visitorTypes, type Bootstrap, type Member } from '../../../shared/types'
import { ageBand } from '../../lib/participation'
import { dayOffset, memberMatches, nameWithMiddle, type Summary } from '../../lib/analytics'
import { matchesUnits, memberUnits, type UnitFilters } from '../registration/UnitFilters'

export const statuses = [
  'All people',
  'Members',
  'Visitors',
  'New Member',
  'Active Member',
  'Student',
  'On Leave',
  'Transferred',
  'Exited',
]
export const qualityChecks = {
  Incomplete: 'Missing phone',
  'Missing photo': 'Missing photo',
  'Missing birth date': 'Missing birth date',
  'No zone': 'No zone',
}
export const checks = Object.keys(qualityChecks) as (keyof typeof qualityChecks)[]
export const duplicateFilter = 'Possible duplicates'
export const orderOptions = [
  'Newest first',
  'Oldest first',
  'Surname A–Z',
  'Surname Z–A',
  'Status A–Z',
  'Status Z–A',
  'Last attended',
  'Earliest last visit',
]
export const choices = {
  registrationType: [...memberTypes, ...visitorTypes],
  age: ['Under 18', '18–29', '30–44', '45–59', '60+', 'Unknown'],
  gender: ['Female', 'Male'],
  attendance: [
    'Attended in 30 days',
    'No check-in in 30 days',
    'No check-in in 90 days',
    'Never recorded',
  ],
}
export const locations = {
  state: 'Residence state',
  city: 'City or town',
  stateOfOrigin: 'State of origin',
  lga: 'LGA of origin',
}

export type Criteria = Partial<
  Record<keyof typeof choices | keyof typeof locations | 'from' | 'to', string>
>
export type Filters = { status: string; groups: UnitFilters; criteria: Criteria; order: string }
export const emptyFilters = (status = 'All people'): Filters => ({
  status,
  groups: {},
  criteria: {},
  order: orderOptions[0],
})

export function locationOptions(members: Member[], field: keyof typeof locations) {
  return [...new Set(members.flatMap((m) => (m[field] ? [m[field]] : [])))].sort((a, b) =>
    a.localeCompare(b),
  )
}

export function latestVisits(stats: Summary) {
  const last = new Map<string, string>()
  for (const [eventId, ids] of stats.confirmedByEvent) {
    const date = stats.eventById.get(eventId)?.date
    if (date) for (const id of ids) if (date > (last.get(id) ?? '')) last.set(id, date)
  }
  return last
}

function qualityMatch(m: Member, key: keyof typeof qualityChecks, photos: Bootstrap['photoVersions']) {
  if (key === 'Incomplete') return !m.phone?.trim()
  if (key === 'Missing photo') return !photos?.[m.id]
  if (key === 'Missing birth date') return !m.dob
  return !m.zone?.trim()
}

export function qualityCounts(data: Bootstrap) {
  return checks.map((key) => ({
    status: key,
    label: qualityChecks[key],
    count: data.members.filter((m) => qualityMatch(m, key, data.photoVersions)).length,
  }))
}

export function filterDirectory(
  data: Bootstrap,
  filters: Filters,
  query: string,
  last: Map<string, string>,
  day: string,
) {
  const { groups, status, criteria, order } = filters
  const issue = checks.find((key) => status === key)
  const from = dayOffset(day, criteria.attendance === 'No check-in in 90 days' ? -89 : -29)
  const matches = data.members.filter((member) => {
    if (!memberMatches(member, query) || !matchesUnits(member, groups, data.orgSettings)) return false
    if (issue) {
      if (!qualityMatch(member, issue, data.photoVersions)) return false
    } else if (status === 'Members') {
      if (member.status === 'Visitor') return false
    } else if (status === 'Visitors') {
      if (member.status !== 'Visitor') return false
    } else if (status !== duplicateFilter && status !== 'All people' && status !== member.status)
      return false
    if (criteria.from && member.registrationDate < criteria.from) return false
    if (criteria.to && member.registrationDate > criteria.to) return false
    if (criteria.age && ageBand(member, day) !== criteria.age) return false
    if (criteria.gender && member.gender !== criteria.gender) return false
    if (criteria.registrationType && member.registrationType !== criteria.registrationType) return false
    if (criteria.state && member.state !== criteria.state) return false
    if (criteria.city && member.city !== criteria.city) return false
    if (criteria.stateOfOrigin && member.stateOfOrigin !== criteria.stateOfOrigin) return false
    if (criteria.lga && member.lga !== criteria.lga) return false
    if (!criteria.attendance) return true
    const visit = last.get(member.id)
    if (criteria.attendance === 'Never recorded') return !visit
    return criteria.attendance === 'Attended in 30 days'
      ? !!visit && visit >= from
      : !visit || visit < from
  })
  return matches.sort((a, b) => {
    const byName = () =>
      a.surname.localeCompare(b.surname) || nameWithMiddle(a).localeCompare(nameWithMiddle(b))
    if (order === 'Surname A–Z') return byName()
    if (order === 'Surname Z–A') return -byName()
    if (order === 'Status A–Z' || order === 'Status Z–A')
      return a.status.localeCompare(b.status) * (order === 'Status A–Z' ? 1 : -1) || byName()
    if (order === 'Last attended' || order === 'Earliest last visit') {
      const left = last.get(a.id),
        right = last.get(b.id)
      if (!left || !right) return Number(!!right) - Number(!!left) || byName()
      return left.localeCompare(right) * (order === 'Last attended' ? -1 : 1) || byName()
    }
    const comparison = b.registrationDate.localeCompare(a.registrationDate)
    return (
      (order === 'Oldest first' ? -comparison : comparison) || a.firstName.localeCompare(b.firstName)
    )
  })
}

export function filterTitle({ status, criteria, groups, order }: Filters) {
  return [
    status,
    ...memberUnits.map((kind) => groups[kind] && kind + ' · ' + groups[kind]),
    criteria.registrationType,
    criteria.age,
    criteria.gender,
    criteria.attendance,
    ...Object.entries(locations).map(([field, label]) => {
      const value = criteria[field as keyof typeof locations]
      return value && label + ' · ' + value
    }),
    criteria.from && 'From ' + criteria.from,
    criteria.to && 'Through ' + criteria.to,
    order !== orderOptions[0] ? order : '',
  ]
    .filter(Boolean)
    .join(' / ')
}

// Search strings, selected IDs and personal profiles never enter presets.
// Only fixed options, registration range and administrator-selected grouping filters are retained.
export function presetKey(data: Bootstrap) {
  return data.workspace?.workspaceId
    ? JSON.stringify(['gather-directory-v1', data.workspace.workspaceId, data.user.id])
    : undefined
}

export function readPresets(key?: string): Filters[] {
  if (!key) return []
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(key) ?? '[]')
    if (!Array.isArray(stored)) return []
    return stored.slice(0, 12).filter((f) => {
      const validValues = (v: unknown, keys: readonly string[]) =>
        !!v &&
        typeof v === 'object' &&
        !Array.isArray(v) &&
        Object.entries(v).every(
          ([k, value]) => keys.includes(k) && typeof value === 'string' && value.length <= 180,
        )
      return (
        f &&
        typeof f === 'object' &&
        Object.keys(f).every((k) => ['status', 'groups', 'criteria', 'order'].includes(k)) &&
        [...statuses, ...checks, duplicateFilter].includes(f.status) &&
        orderOptions.includes(f.order) &&
        validValues(f.groups, memberUnits) &&
        validValues(f.criteria, [...Object.keys(choices), ...Object.keys(locations), 'from', 'to'])
      )
    })
  } catch {
    return []
  }
}
