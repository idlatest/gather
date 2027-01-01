import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { Resvg } from '@resvg/resvg-js'
import jsQR from 'jsqr'
import type { Bootstrap, Member } from '../shared/types'
import type { ContextValue } from '../src/components/common'
import type { Station } from '../src/lib/use-station'
import { nameWithMiddle, summarize } from '../src/lib/analytics'

test('bulk print keeps filtered selections across pages, prevents partial printing and fits ten scannable cards per sheet', async (t) => {
  const { window } = new JSDOM('<html><body></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  })
  Object.assign(globalThis, { window })
  for (const key of [
    'document',
    'location',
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
    'FormData',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
  ] as const)
    Object.defineProperty(globalThis, key, { value: window[key], configurable: true })
  const { createElement: h } = await import('react')
  const { render, screen, cleanup, fireEvent } = await import('@testing-library/react')
  const { WorkspaceContext } = await import('../src/components/common')
  const { BulkCards } = await import('../src/features/branding/BulkCards')
  t.after(() => {
    cleanup()
    window.close()
  })
  const members = Array.from({ length: 24 }, (_, n): Member => ({
    id: 'CH-' + String(n + 1).padStart(6, '0'),
    qrHash: 'a'.repeat(64),
    publicId: 'COC-4827-K' + 'ABCDEFGHJKLMNPQRSTUVWXYZ'[n],
    firstName: 'Member',
    middleName: ['Emmanuel', 'Daniel'][n],
    surname: 'Example',
    registrationType: n === 21 ? 'First-Time Visitor' : 'Existing Member',
    registrationDate: '2024-01-01',
    status: n === 21 ? 'Visitor' : n === 22 ? 'Exited' : n === 23 ? 'Transferred' : 'Active Member',
    department: 'Media',
    ...(n === 0 && {
      additionalDepartments: ['Choir'],
      committee: 'Planning',
      additionalCommittees: ['Welfare'],
    }),
  }))
  const data: Bootstrap = {
    members,
    memberAddedAt: {
      [members[0].id]: '2026-12-30T23:00:00.000Z',
      [members[1].id]: '2026-12-31T10:30:59.999Z',
      [members[2].id]: '2026-12-31T10:31:00.000Z',
    },
    user: { id: 'owner', role: 'system', name: 'Owner' },
    demo: false,
    expiresAt: Date.now() + 3600000,
    events: [],
    tasks: [],
    audit: [],
    officers: [],
    attendance: [],
    branding: { revision: 'one', cardPhoto: false, accent: '#116953', cardNote: 'Gather' },
  }
  const context: ContextValue = {
    data,
    stats: summarize(data),
    admin: true,
    manageCare: true,
    church: 'Community Church',
    station: { online: true, async reload() {} } as Station,
    go() {},
    open() {},
    close() {},
    notify() {},
    selectedEvent: '',
    setSelectedEvent() {},
  }
  const print = t.mock.method(window, 'print', () => {})
  type Entry = { id: string; qrHash: string; printedAt: string | null }
  const requests: Entry[][] = []
  const confirmations: {
    cards: Entry[]
    previous: boolean
  }[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/cards/confirm') {
      confirmations.push(JSON.parse(init.body as string))
      return Response.json({ printedAt: '2027-01-01T11:30:10.000Z' })
    }
    assert.equal(url, '/api/cards/batch')
    const { cards }: { cards: Entry[] } = JSON.parse(init.body as string)
    requests.push(cards)
    if (requests.length === 2) return Response.json({ error: 'Server offline' }, { status: 503 })
    return Response.json({
      cards: cards.map(({ id }) => ({
        id,
        publicId: members.find((m) => m.id === id)!.publicId,
        name: nameWithMiddle(members.find((m) => m.id === id)!),
        token: 'opaque-' + id,
      })),
      brandingRevision: 'one',
    })
  })
  const view = (value: ContextValue) =>
    h(
      WorkspaceContext.Provider,
      { value },
      h(BulkCards, { query: '', unit: 'Choir', filter: 'All people', onClose() {} }),
    )
  const { rerender } = render(view(context))
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
  assert.ok(screen.getByText('1 match'))
  assert.equal((screen.getByLabelText('Card department') as HTMLSelectElement).value, 'Choir')
  assert.ok(screen.getByText('COC-4827-KA'))
  fireEvent.change(screen.getByLabelText('Card committee'), { target: { value: 'Welfare' } })
  assert.ok(screen.getByText('1 match'))
  click('Select matches')
  click('Reset filters')
  assert.equal(screen.getByText('21 matches').textContent, '21 matches')
  const search = screen.getByPlaceholderText('Find members by name or ID')
  fireEvent.change(search, { target: { value: 'Member Example' } })
  assert.ok(screen.getByText('21 matches'))
  assert.ok(screen.getByRole('checkbox', { name: /Member Emmanuel Example COC-4827-KA/ }))
  assert.ok(screen.getByRole('checkbox', { name: /Member Daniel Example COC-4827-KB/ }))
  fireEvent.change(search, { target: { value: 'Emmanuel' } })
  assert.ok(screen.getByText('1 match'))
  click('Reset filters')
  click('Next page')
  click('Select matches')
  click('Prepare cards')
  await screen.findByText('Server offline')
  assert.equal(window.document.querySelectorAll('.bulk-card').length, 0)
  click('Prepare cards')
  await screen.findByRole('button', { name: 'Print A4 sheets' })
  assert.deepEqual(
    requests.map((items) => items.length),
    [20, 1, 20, 1],
  )
  const sheets = Array.from(window.document.querySelectorAll('.bulk-sheet'))
  assert.deepEqual(
    sheets.map((sheet) => sheet.querySelectorAll('.bulk-card').length),
    [10, 10, 1],
  )
  const card = sheets[0]!.querySelector('.bulk-card')!
  assert.deepEqual(requests[0][0], { id: members[0].id, qrHash: members[0].qrHash, printedAt: null })
  assert.equal(card.getAttribute('aria-label'), 'Membership card for COC-4827-KA')
  assert.match(card.textContent ?? '', /COC-4827-KA/)
  const printedName = (node: Element) =>
    Array.from(node.querySelectorAll('g[fill="#192b27"] text[data-field-width]'), (el) => el.textContent)
  assert.deepEqual(printedName(card), ['Member Emmanuel', 'Example'])
  assert.deepEqual(printedName(sheets[0]!.querySelectorAll('.bulk-card')[1]!), [
    'Member Daniel',
    'Example',
  ])
  assert.deepEqual(printedName(sheets[0]!.querySelectorAll('.bulk-card')[2]!), ['Member Example'])
  assert.doesNotMatch(card.textContent ?? '', /CH-/)
  const xml = new window.XMLSerializer().serializeToString(card)
  const image = new Resvg(xml).render()
  const decoded = jsQR(new Uint8ClampedArray(image.pixels), image.width, image.height)
  assert.equal(decoded?.data, 'opaque-CH-000001')
  click('Print A4 sheets')
  assert.equal(print.mock.callCount(), 1)
  click('Leave unconfirmed')
  assert.equal(confirmations.length, 0)
  click('Print A4 sheets')
  const changed = members.map((m, i) => (i === 0 ? { ...m, qrHash: 'new' } : m))
  rerender(view({ ...context, data: { ...data, members: changed } }))
  assert.equal(window.document.querySelectorAll('.bulk-card').length, 0)
  assert.equal(
    (screen.getByRole('button', { name: 'Print A4 sheets' }) as HTMLButtonElement).disabled,
    true,
  )
  click('Change selection')
  assert.ok((screen.getByRole('button', { name: 'Prepare cards' }) as HTMLButtonElement).disabled)
  click('Remove changed (1)')
  assert.ok(screen.getByText('20 selected'))
  click('Clear selection')
  assert.equal(
    (screen.getByRole('button', { name: 'Prepare cards' }) as HTMLButtonElement).disabled,
    true,
  )
  const change = (name: string, value: string) =>
    fireEvent.change(screen.getByLabelText(name), { target: { value } })
  change('From', '2026-12-31')
  change('Through', '2026-12-31')
  assert.ok(screen.getByText('3 matches'))
  change('End time', '11:30')
  assert.ok(screen.getByText('2 matches'))
  change('Start time', '11:31')
  assert.ok(screen.getByText(/end must be at or after/))
  change('Start time', '11:30')
  assert.ok(screen.getByText('1 match'))
  click('Select matches')
  click('Mark already printed')
  click('Cancel')
  assert.equal(confirmations.length, 0)
  click('Mark already printed')
  click('Confirm printed')
  await screen.findByText('0 selected')
  const entry = { id: members[1].id, qrHash: members[1].qrHash, printedAt: null }
  assert.deepEqual(confirmations, [{ cards: [entry], previous: true }])
  click('Select matches')
  click('Prepare cards')
  await screen.findByRole('button', { name: 'Print A4 sheets' })
  click('Print A4 sheets')
  click('Confirm printed')
  await screen.findByText('0 selected')
  assert.deepEqual(confirmations[1], { cards: [entry], previous: false })
  click('Select matches')
  change('Filter by', 'registered')
  assert.ok(screen.getByText('1 selected'))
  change('From', '2024-01-02')
  assert.ok(screen.getByText('1 selected · 1 outside filter'))
  change('From', '2024-01-01')
  change('Through', '2024-01-01')
  assert.ok(screen.getByText('21 matches'))
  assert.equal(screen.queryByLabelText('Start time'), null)
  const printedAt = '2026-12-31T23:30:10.000Z'
  rerender(view({ ...context, data: { ...data, cardPrints: { [entry.id]: printedAt } } }))
  assert.ok(screen.getByText('20 matches'))
  assert.ok((screen.getByRole('button', { name: 'Prepare cards' }) as HTMLButtonElement).disabled)
  click('Remove changed (1)')
  click('Printed 1')
  change('Through', '2026-12-31')
  assert.ok(screen.getByText('0 matches'))
  change('Through', '2027-01-01')
  assert.ok(screen.getByText('1 match'))
  assert.ok(screen.getByText('Printed · 1 Jan 2027, 00:30 WAT'))
  click('Select matches')
  assert.equal(screen.queryByRole('button', { name: 'Mark already printed' }), null)
  click('To print 20')
  assert.ok(screen.getByText('1 selected · 1 outside filter · 1 already printed'))
  const check = (name: RegExp) => screen.getByRole('checkbox', { name }) as HTMLInputElement
  fireEvent.click(check(/Emmanuel/))
  click('All cards 21')
  assert.ok(check(/Emmanuel/).checked)
  assert.ok(check(/Daniel/).checked)
  fireEvent.click(check(/COC-4827-KC/))
  assert.ok(screen.getByText('3 selected · 1 already printed'))
  fireEvent.change(screen.getByPlaceholderText('Find members by name or ID'), {
    target: { value: 'Daniel' },
  })
  assert.ok(screen.getByText('3 selected · 2 outside filter · 1 already printed'))
  click('Show selected')
  assert.equal(screen.getAllByRole('checkbox').length, 3)
  fireEvent.click(check(/COC-4827-KC/))
  click('Back to filters')
  assert.ok(screen.getByText('1 match'))
  click('Reset filters')
  assert.ok(screen.getByText('2 selected · 1 outside filter · 1 already printed'))
  fireEvent.click(check(/COC-4827-KC/))
  click('Printed 1')
  assert.equal(screen.queryByRole('button', { name: 'Mark already printed' }), null)
  click('Prepare cards')
  await screen.findByRole('button', { name: 'Print A4 sheets' })
  assert.ok(screen.getByText('Already printed · 1'))
  const mixed = [
    { ...entry, id: members[0].id },
    { ...entry, printedAt },
    { ...entry, id: members[2].id },
  ]
  assert.deepEqual(requests.at(-1), mixed)
  click('Change selection')
  assert.ok(screen.getByText('3 selected · 2 outside filter · 1 already printed'))
  click('To print 20')
  click('Prepare cards')
  await screen.findByRole('button', { name: 'Print A4 sheets' })
  assert.deepEqual(requests.at(-1), mixed)
  click('Print A4 sheets')
  assert.equal(
    (screen.getByRole('button', { name: 'Confirm printed' }) as HTMLButtonElement).disabled,
    true,
  )
  change('Reason for reprinting (1)', 'Damaged print')
  click('Confirm printed')
  await screen.findByText('0 selected')
  assert.deepEqual(confirmations.at(-1), { cards: mixed, previous: false, reason: 'Damaged print' })
})
