import { dayOffset, displayDate } from './analytics'

// One row per calendar Sunday. Dedupe people across all services that day.
export type SundayObservation = {
  date: string
  total: number
  scheduled: number
  recorded: number
}

export type AttendanceForecast = {
  date: string
  estimate: number | null
  low: number | null
  high: number | null
  method: string
  mae: number | null
  sampleSize: number
  backtests: number
  note: string
}

const minimumWeeks = 12
const maximumWeeks = 26
const windowSize = 6

function median(values: number[]) {
  values.sort((a, b) => a - b)
  const middle = Math.floor(values.length / 2)
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2
}

// Theil–Sen uses the median slope between pairs of Sundays, so an unusual
// service has less leverage than it would have in a least-squares trend.
function trend(values: number[], horizon: number) {
  const slopes: number[] = []
  for (let i = 0; i < values.length; i++)
    for (let j = i + 1; j < values.length; j++) slopes.push((values[j] - values[i]) / (j - i))
  const slope = median(slopes)
  const intercept = median(values.map((count, i) => count - slope * i))
  return Math.max(0, Math.round(intercept + slope * (values.length - 1 + horizon)))
}

function project(values: number[], horizon: number) {
  // Each trial freezes the data at the historical forecast date. Select a
  // method using only errors whose actual counts were already available then.
  const scores: { baseline: number; trend: number }[] = []
  const errors: number[] = []
  function predict(end: number) {
    const baseline = Math.round(median(values.slice(end - 4, end)))
    const fitted = trend(values.slice(end - windowSize, end), horizon)
    const known = scores[end - 1]
    const useTrend = known && known.trend < known.baseline
    return { baseline, fitted, estimate: useTrend ? fitted : baseline, useTrend }
  }
  for (let target = windowSize + horizon - 1; target < values.length; target++) {
    const { baseline, fitted, estimate } = predict(target - horizon + 1)
    const actual = values[target]
    const prior = scores[target - 1]
    scores[target] = {
      baseline: (prior?.baseline ?? 0) + Math.abs(actual - baseline),
      trend: (prior?.trend ?? 0) + Math.abs(actual - fitted),
    }
    errors.push(Math.abs(actual - estimate))
  }
  const { estimate, useTrend } = predict(values.length)
  const mae = errors.reduce((sum, error) => sum + error, 0) / errors.length
  errors.sort((a, b) => a - b)
  const width = Math.max(1, errors[Math.ceil(errors.length * 0.8) - 1])
  return {
    estimate,
    low: Math.max(0, estimate - width),
    high: estimate + width,
    method: useTrend ? 'Six-week robust trend' : 'Four-week median',
    mae: Math.round(mae * 10) / 10,
    backtests: errors.length,
  }
}

export function forecastAttendance(history: SundayObservation[], today: string): AttendanceForecast {
  const day = new Date(today)
  if (!Number.isFinite(day.valueOf()) || day.toISOString().slice(0, 10) !== today)
    throw new RangeError('Choose a valid forecast date.')
  const weekday = day.getUTCDay()
  const date = dayOffset(today, 7 - weekday)
  // On Sunday, today's services are still in progress. Both the projection
  // and its historical trials need two steps from the last complete Sunday.
  const horizon = weekday === 0 ? 2 : 1
  const rows = new Map<string, SundayObservation | null>()
  for (const row of history) {
    if (row.date < today) rows.set(row.date, rows.has(row.date) ? null : row)
  }

  const totals: number[] = []
  for (let i = 0; i < maximumWeeks; i++) {
    const expected = dayOffset(date, -7 * (horizon + i))
    const row = rows.get(expected)
    if (
      !row ||
      !Number.isSafeInteger(row.scheduled) ||
      row.scheduled < 1 ||
      row.recorded !== row.scheduled ||
      !Number.isSafeInteger(row.total) ||
      row.total < 1
    ) {
      if (totals.length >= minimumWeeks) break
      return {
        date,
        estimate: null,
        low: null,
        high: null,
        method: 'Insufficient history',
        mae: null,
        sampleSize: totals.length,
        backtests: 0,
        note:
          'A forecast needs 12 consecutive complete Sundays. Check the schedule and registers for ' +
          displayDate(expected, true) +
          ' and sync outstanding scans.',
      }
    }
    totals.push(row.total)
  }
  return {
    date,
    ...project(totals.reverse(), horizon),
    sampleSize: totals.length,
    note: 'The planning range uses past forecast errors. Special programmes and changes to the schedule may affect turnout.',
  }
}
