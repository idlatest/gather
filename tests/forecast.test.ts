import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dayOffset } from '../shared/analytics'
import { forecastAttendance, type SundayObservation } from '../shared/forecast'

const monday = '2024-03-25'
const sunday = '2024-03-31'
const rising = (i: number) => 80 + 4 * i
function history(count = 12, total = rising): SundayObservation[] {
  return Array.from({ length: count }, (_, i) => ({
    date: dayOffset(sunday, (i - count) * 7),
    scheduled: 2,
    recorded: 2,
    total: total(i),
  }))
}

test('a sustained weekly rise beats the median in chronological trials across leap day', () => {
  const rows = history().reverse()
  const original = structuredClone(rows)
  const result = forecastAttendance(rows, monday)
  assert.deepEqual(rows, original)
  assert.equal(result.date, sunday)
  assert.equal(result.method, 'Six-week robust trend')
  assert.equal(result.estimate, 128)
  assert.equal(result.sampleSize, 12)
  assert.equal(result.backtests, 6)
  // The first forecast used the baseline before any test errors were known.
  assert.equal(result.mae, 1.7)
  assert.deepEqual([result.low, result.high], [127, 129])
})

test('Sunday excludes partial and future data and tests a two-week horizon without leakage', () => {
  const rows = history()
  const result = forecastAttendance(rows, sunday)
  assert.equal(result.date, '2024-04-07')
  assert.equal(result.estimate, 132)
  assert.equal(result.backtests, 5)
  // The first trial's actual result was unavailable at the second forecast
  // origin. Both used the median and missed by 14, the next three were exact.
  assert.equal(result.mae, 5.6)
  assert.deepEqual([result.low, result.high], [118, 146])
  rows.push(
    { date: sunday, total: 1, recorded: 1, scheduled: 2 },
    { date: result.date, total: 0, recorded: 0, scheduled: 2 },
    { date: monday, total: 8000, recorded: 1, scheduled: 1 },
  )
  assert.deepEqual(forecastAttendance(rows, sunday), result)
})

test('an isolated spike does not drive the forecast and a declining trend cannot go negative', () => {
  const flat = history(12, (i) => (i === 11 ? 1200 : 90))
  const result = forecastAttendance(flat, monday)
  assert.equal(result.method, 'Four-week median')
  assert.equal(result.estimate, 90)
  assert.equal(result.mae, 185)
  const down = forecastAttendance(
    history(12, (i) => 23 - 2 * i),
    monday,
  )
  assert.equal(down.estimate, 0)
  assert.equal(down.low, 0)
})

test('unrecorded services, duplicate days and gaps block a projection without filling in zeroes', () => {
  const rows = history(26)
  const recent = rows.at(-4)!
  const others = rows.filter((row) => row !== recent)
  for (const input of [
    others,
    [...rows, recent],
    [...others, { ...recent, recorded: 1 }],
    [...others, { ...recent, total: 0 }],
    [...others, { ...recent, total: Number.NaN }],
    [...others, { ...recent, scheduled: 0, recorded: 0 }],
  ]) {
    const result = forecastAttendance(input, monday)
    assert.equal(result.sampleSize, 3)
    assert.equal(result.backtests, 0)
    assert.deepEqual([result.estimate, result.low, result.high, result.mae], [null, null, null, null])
    assert.match(result.note, /3 Mar 2024/)
  }
})

test('only a current stretch of 12 to 26 complete Sundays is used', () => {
  const rows = history(33)
  assert.equal(forecastAttendance([], monday).estimate, null)
  assert.equal(forecastAttendance(history(11), monday).estimate, null)
  assert.equal(forecastAttendance(rows, '2024-04-01').sampleSize, 0)
  const capped = forecastAttendance(rows, monday)
  assert.equal(capped.sampleSize, 26)
  assert.equal(capped.backtests, 20)
  assert.deepEqual(capped, forecastAttendance(rows.slice(-26), monday))
  rows.at(-13)!.recorded = 0
  assert.deepEqual(forecastAttendance(rows, monday), forecastAttendance(rows.slice(-12), monday))
  assert.throws(() => forecastAttendance(rows, '2025-02-29'), RangeError)
})
