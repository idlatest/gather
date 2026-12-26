import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createApp } from '../server/app'
import type { Bootstrap, Member, Service } from '../shared/types'
import type { ContextValue, Panel } from '../src/components/common'
import type { Station } from '../src/lib/use-station'
import { dayOffset, summarize, today } from '../src/lib/analytics'
import { directory } from '../src/features/organization/directory'
import { api } from '../src/lib/api'

test('organization and household workflows use the same member and attendance records', async (t) => {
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

  let setupCode = ''
  const app = await createApp({
    sqlitePath: ':memory:',
    env: { NODE_ENV: 'test', GATHER_MODE: 'local' },
    onSetup: (code) => {
      setupCode = code
    },
  })
  t.after(() => app.close())
  const cookies: Record<string, string> = {}
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const result = await app.inject({
      method: init.method as 'POST' | 'GET' | 'PATCH',
      url,
      cookies,
      headers: init.headers as Record<string, string>,
      payload: init.body as string,
    })
    for (const cookie of result.cookies) cookies[cookie.name] = cookie.value
    return new Response(result.body, { status: result.statusCode })
  })
  await api('setup', {
    setupCode,
    name: 'Test Operator',
    id: 'admin',
    password: 'test operator passphrase',
    churchName: 'Test Assembly',
  })
  const profile = {
    registrationDate: '2024-01-01',
    registrationType: 'Existing Member',
    status: 'Active Member',
    consent: true,
    surname: 'Test',
    signedDate: '2024-01-01',
  }
  const member = await api<Member>('members', {
    ...profile,
    firstName: 'Ada',
    signature: 'Ada Test',
    branch: 'North',
    department: 'Welcome',
  })
  await api('members', { ...profile, firstName: 'Eli', signature: 'Eli Test', branch: 'South' })
  await api('members', {
    firstName: 'Jo',
    surname: 'Test',
    registrationDate: today(),
    registrationType: 'First-Time Visitor',
    status: 'Visitor',
    consent: true,
    branch: 'North',
  })
  let data = await api<Bootstrap>('bootstrap')
  const end = today()
  for (const [index, offset] of [-1, -1, -35].entries()) {
    const date = dayOffset(end, offset)
    const event = await api<Service>('events', {
      name: 'Service ' + index,
      date,
      type: 'Special',
      time: '09:00',
    })
    await api('sync', {
      userId: data.user.id,
      workspaceId: data.workspace?.workspaceId,
      records: [
        {
          id: crypto.randomUUID(),
          eventId: event.id,
          memberId: member.id,
          station: 'Test station',
          method: 'Manual',
          at: date + 'T09:00:00.000Z',
        },
      ],
    })
  }
  data = await api<Bootstrap>('bootstrap')
  assert.equal(data.attendance.length, 3)
  const stats = summarize(data, end)
  const north = (days: number) =>
    directory(data.units!, stats, end, days).groups.find((group) => group.unit.name === 'North')!
  assert.equal(north(30).total, 1)
  assert.equal(north(30).checkIns, 2)
  assert.equal(north(30).returning, 0)
  assert.equal(north(90).returning, 1)

  const { createElement: h } = await import('react')
  const { render, screen, cleanup, waitFor, within, configure, fireEvent } =
    await import('@testing-library/react')
  const { default: userEvent } = await import('@testing-library/user-event')
  const { WorkspaceContext } = await import('../src/components/common')
  const { Organization } = await import('../src/features/organization')
  configure({ asyncUtilTimeout: 5000 })
  const user = userEvent.setup({ document: window.document })
  const opened: Panel[] = []
  let families = false
  const station = {
    online: true,
    async reload() {
      data = await api<Bootstrap>('bootstrap')
      view.rerender(component())
    },
  } as Station
  function component(admin = true) {
    const value: ContextValue = {
      admin,
      data,
      church: 'Test Assembly',
      manageCare: true,
      stats: summarize(data),
      station,
      selectedEvent: '',
      setSelectedEvent: () => {},
      open: (panel) => opened.push(panel),
      close: () => {},
      go: () => {},
      notify: () => {},
    }
    return h(WorkspaceContext.Provider, { value }, h(Organization, { families }))
  }
  const view = render(component(false))
  t.after(() => {
    cleanup()
    window.close()
  })
  const dialog = () => within(screen.getByRole('dialog'))
  const click = (name: string | RegExp) => user.click(screen.getByRole('button', { name }))
  const field = (name: string, value: string) =>
    fireEvent.change(screen.getByLabelText(name), { target: { value } })
  async function submit(name: string) {
    await user.click(dialog().getByRole('button', { name }))
    await waitFor(() => assert.ok(!screen.queryByRole('dialog')))
  }
  assert.equal(screen.queryByRole('button', { name: 'Create unit' }), null)
  view.rerender(component())
  field('Search by unit or person…', 'Ada Test')
  assert.equal(screen.queryByRole('button', { name: 'Open branch South' }), null)
  await click('Clear search')
  await click('Create unit')
  field('Department name', 'Choir')
  await user.selectOptions(
    dialog().getByLabelText('Branch'),
    dialog().getByRole('option', { name: 'North' }),
  )
  await submit('Create unit')
  assert.ok(screen.getByText('No members yet'))
  await click('Add member')
  assert.equal(dialog().queryByText('Eli Test'), null)
  assert.equal(dialog().queryByText('Jo Test'), null)
  await click(/^Ada Test/)
  assert.ok(screen.getByText(/This moves/))
  field('Reason for change', 'Joining the choir')
  await submit('Move member')
  assert.ok(screen.getByText('100%'))
  assert.ok(screen.getByText('1 of 1 eligible member'))
  await click(/^Ada Test/)
  assert.equal(opened[0]?.type, 'member')
  await click('Assign leader')
  await click(/^Ada Test/)
  await submit('Assign leader')
  const choir = () => data.units?.find((row) => row.name === 'Choir')
  assert.equal(choir()?.leaderId, member.id)
  await click('Change leader')
  assert.ok((dialog().getByRole('button', { name: 'Change leader' }) as HTMLButtonElement).disabled)
  await user.click(dialog().getByLabelText('Leave this role vacant'))
  await submit('Remove assignment')
  assert.equal(choir()?.leaderId, undefined)
  // Another administrator renames the unit before this editor can save.
  await click('Edit unit')
  const original = choir()!
  await api('units/' + original.id, { version: original.version, name: 'Music' }, 'PATCH')
  field('Department name', 'Singers')
  await click('Save changes')
  await screen.findByText(/group changed/i)
  await submit('Close and refresh')
  assert.ok(screen.getByRole('heading', { name: 'Music' }))
  await click('Remove Ada Test')
  field('Reason for change', 'Membership review')
  await submit('Remove member')
  await click('Edit unit')
  await click('Archive')
  await submit('Archive unit')
  assert.ok(!data.units?.some((row) => row.id === original.id))
  assert.ok(data.members.some((m) => m.id === member.id))

  families = true
  view.rerender(component())
  assert.ok(screen.getByText('No households yet'))
  await click('Create household')
  field('Household name', 'Test family')
  await submit('Create household')
  await click('Add member')
  await click(/^Ada Test/)
  field('Relationship (optional)', 'Parent')
  field('Reason for change', 'Family registration')
  await submit('Add member')
  await click('Edit relationship for Ada Test')
  field('Relationship (optional)', 'Guardian')
  field('Reason for change', 'Confirmed by household')
  await submit('Save changes')
  assert.ok(screen.getByText('Guardian'))
  await click('Add member')
  await click(/Jo Test/)
  field('Reason for change', 'Joining an existing household')
  await submit('Add member')
  await click('Assign household head')
  assert.equal(dialog().queryByText('Jo Test'), null)
  await click(/^Ada Test/)
  await submit('Assign household head')
  assert.equal(data.units?.find((row) => row.kind === 'household')?.leaderId, member.id)
})
