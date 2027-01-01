import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import type { Bootstrap } from '../shared/types'
import type { ContextValue } from '../src/components/common'
import { summarize, today } from '../shared/analytics'
import { calendarComparison } from '../shared/comparison'

test('comparison views persist only settings, apply selected export columns and fail closed on audit errors', async (t) => {
  const { window } = new JSDOM('<body/>', { url: 'http://localhost/' })
  Object.assign(globalThis, {
    window,
    document: window.document,
    localStorage: window.localStorage,
    HTMLElement: window.HTMLElement,
  })
  const { createElement: h } = await import('react')
  const { render, screen, fireEvent, waitFor, cleanup } = await import('@testing-library/react')
  const { WorkspaceContext } = await import('../src/components/common')
  const { default: ComparePanel } = await import('../src/features/insights/ComparePanel')
  t.after(() => {
    cleanup()
    window.close()
  })
  const windows = calendarComparison('monthly', today())
  const data: Bootstrap = {
    user: { role: 'admin', name: 'Admin', id: 'ops' },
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
        stateOfOrigin: 'Abia',
        zone: 'West',
        registrationDate: windows.prior.start,
        registrationType: 'New Member',
        status: 'Active Member',
      },
    ],
    events: [windows.current, windows.prior].map(({ start }) => ({
      id: start,
      date: start,
      type: 'Sunday',
      name: 'Worship',
      time: '09:00',
    })),
    attendance: [windows.current, windows.prior].map(({ start }) => ({
      id: start,
      memberId: 'secret',
      eventId: start,
      at: start + 'T08:00:00Z',
      method: 'Manual',
      station: 'Main',
    })),
  }
  const notify = t.mock.fn()
  const value = {
    data,
    manageCare: true,
    admin: true,
    church: 'Sample Church',
    stats: summarize(data),
    notify,
    station: { data, pending: [] },
  } as unknown as ContextValue
  let audit = true
  const requests: object[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.startsWith('/api/reports/movement?'))
      return Response.json({ current: { transfers: 1, exits: 0 }, prior: { transfers: 0, exits: 0 } })
    assert.equal(url, '/api/reports/exports')
    requests.push(JSON.parse(init.body as string))
    return audit
      ? Response.json({ ok: true })
      : Response.json({ error: 'Audit unavailable' }, { status: 503 })
  })
  const downloads: Blob[] = []
  t.mock.method(URL, 'createObjectURL', (blob: Blob) => {
    downloads.push(blob)
    return 'blob:test'
  })
  t.mock.method(window.HTMLAnchorElement.prototype, 'click', () => {})
  const print = t.mock.method(window, 'print', () => {})
  const show = () => render(h(WorkspaceContext.Provider, { value }, h(ComparePanel)))
  const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
  const change = (name: string, value: string) =>
    fireEvent.change(screen.getByLabelText(name), { target: { value } })
  show()
  await waitFor(() => assert(!button('Export CSV').disabled))
  screen.getByText('Sample Church')
  screen.getByRole('button', { name: /Both periods ·? ?1/ })
  change('Group by', 'stateOfOrigin')
  screen.getByText('Abia')
  fireEvent.click(screen.getByLabelText('Change'))
  fireEvent.click(button('Save view'))
  assert.equal(localStorage.length, 1)
  assert.doesNotMatch(localStorage.getItem(localStorage.key(0)!)!, /Private|Example|Abia|secret/)
  cleanup()
  show()
  change('Saved comparison views', '0')
  screen.getByText('Abia')
  await waitFor(() => assert(!button('Export CSV').disabled))
  fireEvent.click(button('Export CSV'))
  await waitFor(() => assert.equal(downloads.length, 1))
  const csv = await downloads[0].text()
  assert.match(csv, /Abia/)
  assert.doesNotMatch(csv, /"Change"|secret|Private|Example/)
  assert.deepEqual(requests, [{ report: 'Attendance comparison', format: 'CSV', count: 1 }])
  fireEvent.click(button('Print or save PDF'))
  change('Group by', 'zone')
  await waitFor(() => assert(!button('Print or save PDF').disabled))
  assert.equal(print.mock.callCount(), 0)
  audit = false
  fireEvent.click(button('Print or save PDF'))
  await waitFor(() => assert.match(notify.mock.calls.at(-1)?.arguments[0] ?? '', /Audit unavailable/))
  assert.equal(print.mock.callCount(), 0)
  change('Compare', 'custom')
  change('Start date', '')
  screen.getByRole('alert')
  assert.equal(screen.queryByText('Export CSV'), null)
})
