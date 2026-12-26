import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CheckIn } from '../shared/types'
import { serviceTotals } from '../src/features/stations/totals'

test('monitor scopes confirmed counts, compares capture times and groups renamed stations by identity', () => {
  const now = Date.parse('2026-12-20T09:20:00+01:00')
  const entry = (id: string, minutesAgo: number, overrides: Partial<CheckIn> = {}): CheckIn => ({
    id,
    memberId: id,
    eventId: 'early',
    method: 'QR',
    station: 'Entrance',
    stationId: '1',
    at: new Date(now - minutesAgo * 60000).toISOString(),
    ...overrides,
  })
  const records = [
    entry('a', 1),
    entry('b', 5, { station: 'Previous label', method: 'Manual' }),
    entry('c', 19, { stationId: '2' }),
    entry('d', -1, { stationId: undefined }),
    entry('e', 2, { eventId: 'late' }),
  ]
  const totals = serviceTotals(records, 'early', now)
  assert.equal(totals.confirmed, 4)
  assert.equal(totals.qr, 3)
  assert.equal(totals.manual, 1)
  assert.equal(totals.recent, 1)
  assert.deepEqual(totals.stations[0], ['1', { name: 'Entrance', count: 2, latest: now - 60000 }])
  assert.equal(totals.stations.length, 3)
  assert.deepEqual(totals.arrivals, [
    [now - 20 * 60000, 1],
    [now - 5 * 60000, 3],
  ])
  assert.equal(serviceTotals(records, 'missing', now).confirmed, 0)
})
