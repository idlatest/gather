import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import type { IntelligenceReport } from '../shared/intelligence'
import type { ContextValue } from '../src/components/common'
import { dayOffset } from '../shared/analytics'

function fixture(): IntelligenceReport {
  const dates = Array.from({ length: 18 }, (_, i) => dayOffset('2026-12-20', -7 * i))
  return {
    today: '2026-12-25',
    through: '2026-12-24',
    history: dates.map((date, i) => ({ date, scheduled: 2, recorded: 2, total: 95 - i })).reverse(),
    forecast: {
      date: '2026-12-27',
      estimate: 96,
      low: 89,
      high: 103,
      sampleSize: 18,
      backtests: 12,
      method: 'Six-week robust trend',
      mae: 5.3,
      note: 'Local forecast for planning.',
    },
    priorities: [
      {
        title: 'Review the care queue',
        evidence: '2 open requests',
        action: 'Agree on next steps.',
        target: 'care',
      },
    ],
    branches: [{ name: 'North', eligible: 20, prior: 14, recent: 16 }],
    departments: [{ name: 'Choir', eligible: 10, prior: 9, recent: 6 }],
    comparable: true,
    coverageNote: 'All eight dates recorded.',
    recentDates: dates.slice(0, 4),
    priorDates: dates.slice(4, 8),
    engagement: { absent: 0, scored: 0, comparable: 0, improving: 0, declining: 0 },
  }
}

test('leadership intelligence chart, next steps, scoped comparisons and missing dates', async (t) => {
  const { window } = new JSDOM('<body/>', { url: 'http://localhost/' })
  Object.assign(globalThis, { window, document: window.document, HTMLElement: window.HTMLElement })
  const { createElement: h } = await import('react')
  const { render, screen, fireEvent, cleanup, waitFor } = await import('@testing-library/react')
  const { WorkspaceContext } = await import('../src/components/common')
  const { IntelligencePanel } = await import('../src/features/insights/IntelligencePanel')
  t.after(() => {
    cleanup()
    window.close()
  })
  const go = t.mock.fn()
  const onAsk = t.mock.fn()
  const report = fixture()
  function panel(role = 'pastor') {
    const value = {
      data: { user: { role } },
      church: 'Test Church',
      notify: t.mock.fn(),
      station: {},
      manageCare: true,
      go,
    } as unknown as ContextValue
    return h(WorkspaceContext.Provider, { value }, h(IntelligencePanel, { report, onAsk }))
  }
  const view = render(panel())
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
  screen.getByText('89–103')
  screen.getByText(/5.3 people across 12 historical forecasts/)
  click('20 Dec 2026 · 95 people')
  assert.match(screen.getByRole('status').textContent || '', /95 people/)
  fireEvent.click(screen.getByText('Show figures'))
  assert.equal(view.container.querySelectorAll('details[open] li').length, 18)
  screen.getByText('North')
  screen.getByText('2 more')
  click('Departments')
  screen.getByText('Choir')
  screen.getByText('3 fewer')
  assert.equal(screen.queryByText('North'), null)
  click('Open follow-up')
  assert.equal(go.mock.calls[0].arguments[0], 'Follow-up')
  click('Ask about trends')
  assert.match(onAsk.mock.calls[0].arguments[0], /attendance trends/)
  let file: Blob | undefined
  t.mock.method(URL, 'createObjectURL', (blob: Blob) => {
    file = blob
    return 'blob:test'
  })
  t.mock.method(window.HTMLAnchorElement.prototype, 'click', function (this: HTMLAnchorElement) {
    assert.equal(this.download, 'intelligence-2026-12-25.txt')
  })
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, '/api/reports/exports')
    assert.deepEqual(JSON.parse(init.body as string), {
      report: 'Intelligence',
      format: 'Text',
      count: 1,
    })
    return Response.json({ ok: true })
  })
  click('Download briefing')
  await waitFor(() => assert(file))
  assert(file)
  assert.match(await file.text(), /Planning range 89–103/)
  report.departments[0].eligible = 4
  view.rerender(panel('admin'))
  assert.equal(screen.queryByText('Choir'), null)
  screen.getByText(/No departments meet/)
  report.history.at(-1)!.recorded = 1
  report.forecast = {
    ...report.forecast,
    estimate: null,
    low: null,
    high: null,
    mae: null,
    note: 'Check the latest registers.',
  }
  report.comparable = false
  report.coverageNote = 'Incomplete records'
  view.rerender(panel('admin'))
  screen.getByText(/No estimate yet/)
  screen.getByText('Incomplete records')
  assert.doesNotMatch(view.container.textContent || '', /Planning range|89–103|5.3 people/)
  click('20 Dec 2026 · 1 of 2 registers recorded')
  report.history = []
  report.priorities = []
  view.rerender(panel('admin'))
  assert.equal(screen.queryByRole('figure'), null)
  screen.getByText(/No recommendations/)
  for (const role of ['attendance', 'member', 'care', 'leader']) {
    view.rerender(panel(role))
    assert.equal(view.container.textContent, '')
  }
})
