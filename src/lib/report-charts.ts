import { dayOffset } from '../../shared/analytics'
import { scheduledImport } from '../../shared/history-import'
import type { CheckIn, Service } from '../../shared/types'

// Use matching day offsets so the last interval ends on the selected day,
// even for 365 days and periods crossing a leap day.
export function compareCheckIns(
  start: string,
  days: number,
  services: Service[],
  confirmed: Map<string, Set<string>>,
) {
  const size = days === 7 ? 7 : days === 30 ? 6 : days === 90 ? 9 : 12
  const previous = dayOffset(start, -days)
  function period(from: string) {
    const boundary = (index: number) => Math.ceil((index * days) / size)
    return Array.from({ length: size }, (_, i) => ({
      start: dayOffset(from, boundary(i)),
      end: dayOffset(from, boundary(i + 1) - 1),
      scheduled: 0,
      recorded: 0,
      count: 0,
    }))
  }
  const current = period(start)
  const prior = period(previous)
  const origin = Date.parse(previous)
  for (const service of services) {
    const day = (Date.parse(service.date) - origin) / 86400000
    if (day < 0 || day >= 2 * days) continue
    const row = (day < days ? prior : current)[Math.floor(((day % days) * size) / days)]
    row.scheduled++
    const n = confirmed.get(service.id)?.size
    if (!n) continue
    row.recorded++
    row.count += n
  }
  return current.map((row, i) => ({ current: row, prior: prior[i] }))
}

// Corrections and imports without a recorded time use the service time.
// They belong in the register, but would create a false spike in arrivals.
export function arrivalTimes(date: string, records: CheckIn[]) {
  const midnight = Date.parse(date + 'T00:00:00+01:00')
  const minutes = new Map<number, number>()
  let first = 1440,
    last = -1,
    total = 0
  for (const r of records) {
    if (r.station === 'Correction' || r.station === scheduledImport) continue
    const minute = Math.floor((Date.parse(r.at) - midnight) / 60000)
    if (!Number.isFinite(minute) || minute < 0 || minute >= 1440) continue
    first = Math.min(first, minute)
    last = Math.max(last, minute)
    minutes.set(minute, (minutes.get(minute) ?? 0) + 1)
    total++
  }
  if (!total) return { total, interval: 0, slots: [] }
  const interval = [5, 10, 15, 30, 60, 120, 180].find(
    (step) => Math.floor(last / step) - Math.floor(first / step) < 10,
  )!
  const from = Math.floor(first / interval)
  const time = (m: number) =>
    String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0')
  const slots = Array.from({ length: Math.floor(last / interval) - from + 1 }, (_, i) => ({
    start: time((from + i) * interval),
    end: time((from + i + 1) * interval),
    count: 0,
  }))
  for (const [minute, n] of minutes) slots[Math.floor(minute / interval) - from].count += n
  return { total, interval, slots }
}
