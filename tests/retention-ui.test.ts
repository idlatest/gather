import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import type { Bootstrap } from '../shared/types'

test('retention changes windows and month grouping, keeps CSV anonymous and hides data from attendance officers', async (t) => {
  const { window } = new JSDOM('<body/>', { url: 'http://localhost/' })
  Object.assign(globalThis, { window, document: window.document, HTMLElement: window.HTMLElement })
  const { createElement: h } = await import('react')
  const { render, screen, cleanup, fireEvent } = await import('@testing-library/react')
  const { RetentionPanel } = await import('../src/features/insights/RetentionPanel')
  t.after(() => {
    cleanup()
    window.close()
  })
  const data: Bootstrap = {
    user: { id: 'restricted', name: 'Private operator', role: 'leader', unit: 'Private Unit' },
    members: [
      {
        id: 'CH-001000',
        surname: 'Private surname',
        firstName: 'Private given name',
        phone: '555123456',
        status: 'New Member',
        registrationType: 'New Member',
        registrationDate: '2026-02-01',
      },
    ],
    priorVisitorRegistrations: { 'CH-001000': '2026-01-01' },
    events: [],
    attendance: [],
    tasks: [],
    officers: [],
    audit: [],
    demo: false,
    expiresAt: 0,
  }
  for (const date of ['2026-01-01', '2026-02-01', '2026-03-12']) {
    data.events.push({ id: date, name: 'Private service', type: 'Sunday', time: '09:00', date })
    data.attendance.push({
      id: 'check-' + date,
      eventId: date,
      memberId: 'CH-001000',
      station: 'Private station',
      method: 'Manual',
      at: date + 'T08:00:00Z',
    })
  }
  const through = '2026-05-01'
  const view = render(h(RetentionPanel, { data, through }))
  screen.getByText(/Assigned unit only/)
  screen.getByText('Feb 2026')
  screen.getByText('No complete data')
  screen.getByText('Check attendance coverage.')
  fireEvent.change(screen.getByLabelText('Return window'), { target: { value: '60' } })
  screen.getByText('1 of 1 returned')
  fireEvent.click(screen.getByRole('button', { name: 'First-time visitors' }))
  screen.getByText('Jan 2026')
  screen.getByText('1 of 1 returned')
  assert.doesNotMatch(view.container.textContent ?? '', /Private|CH-001000|555123456/)
  let exported: Blob | undefined
  let filename = ''
  t.mock.method(URL, 'createObjectURL', (blob: Blob) => {
    exported = blob
    return 'blob:test'
  })
  t.mock.method(window.HTMLAnchorElement.prototype, 'click', function (this: HTMLAnchorElement) {
    filename = this.download
  })
  fireEvent.click(screen.getByRole('button', { name: 'Export retention CSV' }))
  assert.equal(filename, 'retention-60-days-2026-05-01.csv')
  assert(exported)
  const file = await exported.text()
  assert.match(file, /"First-time visitors","2026-01","1","1","100%"/)
  assert.match(file, /"New members","2026-02","1","1","100%"/)
  assert.match(file, /Assigned unit only/)
  assert.doesNotMatch(file, /Private|CH-001000|555123456/)
  view.rerender(
    h(RetentionPanel, { data: { ...data, user: { ...data.user, role: 'attendance' } }, through }),
  )
  assert.equal(view.container.textContent, '')
})
