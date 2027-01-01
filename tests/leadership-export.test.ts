import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { strFromU8, unzipSync } from 'fflate'
import type { Bootstrap } from '../shared/types'
import { buildLeadershipReport, completedPeriods } from '../shared/leadership'
import { summarize } from '../shared/analytics'
import type { ContextValue } from '../src/components/common'

test('leadership workbook and PDF actions log the report and preserve the published totals and church name', async (t) => {
  const { window } = new JSDOM('<title>Gather</title><body/>', { url: 'http://localhost/' })
  Object.assign(globalThis, { window, document: window.document, HTMLElement: window.HTMLElement })
  const { createElement: h } = await import('react')
  const { render, screen, fireEvent, waitFor, cleanup } = await import('@testing-library/react')
  const { WorkspaceContext } = await import('../src/components/common')
  const { LeadershipPanel } = await import('../src/features/insights/LeadershipPanel')
  t.after(() => {
    cleanup()
    window.close()
  })
  const day = '2026-03-09'
  const period = completedPeriods(day)[0]
  const data: Bootstrap = {
    user: { role: 'pastor', name: 'Admin', id: 'ops' },
    audit: [],
    demo: true,
    expiresAt: 0,
    officers: [],
    tasks: [],
    members: [
      {
        id: 'secret',
        firstName: 'Private',
        surname: 'Example',
        registrationDate: period.start,
        registrationType: 'New Member',
        status: 'Active Member',
      },
    ],
    events: [{ id: 'sunday', date: period.end, type: 'Sunday', name: 'Worship', time: '09:00' }],
    attendance: [
      {
        id: '1',
        memberId: 'secret',
        eventId: 'sunday',
        at: period.end + 'T08:00:00Z',
        method: 'Manual',
        station: 'Main',
      },
    ],
  }
  const saved = {
    id: 'weekly',
    report: buildLeadershipReport(data, period, day),
    generatedAt: new Date().toISOString(),
    version: 2,
  }
  const value = {
    data,
    manageCare: true,
    church: 'Sample Church',
    stats: summarize(data),
    notify: t.mock.fn(),
    station: { data, pending: [] },
  } as unknown as ContextValue
  const requests: object[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/reports/leadership') return Response.json({ reports: [saved] })
    assert.equal(url, '/api/reports/exports')
    requests.push(JSON.parse(init.body as string))
    return Response.json({ ok: true })
  })
  let file: Blob | undefined
  t.mock.method(URL, 'createObjectURL', (blob: Blob) => {
    file = blob
    return 'blob:test'
  })
  t.mock.method(window.HTMLAnchorElement.prototype, 'click', () => {})
  const print = t.mock.method(window, 'print', () => {
    assert.equal(document.title, 'leadership-weekly-v2')
  })
  render(h(WorkspaceContext.Provider, { value }, h(LeadershipPanel)))
  fireEvent.click(await screen.findByRole('button', { name: 'Export Excel' }))
  await waitFor(() => assert(file))
  assert(file)
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()))
  const contents = strFromU8(files['xl/sharedStrings.xml'])
  assert.match(contents, /Sample Church/)
  assert.match(contents, /Sunday/)
  assert.doesNotMatch(contents, /Private|secret/)
  fireEvent.click(screen.getByRole('button', { name: 'Print or save PDF' }))
  await waitFor(() => assert.equal(print.mock.callCount(), 1))
  assert.equal(document.title, 'Gather')
  assert.deepEqual(requests, [
    { report: 'Leadership', format: 'Excel', count: 1 },
    { report: 'Leadership', format: 'Print', count: 1 },
  ])
})
