import { isMultiple, maxAssignments, unitNameKey, unitNames } from './organization'
import { departed, type Member, type OrgUnit } from './types'

export const batchLimit = 300
export const batchKinds = ['committee', 'zone', 'department', 'fellowship'] as const

// Single-person moves can end appointments. Leave those cases for
// Organization, where the operator can review the specific leadership role.
export function assignmentIssue(member: Member, unit: OrgUnit, units: OrgUnit[]) {
  if (!batchKinds.some((kind) => kind === unit.kind)) return 'Choose a supported unit'
  if (member.status === 'Visitor' || departed(member)) return 'Current members only'
  const names = unitNames(member, unit.kind)
  if (names.some((name) => unitNameKey(name) === unitNameKey(unit.name))) return 'Already assigned'
  if (isMultiple(unit.kind) && names.length >= maxAssignments) return 'Assignment limit reached'
  if (unit.branchId) {
    const branch = units.find((u) => u.id === unit.branchId && u.kind === 'branch')
    if (!branch || branch.name !== member.branch) return 'Different branch'
  }
  if (unit.kind === 'zone' && member.zone) {
    const previous = units.find((u) => u.kind === 'zone' && u.name === member.zone)
    if (
      previous?.leaderId === member.id ||
      previous?.appointments?.some((p) => p.memberId === member.id)
    )
      return 'Review leadership in Organization'
  }
}
