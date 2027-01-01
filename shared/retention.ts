import type { Bootstrap } from './types'

export type RetentionWindow = 30 | 60 | 90
export type RetentionTotals = {
  total: number
  retained: number
  pending: number
  uncovered: number
  unanchored: number
}
type Group = 'members' | 'visitors'
type Cohort = Record<Group, RetentionTotals> & { month: string }
type Observation = { id: string; group: Group; registered: number; start?: number; next?: number }
type Outcome = 'retained' | 'notReturned' | 'pending' | 'uncovered' | 'unanchored'

function empty(): RetentionTotals {
  return { total: 0, retained: 0, pending: 0, uncovered: 0, unanchored: 0 }
}

// Find the first recorded service day strictly after the start of the window.
function covered(days: number[], start: number, end: number) {
  let low = 0
  let high = days.length
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (days[mid] <= start) low = mid + 1
    else high = mid
  }
  return low < days.length && days[low] <= end
}

// All dates are calendar dates in Lagos. Callers supply only confirmed, scoped
// check-ins and the last *complete* day, inclusive. The result has no identities.
export function retention(
  data: Pick<Bootstrap, 'members' | 'events' | 'attendance' | 'priorVisitorRegistrations'>,
  through: string,
  days: RetentionWindow = 30,
  observe?: (id: string, group: Group, outcome: Outcome, month?: string) => void,
) {
  const cutoff = Date.parse(through)
  if (!Number.isFinite(cutoff) || new Date(cutoff).toISOString().slice(0, 10) !== through)
    throw new RangeError('Choose a valid retention date.')
  if (![30, 60, 90].includes(days)) throw new RangeError('Choose a 30, 60 or 90 day window.')

  // A visitor who later joined can appear in both groups, one window per group.
  // Start with the visible roster so a historical date never widens the viewer's scope.
  const people = new Map<string, { registered: number; windows: Observation[] }>()
  const observations: Observation[] = []
  for (const member of data.members) {
    const registered = Date.parse(member.registrationDate)
    const prior = data.priorVisitorRegistrations?.[member.id]
    let visitorDate = member.registrationType === 'First-Time Visitor' ? registered : Infinity
    if (prior && Date.parse(prior) < visitorDate) visitorDate = Date.parse(prior)
    const earliest = Math.min(registered, visitorDate)
    if (!(earliest <= cutoff)) continue
    const windows: Observation[] = []
    if (member.registrationType === 'New Member' && registered <= cutoff) {
      windows.push({ id: member.id, group: 'members', registered, start: registered })
    }
    if (visitorDate <= cutoff)
      windows.push({ id: member.id, group: 'visitors', registered: visitorDate })
    people.set(member.id, { registered: earliest, windows })
    observations.push(...windows)
  }
  const events = new Map(data.events.map((event) => [event.id, Date.parse(event.date)]))
  const recorded = new Set<number>()
  for (const row of data.attendance) {
    const person = people.get(row.memberId)
    const date = events.get(row.eventId)
    if (!person || date === undefined || !(date >= person.registered && date <= cutoff)) continue
    recorded.add(date)

    // Retain only the first two distinct dates, even when uploads arrive out of order.
    for (const visit of person.windows) {
      if (date < visit.registered) continue
      if (visit.start === undefined || date < visit.start) {
        visit.next = visit.start
        visit.start = date
      } else if (date > visit.start && (visit.next === undefined || date < visit.next)) {
        visit.next = date
      }
    }
  }

  const totals = { members: empty(), visitors: empty() }
  const cohorts = new Map<string, Cohort>()
  const serviceDays = [...recorded].sort((a, b) => a - b)
  for (const { id, group, start, next } of observations) {
    if (start === undefined) {
      totals[group].unanchored++
      observe?.(id, group, 'unanchored')
      continue
    }
    const month = new Date(start).toISOString().slice(0, 7)
    let cohort = cohorts.get(month)
    if (!cohort) {
      cohort = { month, members: empty(), visitors: empty() }
      cohorts.set(month, cohort)
    }
    const end = start + days * 86400000
    const status = end > cutoff ? 'pending' : covered(serviceDays, start, end) ? 'total' : 'uncovered'
    const returned = status === 'total' && next !== undefined && next <= end
    observe?.(id, group, status === 'total' ? (returned ? 'retained' : 'notReturned') : status, month)
    for (const count of [totals[group], cohort[group]]) {
      count[status]++
      if (returned) count.retained++
    }
  }
  return { ...totals, cohorts: [...cohorts.values()].sort((a, b) => b.month.localeCompare(a.month)) }
}
