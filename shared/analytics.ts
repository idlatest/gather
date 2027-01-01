import { canContact, taskKind } from './care'
import type { Bootstrap, CheckIn, Member, Service, Task } from './types'
import { retention } from './retention'

export const today = () => new Date(Date.now() + 3600000).toISOString().slice(0, 10)
export const dayOffset = (date: string, days: number) =>
  new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10)
export const displayDate = (date: string, year = false) =>
  new Date(date + 'T12:00:00Z').toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: year ? 'numeric' : undefined,
    timeZone: 'UTC',
  })
export const displayTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-US', {
    timeZone: 'Africa/Lagos',
    hour: 'numeric',
    minute: '2-digit',
  })
export const fullName = (m: Member) => [m.firstName, m.surname].join(' ')
export const nameWithMiddle = (m: Member) =>
  [m.firstName, m.middleName?.trim(), m.surname].filter(Boolean).join(' ')
export const membershipId = (m: Pick<Member, 'id' | 'publicId'>) => m.publicId ?? m.id
export function memberMatches(m: Member, q: string) {
  const search = q.trim().toLowerCase()
  if (m.publicId && /\d/.test(search)) {
    const code = search.toUpperCase().replace(/[-\s]/g, '')
    if (m.publicId.replaceAll('-', '').includes(code)) return true
  }
  // A search by first name and surname should also find people with middle names.
  if (m.middleName && fullName(m).toLowerCase().includes(search)) return true
  return [m.firstName, m.middleName, m.surname, m.id, m.phone]
    .join(' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .includes(search)
}
export const isRegistered = (m: Member) => !['Transferred', 'Exited', 'Visitor'].includes(m.status)
export const eligible = (m: Member) => isRegistered(m) && m.status !== 'On Leave'
// A flexible schedule changes the attendance denominator only. It does not
// remove anyone from the directory, the welcome queue or confirmed attendance.
export function expectedAttendance(m: Member, day = today()) {
  if (!eligible(m)) return false
  const rule = m.attendanceExpectation
  if (rule && (!rule.from || rule.from <= day) && (!rule.until || rule.until >= day))
    return rule.mode === 'regular'
  return m.registrationType !== 'Distant Member'
}
export const average = (series: number[]) =>
  series.length ? Math.round(series.reduce((sum, n) => sum + n, 0) / series.length) : 0
export const pct = (count: number, total: number) =>
  total ? Math.round((100 * count) / total) + '%' : '—'
export function eventOrder(a: Service, b: Service) {
  return (b.date + b.time).localeCompare(a.date + a.time)
}

export function attendanceIndex(records: CheckIn[]) {
  const byEvent = new Map<string, Set<string>>()
  for (const r of records) {
    if (!byEvent.has(r.eventId)) byEvent.set(r.eventId, new Set())
    byEvent.get(r.eventId)!.add(r.memberId)
  }
  return byEvent
}
export const segments = [
  { label: 'Consistent', color: '#147963', description: 'Attended at least 4 of 6 Sundays' },
  { label: 'Occasional', color: '#83c7ad', description: 'Attended 1 to 3 of 6 Sundays' },
  { label: 'Absent', color: '#edb65f', description: 'No visits in 6 recorded Sundays' },
  { label: 'New', color: '#9895d9', description: 'Joined during the last 6 Sundays' },
]
export function engagementSegment(joined: boolean, count: number) {
  return joined ? 3 : count >= 4 ? 0 : count ? 1 : 2
}
export type Insight = { member: Member; reason: string; evidence: string }
export type EngagementRow = {
  member: Member
  pattern:
    | 'Declining'
    | 'Extended absence'
    | 'Improving'
    | 'Consistent'
    | 'Occasional'
    | 'New'
    | 'Insufficient history'
  score: number | null
  recent: number
  previous: number | null
  otherVisit?: Service
  review?: Insight
  assigned?: Task
}

function attendancePattern(
  score: number | null,
  count: number,
  previous: number | null,
  joined: boolean,
): EngagementRow['pattern'] {
  if (score === null) return joined ? 'New' : 'Insufficient history'
  if (count === 0) return 'Extended absence'
  if (previous !== null && previous >= 8 && count <= 2) return 'Declining'
  if (previous !== null && previous <= 4 && count >= 4) return 'Improving'
  return count >= 4 ? 'Consistent' : 'Occasional'
}

export function summarize(data: Bootstrap, now = today(), confirmedRecords = data.attendance) {
  const byEvent = attendanceIndex(data.attendance)
  // The desk shows local scans immediately. Historical analysis waits for server acknowledgement.
  const confirmed = confirmedRecords === data.attendance ? byEvent : attendanceIndex(confirmedRecords)
  const past = data.events.filter((s) => s.date < now && confirmed.has(s.id)).sort(eventOrder)
  const sundayDates = new Map<string, Set<string>>()
  for (const s of past.filter((s) => s.type === 'Sunday')) {
    if (!sundayDates.has(s.date)) sundayDates.set(s.date, new Set())
    for (const id of confirmed.get(s.id)!) sundayDates.get(s.date)!.add(id)
  }
  const sundays = [...sundayDates].map(([date, ids]) => ({ date, ids, total: ids.size }))
  const members = data.members.filter(isRegistered)
  const visitors = data.members.filter((m) => m.status === 'Visitor')
  const open = data.tasks
    .filter((t) => t.status !== 'Completed')
    .sort((a, b) => a.due.localeCompare(b.due))
  const counts = [0, 0, 0, 0],
    alerts: Insight[] = []
  const recent = sundays.slice(0, 6),
    prior = sundays.slice(6, 18)
  const canReview = ['system', 'admin', 'pastor'].includes(data.user.role)
  const engagement: EngagementRow[] = []
  const engagementTotals = { scored: 0, declining: 0, absent: 0, improving: 0, consistent: 0 }
  const since = dayOffset(now, -30)
  const sinceTime = Date.parse(since + 'T00:00:00+01:00')
  const assigned = new Map<string, Task>()
  const otherVisits = new Map<string, Service>()
  const start = recent.at(-1)?.date
  if (canReview) {
    for (const task of data.tasks) {
      if (task.status === 'Completed' && task.history.some((h) => Date.parse(h.at) >= sinceTime))
        assigned.set(task.memberId, task)
    }
    // Show the earliest open assignment in preference to a completed one.
    for (let i = open.length - 1; i >= 0; i--) assigned.set(open[i].memberId, open[i])
    for (const event of past) {
      if (!start || event.date < start) break
      if (event.type === 'Sunday') continue
      for (const id of confirmed.get(event.id)!) {
        if (!otherVisits.has(id)) otherVisits.set(id, event)
      }
    }
  }
  for (const m of data.members) {
    if (m.registrationDate > now) continue
    const existing = assigned.get(m.id)
    const task =
      existing?.status === 'Completed' &&
      m.status === 'New Member' &&
      taskKind(existing) === 'Visitor welcome'
        ? undefined
        : existing
    if (m.status === 'Visitor') {
      if (
        canReview &&
        !task &&
        (data.contactEligibility?.[m.id] ?? canContact(m, now)) &&
        m.registrationDate >= since
      )
        alerts.push({
          member: m,
          reason: 'Visitor welcome',
          evidence: 'Registered ' + displayDate(m.registrationDate),
        })
      continue
    }
    if (!expectedAttendance(m, now)) {
      if (canReview && !task && eligible(m) && m.status === 'New Member' && m.registrationDate >= since)
        alerts.push({
          member: m,
          reason: 'New member welcome',
          evidence: 'Joined ' + displayDate(m.registrationDate),
        })
      continue
    }
    // Wait for a full window of expected Sundays after a flexible period.
    const continuous = !m.attendanceExpectation || recent.every((s) => expectedAttendance(m, s.date))
    const count = recent.filter((s) => s.date >= m.registrationDate && s.ids.has(m.id)).length
    const joined = !!start && m.registrationDate > start
    const score = recent.length === 6 && continuous && !joined ? Math.round((100 * count) / 6) : null
    const previous =
      prior.length === 12 &&
      m.registrationDate <= prior[11].date &&
      (!m.attendanceExpectation || prior.every((s) => expectedAttendance(m, s.date)))
        ? prior.filter((s) => s.ids.has(m.id)).length
        : null
    const pattern = attendancePattern(score, count, previous, joined)
    if (recent.length === 6 && (joined || continuous)) counts[engagementSegment(joined, count)]++
    if (score !== null) engagementTotals.scored++
    if (count >= 4 && score !== null) engagementTotals.consistent++
    if (pattern === 'Declining') engagementTotals.declining++
    if (pattern === 'Extended absence') engagementTotals.absent++
    if (pattern === 'Improving') engagementTotals.improving++
    if (!canReview) continue
    const other = otherVisits.get(m.id)
    const otherVisit = other && other.date >= m.registrationDate ? other : undefined
    let review: Insight | undefined
    if (!task) {
      if (m.status === 'New Member' && m.registrationDate >= since)
        review = {
          member: m,
          reason: 'New member welcome',
          evidence: 'Joined ' + displayDate(m.registrationDate),
        }
      else if (pattern === 'Extended absence' || pattern === 'Declining') {
        const absent = pattern === 'Extended absence'
        const evidence = absent
          ? '0 of the last 6 recorded Sundays'
          : previous + ' of 12 previous Sundays, then ' + count + ' of 6'
        review = {
          member: m,
          reason: absent ? 'Extended absence' : 'Attendance decline',
          evidence:
            evidence + (otherVisit ? ' · Other service on ' + displayDate(otherVisit.date, true) : ''),
        }
      }
      if (review) alerts.push(review)
    }
    engagement.push({
      member: m,
      pattern,
      score,
      recent: count,
      previous,
      otherVisit,
      review,
      assigned: task,
    })
  }
  const memberById = new Map(data.members.map((m) => [m.id, m]))
  const eventById = new Map(data.events.map((e) => [e.id, e]))
  return {
    members,
    visitors,
    open,
    counts,
    alerts,
    byEvent,
    confirmedByEvent: confirmed,
    past,
    sundays,
    eventById,
    memberById,
    engagement,
    engagementTotals,
  }
}
export type Summary = ReturnType<typeof summarize>
export function visitorReturn(data: Bootstrap, now = today()) {
  const { visitors } = retention(data, dayOffset(now, -1))
  return { mature: visitors.total, returned: visitors.retained }
}
