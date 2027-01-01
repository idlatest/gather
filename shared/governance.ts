import type { Role } from './types'

export const limitations = {
  merging: 'Reserve duplicate merges for system administrators',
  departure: 'Reserve member transfers and exits for system administrators',
  messages: 'Reserve message scheduling, rehearsals and notices for system administrators',
  messageApproval: 'Require a different system administrator to approve live messages',
  history: 'Reserve attendance imports for system administrators',
  reviews: 'Reserve portal request details and decisions for system administrators',
  assignments: 'Give pastors read-only access to follow-up tasks',
  selfEdit: 'Require office assistance for direct member profile and photo edits',
  ageCheck: 'Hide under-18s and people without a birth date from unit leaders',
  careCheck: 'Require a recorded adult birth date for follow-up officer access and new assignments',
}
export type Limitation = keyof typeof limitations
export type AccessPolicy = {
  version: string
  restricted: Limitation[]
  reviewDays: number
  auditDays: number
}
export const recoveryChecks = ['backup', 'restore'] as const
export type RecoveryCheck = {
  kind: (typeof recoveryChecks)[number]
  checkedOn: string
  reference: string
  passed: boolean
  by: string
  recordedAt: string
}
export type SecurityOverview = {
  policy: AccessPolicy
  checks: RecoveryCheck[]
  databaseBytes: number
  photos: number
  members: number
  audit: number
  auditReview: number
  pendingReview: number
  ageUnknown: number
  minors: number
  accounts: number
  mfa: number
  systemMissingMfa: number
}
export type ActiveSession = {
  id: string
  accountId: string
  name: string
  role: Role
  expiresAt: number
  issuedAt?: number
  device?: string
  current: boolean
}
