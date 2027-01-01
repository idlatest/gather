import { needsAcknowledgement } from './care'
import type { Bootstrap, Service } from './types'
import { dayOffset, expectedAttendance, summarize } from './analytics'
import { retention } from './retention'

type Dates = { start: string; end: string }
export type SavedPeriod = Dates & { kind: 'weekly' | 'monthly' }
export type ReportPeriod = SavedPeriod | (Dates & { kind: 'custom' })
export type GeneratedReport = { generatedAt: string; report: LeadershipReport }
export type SavedReport = GeneratedReport & { id: string; version: number }
export type ReportDocument = SavedReport | GeneratedReport
export type LeadershipReport = ReturnType<typeof buildLeadershipReport>

// The input is a Lagos calendar date. Arithmetic on midnight UTC keeps these
// date-only boundaries identical in the browser, SQLite worker and hosted API.
export function completedPeriods(today: string): SavedPeriod[] {
  const monday = dayOffset(today, -((new Date(today).getUTCDay() + 6) % 7))
  const lastMonth = dayOffset(today.slice(0, 7) + '-01', -1)
  return [
    { kind: 'weekly', start: dayOffset(monday, -7), end: dayOffset(monday, -1) },
    { kind: 'monthly', start: lastMonth.slice(0, 7) + '-01', end: lastMonth },
  ]
}

const daysBetween = (start: string, end: string) => (Date.parse(end) - Date.parse(start)) / 86400000

export function leadershipDateError({ start, end }: Dates, today: string) {
  if (!start || !end) return 'Enter both dates.'
  if (start > end) return 'Choose an end date on or after the start date.'
  if (end > today) return 'Choose a date no later than today in Lagos.'
  if (daysBetween('0001-01-01', start) <= daysBetween(start, end))
    return 'Choose a range with a valid preceding period.'
  return ''
}

function previousPeriod({ start, end, kind }: ReportPeriod): ReportPeriod {
  if (kind !== 'custom') return completedPeriods(start).find((p) => p.kind === kind)!
  const days = daysBetween(start, end) + 1
  return { kind, start: dayOffset(start, -days), end: dayOffset(start, -1) }
}

// Counts can include today. Participation and return windows need completed days.
export const historyThrough = (end: string, today: string) =>
  end === today ? dayOffset(today, -1) : end

const serviceTypes: Service['type'][] = ['Sunday', 'Midweek', 'Unit', 'Special']

export function leadershipRoster(data: Bootstrap, from: string, to: string) {
  const roster = data.members.filter((m) => m.registrationDate <= to && expectedAttendance(m, to))
  const newMembers = data.members.filter(
    (m) => m.registrationType === 'New Member' && m.registrationDate >= from && m.registrationDate <= to,
  )
  const newVisitors = data.members.filter((m) => {
    const priorDate = data.priorVisitorRegistrations?.[m.id]
    const date =
      m.registrationType === 'First-Time Visitor' && (!priorDate || m.registrationDate < priorDate)
        ? m.registrationDate
        : priorDate
    return date && date >= from && date <= to
  })
  return { roster, newMembers, newVisitors }
}

// This is the only value serialized to the report archive. Project individual
// histories onto explicit counts, never profile, unit, task or event text.
export function buildLeadershipReport(data: Bootstrap, period: ReportPeriod, today: string) {
  const { start, end, kind } = period
  const previous = previousPeriod(period)
  const through = historyThrough(end, today)
  const snapshot = { ...data, members: data.members.filter((m) => m.registrationDate <= through) }
  const stats = summarize(snapshot, dayOffset(through, 1))
  function attendance(from: string, to: string) {
    const people = new Set<string>()
    const byType = serviceTypes.map((type) => ({ type, scheduled: 0, recorded: 0, checkIns: 0 }))
    let scheduled = 0,
      recorded = 0,
      checkIns = 0
    for (const event of data.events) {
      if (event.date < from || event.date > to) continue
      const row = byType.find((item) => item.type === event.type)!
      scheduled++
      row.scheduled++
      const ids = stats.byEvent.get(event.id)
      if (!ids?.size) continue
      recorded++
      row.recorded++
      checkIns += ids.size
      row.checkIns += ids.size
      for (const id of ids) people.add(id)
    }
    const { roster, newMembers, newVisitors } = leadershipRoster(data, from, to)
    return {
      scheduled,
      recorded,
      checkIns,
      distinct: people.size,
      eligible: roster.length,
      reached: roster.filter((m) => people.has(m.id)).length,
      newMembers: newMembers.length,
      newVisitors: newVisitors.length,
      byType: byType.filter((row) => row.scheduled > 0),
    }
  }
  const current = attendance(start, end)
  const prior = attendance(previous.start, previous.end)
  const returnRates = retention(data, through)
  const { scored, absent, declining, improving, consistent } = stats.engagementTotals
  const sundays = stats.sundays.slice(0, 18)
  const care = {
    open: stats.open.length,
    overdue: stats.open.filter((task) => task.due < today).length,
    escalated: stats.open.filter((task) => !!task.escalation).length,
    awaitingReview: stats.open.filter(needsAcknowledgement).length,
    completed: data.tasks.length - stats.open.length,
    asOf: today,
  }
  const windowCounts = ({
    total,
    retained,
    pending,
    uncovered,
    unanchored,
  }: typeof returnRates.members) => ({ total, retained, pending, uncovered, unanchored })
  return {
    period: { start, end, kind },
    previous,
    current,
    prior,
    engagement: {
      scored,
      absent,
      declining,
      improving,
      consistent,
      comparable: stats.engagement.filter((row) => row.previous !== null).length,
      dates: sundays.map((d) => d.date),
    },
    retention: {
      members: windowCounts(returnRates.members),
      visitors: windowCounts(returnRates.visitors),
    },
    care,
  }
}
