import { accessPolicy, recordedAdult } from './access-policy'
import { serviceForDesk } from '../shared/schedules'
import { hasUnit } from '../shared/organization'
import { departed } from '../shared/types'
import { canContact } from '../shared/care'
import { randomUUID } from 'node:crypto'
import type {
  Audit,
  Bootstrap,
  CheckIn,
  CorrectionRequest,
  Member,
  Milestone,
  Service,
  Task,
  User,
} from '../shared/types'
import type { Query } from './database'
import { digest, qrToken, randomKey } from './identity'
import { issueMembershipNumber } from './membership-numbers'

export const lagosDay = (time = Date.now()) => new Date(time + 3600000).toISOString().slice(0, 10)
export const memberId = (n: number) => 'CH-' + String(n).padStart(6, '0')
export const isAdmin = (u: User) => u.role === 'system' || u.role === 'admin'

export class RequestError extends Error {
  constructor(
    public code: number,
    message: string,
  ) {
    super(message)
  }
}
export function ensure(test: unknown, message: string, code = 400): asserts test {
  if (!test) throw new RequestError(code, message)
}

export async function schema(sql: Query) {
  for (const statement of [
    'CREATE TABLE IF NOT EXISTS settings (key_name TEXT PRIMARY KEY, value TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS members (id TEXT PRIMARY KEY, nonce TEXT NOT NULL UNIQUE, data TEXT NOT NULL, retired INTEGER DEFAULT 0 NOT NULL)',
    'CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, data TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS attendance (id TEXT PRIMARY KEY, event_id TEXT NOT NULL REFERENCES events(id), member_id TEXT NOT NULL REFERENCES members(id), data TEXT NOT NULL, voided INTEGER DEFAULT 0 NOT NULL)',
    'CREATE UNIQUE INDEX IF NOT EXISTS one_per_service ON attendance(event_id, member_id) WHERE voided=0',
    'CREATE TABLE IF NOT EXISTS removals (event_id TEXT NOT NULL REFERENCES events(id), member_id TEXT NOT NULL REFERENCES members(id), removed_at TEXT NOT NULL, PRIMARY KEY (event_id, member_id))',
    'CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY, event_id TEXT NOT NULL, member_id TEXT NOT NULL, attendance_id TEXT, error TEXT)',
    'CREATE TABLE IF NOT EXISTS correction_requests (id TEXT PRIMARY KEY, event_id TEXT NOT NULL REFERENCES events(id), member_id TEXT NOT NULL REFERENCES members(id), kind TEXT NOT NULL, requested_at TEXT NOT NULL, data TEXT NOT NULL, resolution TEXT)',
    'CREATE UNIQUE INDEX IF NOT EXISTS pending_request ON correction_requests(member_id,event_id,kind) WHERE resolution IS NULL',
    'CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, member_id TEXT NOT NULL REFERENCES members(id), data TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS audit (id TEXT PRIMARY KEY, logged_at TEXT NOT NULL, user_id TEXT NOT NULL, data TEXT NOT NULL)',
    'CREATE INDEX IF NOT EXISTS audit_timestamp ON audit(logged_at)',
  ])
    await sql.run(statement)
}

export async function rows<T>(sql: Query, query: string, params: string[] = []): Promise<T[]> {
  return (await sql.all<{ data: string }>(query, params)).map((r) => JSON.parse(r.data) as T)
}

export async function lookupMember(sql: Query, id: string) {
  const [row] = await sql.all<{ nonce: string; data: string }>(
    'SELECT nonce, data FROM members WHERE id=? AND retired=0',
    [id],
  )
  ensure(row, 'Member not found', 404)
  return { profile: JSON.parse(row.data) as Member, nonce: row.nonce }
}

export async function insertMember(sql: Query, secret: string, profile: Member) {
  const nonce = randomKey()
  const data = {
    ...profile,
    publicId: await issueMembershipNumber(sql),
    qrHash: digest(qrToken(secret, nonce)),
  }
  await sql.run('INSERT INTO members (id,nonce,data) VALUES (?,?,?)', [
    data.id,
    nonce,
    JSON.stringify(data),
  ])
  return data
}

export async function saveAttendance(sql: Query, record: CheckIn) {
  await sql.run('INSERT INTO attendance (id, event_id, member_id, data) VALUES (?,?,?,?)', [
    record.id,
    record.eventId,
    record.memberId,
    JSON.stringify(record),
  ])
}

export async function audit(sql: Query, user: User, action: string, detail: string) {
  const entry: Audit = { at: new Date().toISOString(), by: user.name, action, detail }
  await sql.run('INSERT INTO audit (id,logged_at,user_id,data) VALUES (?,?,?,?)', [
    randomUUID(),
    entry.at,
    user.id,
    JSON.stringify(entry),
  ])
}

function visibleProfile(m: Member, user: User, allowed: boolean): Member {
  if (isAdmin(user) || user.role === 'member') return m
  const {
    id,
    firstName,
    surname,
    registrationType,
    registrationDate,
    status,
    department,
    fellowship,
    committee,
    zone,
  } = m
  const basic = {
    id,
    publicId: m.publicId,
    firstName,
    surname,
    registrationType,
    registrationDate,
    status,
    department,
    fellowship,
    committee,
    zone,
  }
  if (user.role === 'leader' && user.unit) {
    // A secondary assignment can qualify a member without revealing their other groups.
    return {
      id,
      publicId: m.publicId,
      firstName,
      surname,
      registrationType,
      registrationDate,
      status,
      ...(m.attendanceExpectation && { attendanceExpectation: m.attendanceExpectation }),
      ...(hasUnit(m, 'department', user.unit) ? { department: user.unit } : { fellowship: user.unit }),
    }
  }
  if (user.role === 'pastor')
    return {
      ...basic,
      ...(m.attendanceExpectation && { attendanceExpectation: m.attendanceExpectation }),
      ...(m.additionalDepartments?.length && { additionalDepartments: m.additionalDepartments }),
      ...(m.additionalCommittees?.length && { additionalCommittees: m.additionalCommittees }),
      ...(m.additionalFellowships?.length && { additionalFellowships: m.additionalFellowships }),
    }
  if (user.role === 'attendance') return { ...basic, qrHash: m.qrHash }
  if (user.role !== 'care') return basic
  if (!m.contactConsent) return { ...basic, contactConsent: false }
  if (!allowed) return basic
  return {
    ...basic,
    phone: m.phone,
    email: m.email,
    ...(m.preferredChannel === 'WhatsApp' && { whatsapp: m.whatsapp }),
    preferredChannel: m.preferredChannel,
    contactConsent: true,
  }
}

export async function bootstrap(
  sql: Query,
  user: User,
  users: Map<string, User>,
  demo: boolean,
  expiresAt: number,
): Promise<Bootstrap> {
  const manager = isAdmin(user)
  const pastoral = manager || user.role === 'pastor'
  const care = user.role === 'care'
  const self = user.role === 'member'
  const restricted =
    pastoral || care || user.role === 'leader' ? (await accessPolicy(sql)).restricted : []
  const ageCheck = restricted.includes('ageCheck') && user.role === 'leader'
  const careCheck = restricted.includes('careCheck')
  const tasks = pastoral
    ? await rows<Task>(sql, 'SELECT data FROM tasks')
    : care
      ? (await rows<Task>(sql, 'SELECT data FROM tasks')).filter((t) => t.officer === user.id)
      : []
  const assigned = new Set(tasks.map((task) => task.memberId))
  const active = new Set(tasks.filter((t) => t.status !== 'Completed').map((t) => t.memberId))
  const today = lagosDay()
  const contactEligibility: Record<string, boolean> = {}
  const members = (await rows<Member>(sql, 'SELECT data FROM members WHERE retired=0 ORDER BY id'))
    .filter((m) => {
      if (self) return m.id === user.memberId
      if ((ageCheck || (care && careCheck)) && !recordedAdult(m.dob, today)) return false
      if (care) return assigned.has(m.id)
      if (user.role === 'leader')
        return (
          !!user.unit &&
          !departed(m) &&
          (hasUnit(m, 'department', user.unit) || hasUnit(m, 'fellowship', user.unit))
        )
      return true
    })
    .map((m) => {
      const allowed =
        (pastoral || (care && active.has(m.id))) &&
        canContact(m, today) &&
        (!careCheck || recordedAdult(m.dob, today))
      if (pastoral || care) contactEligibility[m.id] = allowed
      return visibleProfile(m, user, allowed)
    })
  const ids = new Set(members.map((m) => m.id))
  // A visitor can become a member without losing the original return window.
  // Only the scoped ID and first registration date are needed for analytics.
  const priorVisitorRegistrations: Record<string, string> = {}
  if (pastoral || user.role === 'leader') {
    const converted = new Set(
      members.filter((m) => m.registrationType !== 'First-Time Visitor').map((m) => m.id),
    )
    const originals = await rows<Milestone>(
      sql,
      "SELECT data FROM milestones WHERE data LIKE '%First-Time Visitor%'",
    )
    for (const item of originals) {
      if (
        item.kind !== 'Registration' ||
        !item.detail.startsWith('First-Time Visitor · ') ||
        !converted.has(item.memberId)
      )
        continue
      const current = priorVisitorRegistrations[item.memberId]
      if (!current || item.date < current) priorVisitorRegistrations[item.memberId] = item.date
    }
  }
  const services = care ? [] : await rows<Service>(sql, 'SELECT data FROM events')
  const events = services
    .filter((e) => e.type !== 'Unit' || user.role !== 'leader' || e.unit === user.unit)
    .map((event) => (pastoral ? event : serviceForDesk(event)))
  const eventIds = new Set(events.map((event) => event.id))
  const attendance = care
    ? []
    : (await rows<CheckIn>(sql, 'SELECT data FROM attendance WHERE voided=0'))
        .filter((r) => ids.has(r.memberId) && eventIds.has(r.eventId))
        .map(({ stationId, ...r }) =>
          stationId && (manager || user.role === 'attendance' || user.role === 'pastor')
            ? { ...r, stationId }
            : r,
        )
  const officers = pastoral ? [...users.values()].filter((u) => u.role === 'care') : care ? [user] : []
  const entries = manager
    ? await rows<Audit>(sql, 'SELECT data FROM audit ORDER BY logged_at DESC LIMIT 200')
    : []
  const correctionRequests = manager
    ? await rows<CorrectionRequest>(
        sql,
        'SELECT data FROM correction_requests WHERE resolution IS NULL ORDER BY requested_at',
      )
    : undefined
  return {
    user,
    expiresAt,
    demo,
    members,
    events,
    attendance,
    tasks: care && careCheck ? tasks.filter((task) => ids.has(task.memberId)) : tasks,
    officers,
    audit: entries,
    ...((pastoral || care) && { contactEligibility }),
    ...(Object.keys(priorVisitorRegistrations).length && { priorVisitorRegistrations }),
    correctionRequests,
  }
}
