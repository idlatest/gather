import { needsAcknowledgement } from './care'
import type { Bootstrap, Service } from './types'
import { dayOffset, eligible, summarize } from './analytics'
import { retention } from './retention'

export type ReportPeriod = { kind: 'weekly' | 'monthly'; start: string; end: string }
export type SavedReport = { id: string; generatedAt: string; version: number; report: LeadershipReport }
export type LeadershipReport = ReturnType<typeof buildLeadershipReport>

// The input is a Lagos calendar date. Arithmetic on midnight UTC keeps these
// date-only boundaries identical in the browser, SQLite worker and hosted API.
export function completedPeriods(today: string): ReportPeriod[] {
  const monday = dayOffset(today, -((new Date(today).getUTCDay() + 6) % 7))
  const lastMonth = dayOffset(today.slice(0, 7) + '-01', -1)
  return [
    { kind: 'weekly', start: dayOffset(monday, -7), end: dayOffset(monday, -1) },
    { kind: 'monthly', start: lastMonth.slice(0, 7) + '-01', end: lastMonth },
  ]
}

const serviceTypes: Service['type'][] = ['Sunday', 'Midweek', 'Unit', 'Special']

// This is the only value serialized to the report archive. Project individual
// histories onto explicit counts, never profile, unit, task or event text.
export function buildLeadershipReport(data: Bootstrap, period: ReportPeriod, today: string) {
  const { start, end, kind } = period
  const previous = completedPeriods(start).find((p) => p.kind === kind)!
  const members = data.members.filter((m) => m.registrationDate <= end)
  const snapshot = { ...data, members }
  const stats = summarize(snapshot, dayOffset(end, 1))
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
    const roster = members.filter((m) => m.registrationDate <= to && eligible(m))
    return {
      scheduled,
      recorded,
      checkIns,
      distinct: people.size,
      eligible: roster.length,
      reached: roster.filter((m) => people.has(m.id)).length,
      newMembers: members.filter(
        (m) =>
          m.registrationType === 'New Member' && m.registrationDate >= from && m.registrationDate <= to,
      ).length,
      newVisitors: data.members.filter((m) => {
        const priorDate = data.priorVisitorRegistrations?.[m.id]
        const date =
          m.registrationType === 'First-Time Visitor' && (!priorDate || m.registrationDate < priorDate)
            ? m.registrationDate
            : priorDate
        return date && date >= from && date <= to
      }).length,
      byType: byType.filter((row) => row.scheduled > 0),
    }
  }
  const current = attendance(start, end)
  const prior = attendance(previous.start, previous.end)
  const returnRates = retention(data, end)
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
