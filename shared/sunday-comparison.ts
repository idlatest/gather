import { unitNames } from './organization'
import { dayOffset, expectedAttendance, type Summary } from './analytics'
import type { Bootstrap } from './types'
import type { GroupComparison } from './intelligence'
import type { SundayObservation } from './forecast'

// Keep the actual calendar, including missing registers. An average over only
// the Sundays with check-ins would conceal breaks in the observation window.
export function sundayHistory(data: Bootstrap, stats: Summary, today: string) {
  const last = dayOffset(today, -(new Date(today).getUTCDay() || 7))
  const history: SundayObservation[] = Array.from({ length: 26 }, (_, i) => ({
    date: dayOffset(last, 7 * (i - 25)),
    total: 0,
    scheduled: 0,
    recorded: 0,
  }))
  const byDate = new Map(history.map((row) => [row.date, row]))
  for (const event of data.events) {
    if (event.type !== 'Sunday') continue
    const row = byDate.get(event.date)
    if (!row) continue
    row.scheduled++
    if (stats.confirmedByEvent.get(event.id)?.size) row.recorded++
  }
  for (const day of stats.sundays) {
    const row = byDate.get(day.date)
    if (row) row.total = day.total
  }
  return history
}

export function participationGroups(data: Bootstrap, stats: Summary, history: SundayObservation[]) {
  const window = history.slice(-8).reverse()
  const recentDates = window.slice(0, 4).map((d) => d.date)
  const priorDates = window.slice(4).map((d) => d.date)
  const complete = window.filter((d) => d.scheduled > 0 && d.recorded === d.scheduled).length
  const comparable = complete === 8
  const coverageNote = comparable
    ? 'The latest four Sundays compared with the preceding four. Each person counts once per period.'
    : 'Only ' +
      complete +
      ' of the last 8 Sundays have complete registers. Check the service schedule and sync outstanding attendance before comparing groups.'
  const committees = new Map<string, GroupComparison>()
  const zones = new Map<string, GroupComparison>()
  const fellowships = new Map<string, GroupComparison>()
  const branches = new Map<string, GroupComparison>()
  const departments = new Map<string, GroupComparison>()
  if (comparable) {
    const byDate = new Map(stats.sundays.map((d) => [d.date, d.ids]))
    for (const m of data.members) {
      if (!window.every((day) => expectedAttendance(m, day.date)) || m.registrationDate > recentDates[0])
        continue
      const recent = recentDates.some((date) => byDate.get(date)?.has(m.id))
      const prior = priorDates.some((date) => byDate.get(date)?.has(m.id))
      for (const [key, map] of [
        ['committee', committees],
        ['zone', zones],
        ['fellowship', fellowships],
        ['department', departments],
        ['branch', branches],
      ] as const) {
        for (const name of new Set(unitNames(m, key).map((value) => value.trim()))) {
          if (!name) continue
          const row = map.get(name) ?? { name, eligible: 0, recent: 0, prior: 0 }
          row.eligible++
          if (recent) row.recent++
          if (prior) row.prior++
          map.set(name, row)
        }
      }
    }
  }
  const visible = (map: Map<string, GroupComparison>) =>
    [...map.values()]
      .filter((row) => row.eligible >= 5)
      .sort((a, b) => a.recent - a.prior - (b.recent - b.prior) || a.name.localeCompare(b.name))
  return {
    recentDates,
    priorDates,
    comparable,
    coverageNote,
    committees: visible(committees),
    zones: visible(zones),
    fellowships: visible(fellowships),
    branches: visible(branches),
    departments: visible(departments),
  }
}
