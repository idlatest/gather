export type Role = 'system' | 'admin' | 'pastor' | 'leader' | 'attendance' | 'care' | 'member'
export type User = {
  id: string
  name: string
  role: Role
  unit?: string
  memberId?: string
  mustChangePassword?: boolean
}
export type Account = User & { disabled: boolean; mustChangePassword: boolean }
export type Workspace = {
  mode: 'local' | 'production' | 'demo'
  configured: boolean
  churchName: string
  workspaceId: string
}
export const orgKinds = ['branch', 'zone', 'committee', 'department', 'fellowship', 'household'] as const
export type OrgKind = (typeof orgKinds)[number]
export type OrgSettings = {
  version: number
  branch: boolean
  department: boolean
  fellowship: boolean
}
export type Appointment = {
  id: string
  memberId: string
  position: string
  startDate?: string
  endDate?: string
}
export type UnitHistoryEntry = {
  id: string
  memberId: string
  memberName: string
  action: 'Joined' | 'Left' | 'Appointed' | 'Ended' | 'Existing member'
  date: string
  by: string
  detail: string
}
export type OrgUnit = {
  id: string
  kind: OrgKind
  name: string
  branchId?: string
  leaderId?: string
  appointments?: Appointment[]
  version: number
}
export type Branding = {
  revision: string
  logo?: string
  accent: string
  cardNote: string
  cardPhoto: boolean
}
export type Milestone = {
  id: string
  memberId: string
  kind:
    | 'Registration'
    | 'Status'
    | 'Transfer'
    | 'Exit'
    | 'Assignment'
    | 'Baptism'
    | 'Discipleship'
    | 'Membership'
  date: string
  detail: string
  by: string
  recordedAt: string
}
export const memberTypes = [
  'New Member',
  'Existing Member',
  'Transferred Member',
  'Distant Member',
] as const
export const visitorTypes = ['First-Time Visitor', 'Returning Visitor'] as const
export type Member = {
  id: string
  // Issued by Gather. Older offline snapshots may only contain the internal id.
  publicId?: string
  attendanceExpectation?: { mode: 'regular' | 'flexible'; from?: string; until?: string }
  profileVersion?: number
  firstName: string
  surname: string
  middleName?: string
  registrationDate: string
  registrationType: (typeof memberTypes)[number] | (typeof visitorTypes)[number]
  status: 'New Member' | 'Active Member' | 'On Leave' | 'Transferred' | 'Exited' | 'Student' | 'Visitor'
  gender?: 'Male' | 'Female'
  dob?: string
  branch?: string
  anniversary?: string
  maritalStatus?: string
  stateOfOrigin?: string
  lga?: string
  phone?: string
  altPhone?: string
  whatsapp?: string
  email?: string
  street?: string
  city?: string
  state?: string
  country?: string
  preferredChannel?: string
  baptismYear?: string
  zone?: string
  committee?: string
  department?: string
  fellowship?: string
  additionalCommittees?: string[]
  additionalDepartments?: string[]
  additionalFellowships?: string[]
  household?: string
  relationship?: string
  occupation?: string
  skills?: string
  emergencyName?: string
  emergencyRelationship?: string
  emergencyPhone?: string
  consent?: boolean
  contactConsent?: boolean
  signature?: string
  signedDate?: string
  qrHash?: string
}
export function departed(m: Pick<Member, 'status'>) {
  return m.status === 'Transferred' || m.status === 'Exited'
}
export type MemberInput = Omit<
  Member,
  'id' | 'publicId' | 'qrHash' | 'profileVersion' | 'attendanceExpectation'
> & {
  reason?: string
  duplicateOverrideReason?: string
}
export type Desk = {
  id: string
  name: string
  version: number
  paused: boolean
}
export type DeskStatus = Desk & {
  lastSeen: string
  operator: string
  eventId?: string
  pending: number
}
export type Service = {
  attendanceTarget?: number
  register?: import('./reconciliation').Register
  seriesId?: string
  frequency?: 'weekly' | 'fortnightly' | 'monthly'
  id: string
  name: string
  date: string
  time: string
  type: 'Sunday' | 'Midweek' | 'Special' | 'Unit'
  unit?: string
}
export type CheckIn = {
  id: string
  eventId: string
  memberId: string
  at: string
  station: string
  stationId?: string
  method: 'QR' | 'Manual'
  token?: string
  qrHash?: string
}
export type SyncResult = {
  id: string
  status: 'accepted' | 'duplicate' | 'rejected'
  reason?: string
  record?: CheckIn
}
export const taskKinds = ['General', 'Visitor welcome', 'New member integration'] as const
export type TaskKind = (typeof taskKinds)[number]
export const taskResults = [
  'Contacted',
  'Unable to reach',
  'Visit arranged',
  'Support offered',
  'Welcomed',
  'Referred',
  'No further contact',
] as const
export type TaskResult = (typeof taskResults)[number]
export type Task = {
  kind?: TaskKind
  version?: number
  createdAt?: string
  remindOn?: string
  escalation?: {
    at: string
    cause: 'Overdue' | 'Requested' | 'Officer unavailable'
    acknowledgedAt?: string
    acknowledgedBy?: string
  }
  id: string
  memberId: string
  officer: string
  reason: string
  due: string
  status: 'Open' | 'In progress' | 'Completed'
  history: {
    at: string
    by: string
    outcome: string
    event?: 'update' | 'escalation' | 'acknowledgement'
    result?: TaskResult
  }[]
}
export type Audit = { at: string; by: string; action: string; detail: string }
export type CorrectionRequest = {
  lateScan?: CheckIn
  id: string
  memberId: string
  eventId: string
  attendanceId?: string
  action: 'add' | 'remove'
  reason: string
  by: string
  at: string
}
export type Bootstrap = {
  user: User
  workspace?: Workspace
  desk?: Desk
  directEditsDisabled?: boolean
  portalPending?: number
  notices?: import('./notices').Notice[]
  units?: OrgUnit[]
  orgSettings?: OrgSettings
  branding?: Branding
  photoVersions?: Record<string, string>
  cardDistribution?: Record<string, import('./distribution').Handoff>
  cardPrints?: Record<string, string>
  memberAddedAt?: Record<string, string>
  contactEligibility?: Record<string, boolean>
  priorVisitorRegistrations?: Record<string, string>
  expiresAt: number
  demo: boolean
  members: Member[]
  events: Service[]
  attendance: CheckIn[]
  tasks: Task[]
  officers: User[]
  audit: Audit[]
  correctionRequests?: CorrectionRequest[]
}
