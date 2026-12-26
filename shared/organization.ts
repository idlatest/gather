import type { Member, OrgKind, OrgSettings } from './types'

export const maxAssignments = 50
export const unitNameKey = (name: string) =>
  name.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')

export const optionalKinds = ['branch', 'department', 'fellowship'] as const
export const defaultOrgSettings: OrgSettings = {
  branch: true,
  department: true,
  fellowship: true,
  version: 1,
}

export function isEnabled(settings: OrgSettings | undefined, kind: OrgKind): boolean {
  if (kind === 'branch' || kind === 'department' || kind === 'fellowship')
    return settings?.[kind] ?? true
  return true
}

export const extraKeys = {
  department: 'additionalDepartments',
  committee: 'additionalCommittees',
  fellowship: 'additionalFellowships',
} as const

export function isMultiple(kind: OrgKind): kind is keyof typeof extraKeys {
  return Object.hasOwn(extraKeys, kind)
}

// The first assignment stays in the original field so legacy profiles and station caches still work.
export function unitNames(member: Partial<Member>, kind: OrgKind): string[] {
  const first = member[kind]
  const more = isMultiple(kind) ? member[extraKeys[kind]] : undefined
  if (!more?.length) return first ? [first] : []
  return [...new Set(first ? [first, ...more] : more)]
}

export function hasUnit(member: Partial<Member>, kind: OrgKind, name: string) {
  return member[kind] === name || (isMultiple(kind) && !!member[extraKeys[kind]]?.includes(name))
}

export function setUnitNames<T extends Partial<Member>>(member: T, kind: OrgKind, names: string[]): T {
  const next = { ...member }
  const [first, ...more] = new Set(names.filter(Boolean))
  if (first) next[kind] = first
  else delete next[kind]
  if (isMultiple(kind)) {
    if (more.length) next[extraKeys[kind]] = more
    else delete next[extraKeys[kind]]
  }
  return next
}
