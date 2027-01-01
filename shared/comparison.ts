import { dayOffset } from './analytics'
import { completedPeriods, leadershipDateError } from './leadership'

export type CalendarPeriod = 'weekly' | 'monthly' | 'quarterly' | 'yearly'
export type Range = { start: string; end: string }
export type WindowPair = { current: Range; prior: Range }

// Lagos dates are stored as ISO dates. Never subtract a fixed number of days for
// calendar months, quarters or years, particularly across a leap February.
export function completedPeriod(kind: CalendarPeriod, before: string): Range {
  if (kind === 'weekly' || kind === 'monthly') {
    const { start, end } = completedPeriods(before).find((p) => p.kind === kind)!
    return { start, end }
  }
  const date = new Date(before)
  const months = kind === 'quarterly' ? 3 : 12
  date.setUTCMonth(Math.floor(date.getUTCMonth() / months) * months, 1)
  const end = dayOffset(date.toISOString().slice(0, 10), -1)
  date.setUTCMonth(date.getUTCMonth() - months)
  return { start: date.toISOString().slice(0, 10), end }
}

export function calendarComparison(kind: CalendarPeriod, before: string): WindowPair {
  const current = completedPeriod(kind, before)
  return { current, prior: completedPeriod(kind, current.start) }
}

export function comparisonError(current: Range, today: string) {
  if (
    [current.start, current.end].some(
      (d) => !/^\d{4}-\d\d-\d\d$/.test(d) || !Number.isFinite(Date.parse(d)) || dayOffset(d, 0) !== d,
    )
  )
    return 'Enter two valid dates.'
  return (
    leadershipDateError(current, today) ||
    (Date.parse(current.end) - Date.parse(current.start) >= 366 * 86400000
      ? 'Select at most 366 days.'
      : '')
  )
}

export function customComparison(current: Range): WindowPair {
  const days = (Date.parse(current.end) - Date.parse(current.start)) / 86400000 + 1
  return {
    current,
    prior: { start: dayOffset(current.start, -days), end: dayOffset(current.start, -1) },
  }
}

export type Departures = Record<'current' | 'prior', { transfers: number; exits: number }>
