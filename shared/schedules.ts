import type { Service } from './types'

export const frequencies = ['weekly', 'fortnightly', 'monthly'] as const
export type Frequency = (typeof frequencies)[number]
export const maxServices = 52
export const maxAttendanceTarget = 1_000_000

// The desk needs the open/closed decision. Planning targets and physical
// counts apply to the full service and never to a scoped roster.
export function serviceForDesk({ attendanceTarget: _target, register, ...service }: Service): Service {
  return register ? { ...service, register: { status: register.status } } : service
}
export const frequencyLabels: Record<Frequency, string> = {
  weekly: 'Weekly',
  fortnightly: 'Every two weeks',
  monthly: 'Monthly',
}
export function scheduleLabel(service: Service) {
  return service.frequency ? frequencyLabels[service.frequency] : ''
}

// Treat each date as a calendar day, keeping the WAT wall time unchanged.
// Recompute every month from the original day so February cannot shift March.
export function occurrenceDates(start: string, frequency: Frequency, count: number): string[] {
  if (!frequencies.includes(frequency) || !Number.isInteger(count) || count < 2 || count > maxServices)
    return []
  const first = new Date(start + 'T00:00:00Z')
  if (!Number.isFinite(first.valueOf()) || first.toISOString().slice(0, 10) !== start) return []
  const dates: string[] = []
  for (let i = 0; i < count; i++) {
    const day = new Date(first)
    if (frequency === 'monthly') {
      day.setUTCMonth(first.getUTCMonth() + i + 1, 0)
      day.setUTCDate(Math.min(first.getUTCDate(), day.getUTCDate()))
    } else {
      day.setUTCDate(first.getUTCDate() + i * (frequency === 'weekly' ? 7 : 14))
    }
    if (day.getUTCFullYear() > 9999) return []
    dates.push(day.toISOString().slice(0, 10))
  }
  return dates
}

type Slot = Pick<Service, 'date' | 'time' | 'name' | 'unit'>
const normalized = (value = '') => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
export function sameSlot(a: Slot, b: Slot) {
  return (
    a.date === b.date &&
    a.time === b.time &&
    normalized(a.name) === normalized(b.name) &&
    normalized(a.unit) === normalized(b.unit)
  )
}

export function conflicts(events: Service[], draft: Slot, dates: string[]) {
  const proposed = new Set(dates)
  return events
    .filter((event) => proposed.has(event.date) && sameSlot(event, { ...draft, date: event.date }))
    .map((event) => event.date)
}

export function seriesOf(events: Service[], selected: Service) {
  if (!selected.seriesId) return [selected]
  return events
    .filter((item) => item.seriesId === selected.seriesId)
    .sort((a, b) => a.date.localeCompare(b.date))
}
export function subsequent(events: Service[], selected: Service) {
  return seriesOf(events, selected).filter((item) => item.date >= selected.date)
}

export function changesOrder(events: Service[], selected: Service, date: string) {
  return seriesOf(events, selected).some(
    (item) =>
      item.id !== selected.id && (item.date < selected.date ? date <= item.date : date >= item.date),
  )
}

export function snapshot(events: Service[]) {
  return events.map(({ id, date, time }) => ({ id, date, time }))
}
