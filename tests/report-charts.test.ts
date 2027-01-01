import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { dayOffset } from '../shared/analytics'
import { scheduledImport, recordedImport } from '../shared/history-import'
import type { CheckIn, Service } from '../shared/types'
import { arrivalTimes, compareCheckIns } from '../src/lib/report-charts'

const start = '2024-02-29'
const event = (id: string, date: string): Service => ({
  id,
  date,
  name: 'Service',
  time: '09:00',
  type: 'Sunday',
})

test('each chart interval compares the same days, including leap days and the final day', () => {
  for (const days of [7, 30, 90, 365]) {
    const events = Array.from({ length: 2 * days + 2 }, (_, i) => {
      const date = dayOffset(start, i - days - 1)
      return event(date, date)
    })
    const confirmed = new Map(events.map((e) => [e.id, new Set(['a', 'b'])]))
    const series = compareCheckIns(start, days, events, confirmed)
    assert.equal(series[0].prior.start, dayOffset(start, -days))
    assert.equal(series.at(-1)!.current.end, dayOffset(start, days - 1))
    assert.equal(
      series.reduce((n, row) => n + row.current.count, 0),
      2 * days,
    )
    for (const { current, prior } of series) {
      assert.equal(current.start, dayOffset(prior.start, days))
      assert.equal(current.end, dayOffset(prior.end, days))
      assert.equal(current.count, prior.count)
      assert.equal(dayOffset(current.start, current.count / 2 - 1), current.end)
    }
  }
})

function scan(at: string, station = 'Desk'): CheckIn {
  return { id: 'scan', memberId: 'private', eventId: 'Sunday', station, at, method: 'Manual' }
}

test('time bars use WAT and exclude corrections, placeholder times and invalid dates', () => {
  const records = [
    scan('2024-02-28T23:00:00Z'),
    scan('2024-02-29T00:04:59+01:00', recordedImport),
    scan('2024-02-28T23:05:00Z', 'Correction'),
    scan('2024-02-28T23:05:00Z', scheduledImport),
    scan('2024-02-28T23:10:00Z'),
    scan('2024-02-29T23:00:00Z'),
    scan('Invalid'),
  ]
  assert.deepEqual(arrivalTimes(start, records), {
    interval: 5,
    total: 3,
    slots: [
      { start: '00:00', end: '00:05', count: 2 },
      { start: '00:05', end: '00:10', count: 0 },
      { start: '00:10', end: '00:15', count: 1 },
    ],
  })
  const fullDay = arrivalTimes(start, [...records, scan('2024-02-29T22:59:59Z')])
  assert.ok(fullDay.slots.length <= 10)
  assert.equal(fullDay.slots.at(-1)?.end, '24:00')
  assert.equal(fullDay.total, 4)
})

test('charts expose counts on focus, show gaps and keep member data out of labels', async (t) => {
  const { window } = new JSDOM('<body/>', { url: 'http://localhost/' })
  Object.assign(globalThis, { window, document: window.document, HTMLElement: window.HTMLElement })
  const { createElement: h } = await import('react')
  const { render, screen, fireEvent, cleanup } = await import('@testing-library/react')
  const { CheckInComparison, ServiceCharts } = await import('../src/features/insights/ReportCharts')
  t.after(() => {
    cleanup()
    window.close()
  })
  const series = compareCheckIns(
    start,
    7,
    [
      event('one', start),
      event('two', start),
      event('earlier', dayOffset(start, -7)),
      event('late', dayOffset(start, 5)),
    ],
    new Map([
      ['one', new Set(['private', 'second'])],
      ['earlier', new Set(['second'])],
    ]),
  )
  const view = render(h(CheckInComparison, { series, days: 7 }))
  assert.doesNotMatch(view.container.innerHTML, /private|\bsecond\b|NaN/)
  const pair = screen.getByRole('button', {
    name: /29 Feb 2024 · 2 check-ins · 1 of 2 recorded.*22 Feb 2024 · 1 check-in/,
  })
  const gap = screen.getAllByRole('button', { name: /No services scheduled/ })[0]
  fireEvent.focus(gap)
  assert.equal(gap.getAttribute('aria-pressed'), 'true')
  fireEvent.click(pair)
  assert.equal(pair.getAttribute('aria-pressed'), 'true')
  view.rerender(h(CheckInComparison, { series: compareCheckIns(start, 7, [], new Map()), days: 7 }))
  screen.getByText(/No confirmed check-ins/)
  assert.equal(screen.queryByRole('figure'), null)
  const report = {
    total: 4,
    members: 3,
    visitors: 1,
    arrivals: arrivalTimes(start, [
      scan(start + 'T08:12:00Z'),
      scan(start + 'T08:13:00Z'),
      scan(start + 'T08:16:00Z'),
    ]),
  }
  view.rerender(h(ServiceCharts, { report }))
  screen.getByText(/3 of 4 with recorded times/)
  screen.getByText('3 · 75%')
  screen.getByText('1 · 25%')
  const peak = screen.getByRole('button', { name: '09:10–09:15 WAT · 2 check-ins · Peak' })
  assert.equal(peak.getAttribute('aria-pressed'), 'true')
  fireEvent.click(screen.getByRole('button', { name: /09:15–09:20/ }))
  assert.equal(peak.getAttribute('aria-pressed'), 'false')
  assert.doesNotMatch(view.container.innerHTML, /private|Desk|NaN/)
  view.rerender(h(ServiceCharts, { report: { ...report, arrivals: arrivalTimes(start, []) } }))
  screen.getByText(/No recorded arrival times/)
  view.rerender(h(ServiceCharts, { report: { ...report, total: 0 } }))
  assert.equal(view.container.innerHTML, '')
})
