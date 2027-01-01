import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import type { RegisterReview } from '../shared/reconciliation'
import type { ContextValue } from '../src/components/common'
import type { Service } from '../shared/types'

test('reconciliation requires verified queues and household check-in confirms only selected members', async (t) => {
  const { window } = new JSDOM('<body/>', { url: 'http://localhost/', pretendToBeVisual: true })
  Object.assign(globalThis, { window })
  for (const key of [
    'document',
    'navigator',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLTextAreaElement',
    'Node',
    'EventTarget',
    'Element',
    'ShadowRoot',
    'NodeFilter',
    'MutationObserver',
    'CustomEvent',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
  ] as const)
    Object.defineProperty(globalThis, key, { value: window[key], configurable: true })
  const { createElement: h } = await import('react')
  const { render, screen, cleanup, fireEvent, waitFor } = await import('@testing-library/react')
  const { WorkspaceContext } = await import('../src/components/common')
  const { Reconciliation } = await import('../src/features/Reconciliation')
  const { HouseholdCheckIn } = await import('../src/features/HouseholdCheckIn')
  t.after(() => {
    cleanup()
    window.close()
  })
  const event: Service = {
    id: 'service',
    name: 'Worship',
    date: '2026-09-30',
    time: '09:15',
    type: 'Sunday',
  }
  const checkIn = t.mock.fn(async () => ({}))
  const onClose = t.mock.fn()
  const value = {
    admin: true,
    notify: t.mock.fn(),
    station: { online: true, canScan: true, pending: [], checkIn, reload: async () => {} },
    data: {
      members: ['First', 'Second', 'Third', 'Fourth'].map((id, i) => ({
        firstName: id,
        surname: 'Sample',
        id,
        household: i === 3 ? 'Other' : 'Sample family',
        status: 'Active Member',
      })),
    },
    stats: { byEvent: new Map([[event.id, new Set(['Second'])]]) },
  } as unknown as ContextValue
  const review: RegisterReview = {
    status: 'open',
    version: 0,
    qr: 4,
    manual: 2,
    corrections: 0,
    stations: [{ name: 'Main', pending: 1, paused: false, lastSeen: new Date().toISOString() }],
  }
  const calls: object[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, '/api/events/service/register')
    if (init.body) {
      const body = JSON.parse(init.body as string)
      calls.push(body)
      if (body.counts) review.counts = body.counts
      review.status = body.action === 'close' ? 'closed' : 'reconciliation'
      review.version++
    }
    return Response.json(review)
  })
  const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
  const fill = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  render(h(WorkspaceContext.Provider, { value }, h(Reconciliation, { event, onClose })))
  await screen.findByLabelText('Physical headcount')
  assert.equal(button('Save headcount').disabled, true)
  fill('Physical headcount', '8')
  fill('Unregistered visitors', '1')
  fireEvent.click(button('Save headcount'))
  await screen.findByRole('checkbox')
  assert.equal(button('Close register').disabled, true)
  assert.equal((screen.getByRole('checkbox') as HTMLInputElement).disabled, true)
  review.stations[0].pending = 0
  fireEvent.click(button('Refresh totals'))
  await waitFor(() => assert.equal((screen.getByRole('checkbox') as HTMLInputElement).disabled, false))
  fireEvent.click(screen.getByRole('checkbox'))
  assert.equal(button('Close register').disabled, true)
  fill('Reason for the difference', 'Verified difference')
  fireEvent.click(button('Close register'))
  await waitFor(() => assert.equal(onClose.mock.callCount(), 1))
  assert.deepEqual(calls, [
    { action: 'reconcile', version: 0, counts: { physical: 8, unregisteredVisitors: 1, anonymous: 0 } },
    {
      action: 'close',
      version: 1,
      qr: 4,
      manual: 2,
      checkedStations: true,
      reason: 'Verified difference',
    },
  ])
  cleanup()
  render(
    h(
      WorkspaceContext.Provider,
      { value },
      h(HouseholdCheckIn, { event, onClose, household: 'Sample family' }),
    ),
  )
  assert.equal(screen.getAllByRole('checkbox').length, 3)
  assert.equal((screen.getByRole('checkbox', { name: /Second/ }) as HTMLInputElement).disabled, true)
  assert.equal(button('Check in selected (0)').disabled, true)
  fireEvent.click(screen.getByRole('checkbox', { name: /Third/ }))
  fireEvent.click(button('Check in selected (1)'))
  await screen.findByText(/Saved on this device/)
  assert.deepEqual(
    checkIn.mock.calls.map((c) => c.arguments),
    [['service', { memberId: 'Third' }]],
  )
})
