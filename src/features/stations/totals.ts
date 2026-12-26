import type { CheckIn } from '../../../shared/types'

// Use the server snapshot directly. Workspace attendance also includes unacknowledged local rows.
export function serviceTotals(records: CheckIn[], eventId: string, now: number) {
  const stations = new Map<string, { name: string; count: number; latest: number }>()
  const arrivals = new Map<number, number>()
  let confirmed = 0,
    qr = 0,
    recent = 0
  for (const row of records) {
    if (row.eventId !== eventId) continue
    confirmed++
    if (row.method === 'QR') qr++
    const time = Date.parse(row.at)
    if (time > now - 5 * 60000 && time <= now) recent++
    const key = row.stationId ?? 'legacy:' + row.station
    const desk = stations.get(key) ?? { name: row.station, count: 0, latest: time }
    desk.count++
    if (time > desk.latest) {
      desk.name = row.station
      desk.latest = time
    }
    stations.set(key, desk)
    const slot = Math.floor(time / 900000) * 900000
    arrivals.set(slot, (arrivals.get(slot) ?? 0) + 1)
  }
  return {
    confirmed,
    qr,
    manual: confirmed - qr,
    recent,
    stations: [...stations].sort((a, b) => b[1].count - a[1].count),
    arrivals: [...arrivals].sort((a, b) => a[0] - b[0]),
  }
}
