import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import type { Bootstrap } from '../shared/types'
import type { ContextValue } from '../src/components/common'
import type { Station } from '../src/lib/use-station'
import { summarize } from '../shared/analytics'

test('workspace tools respect role boundaries and publish only after confirmation', async (t) => {
  const { window } = new JSDOM('<body/>', { url: 'https://demo.local/', pretendToBeVisual: true })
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
  const { render, screen, cleanup, fireEvent, within, waitFor } = await import('@testing-library/react')

  const { WorkspaceContext } = await import('../src/components/common')
  const { WorkspaceSearch } = await import('../src/features/workspace/Search')
  const { WorkspacePreferences, PreferencesForm } = await import('../src/features/workspace/preferences')
  const { NoticeBoard } = await import('../src/features/workspace/NoticeBoard')
  t.after(() => {
    cleanup()
    window.close()
  })
  const data: Bootstrap = {
    user: { id: 'admin', name: 'Admin', role: 'admin' },
    members: [],
    tasks: [],
    officers: [],
    audit: [],
    attendance: [],
    demo: false,
    expiresAt: Date.now() + 60000,
    events: [
      { id: 'first', name: 'Sunday Assembly', date: '2026-12-13', time: '08:00', type: 'Sunday' },
    ],
    units: [{ id: 'u123', kind: 'committee', name: 'Music', version: 1 }],
    notices: [],
  }
  const destinations: unknown[] = []
  const context: ContextValue = {
    admin: true,
    manageCare: true,
    data,
    stats: summarize(data),
    station: { online: true, async reload() {} } as Station,
    church: 'Church',
    open() {},
    close() {},
    notify() {},
    selectedEvent: '',
    setSelectedEvent() {},
    go(...args) {
      destinations.push(args)
    },
  }
  const button = (name: string | RegExp) => screen.getByRole('button', { name })
  const preferences = (owner: string) =>
    h(WorkspacePreferences, { key: owner, owner, children: h(PreferencesForm, {}) })
  const settings = render(preferences('one'))
  fireEvent.click(screen.getByLabelText('Dark mode'))
  fireEvent.click(screen.getByLabelText('Reduce motion'))
  assert.ok(document.documentElement.classList.contains('gather-dark'))
  settings.rerender(preferences('two'))
  assert.ok(!document.documentElement.classList.contains('gather-dark'))
  settings.rerender(preferences('one'))
  assert.ok(document.documentElement.classList.contains('gather-reduce-motion'))
  settings.unmount()
  assert.ok(!document.documentElement.classList.contains('gather-dark'))
  const search = () => h(WorkspaceContext.Provider, { value: { ...context } }, h(WorkspaceSearch))
  const dialog = render(search())
  fireEvent.click(button(/Sunday Assembly/))
  fireEvent.click(button('Groups'))
  fireEvent.click(button(/Music/))
  assert.deepEqual(destinations, [
    ['Attendance', 'first'],
    ['Organization', 'u123'],
  ])
  context.admin = false
  data.user.role = 'leader'
  dialog.rerender(search())
  assert.ok(!screen.queryByRole('button', { name: /Music|Groups/ }))
  dialog.unmount()
  data.user.role = 'admin'
  context.admin = true
  const requests: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, request: RequestInit) => {
    requests.push(url)
    const posted = JSON.parse(String(request.body))
    assert.equal(posted.confirmed, true)
    data.notices = [{ id: 'n1', ...posted, published: '2026-12-14' }]
    return Response.json({ id: 'n1' })
  })
  const board = () => h(WorkspaceContext.Provider, { value: { ...context } }, h(NoticeBoard))
  const page = render(board())
  fireEvent.click(button('Create notice'))
  fireEvent.change(screen.getByLabelText('Notice title'), { target: { value: 'Welcome everyone' } })
  fireEvent.change(screen.getByLabelText('Notice content'), { target: { value: '<b>Use gate B</b>' } })
  fireEvent.click(button('Review notice'))
  assert.equal(requests.length, 0)
  assert.ok(within(screen.getByRole('dialog')).getByText('<b>Use gate B</b>'))
  fireEvent.click(button('Publish notice'))
  await waitFor(() => assert.ok(!screen.queryByRole('dialog')))
  assert.deepEqual(requests, ['/api/notices'])
  data.user.role = 'member'
  context.admin = false
  page.rerender(board())
  assert.ok(screen.getByText('<b>Use gate B</b>'))
  assert.ok(!screen.queryByRole('button', { name: /Withdraw notice|Create notice/ }))
})
