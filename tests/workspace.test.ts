import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { Resvg } from '@resvg/resvg-js'
import jsQR from 'jsqr'
import { createHash } from 'node:crypto'
import { createApp } from '../server/app'
import type { Bootstrap } from '../shared/types'

test('admin workspace loads real reports, issues cards, assigns care and reconciles a manual check-in', async (t) => {
  const app = await createApp({ sqlitePath: ':memory:', env: { NODE_ENV: 'test', GATHER_MODE: 'demo' } })
  t.after(() => app.close())
  const { window } = new JSDOM('<html><body></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  })
  window.scrollTo = () => {}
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
  ] as const) {
    Object.defineProperty(globalThis, key, { value: window[key], configurable: true })
  }
  let connected = true
  Object.defineProperty(window.navigator, 'onLine', { get: () => connected })
  const cookies: Record<string, string> = {}
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (!connected) throw new TypeError('Offline')
    const reply = await app.inject({
      method: init.method as 'POST' | 'GET' | 'PATCH',
      url,
      cookies,
      headers: init.headers as Record<string, string>,
      payload: init.body as string,
    })
    for (const cookie of reply.cookies) cookies[cookie.name] = cookie.value
    return new Response(reply.body, { status: reply.statusCode })
  })

  const { createElement } = await import('react')
  const { render, screen, act, cleanup, waitFor, within, configure } =
    await import('@testing-library/react')
  const { default: userEvent } = await import('@testing-library/user-event')
  const { ChurchApp } = await import('../src/ChurchApp')
  configure({ asyncUtilTimeout: 4000 })
  const user = userEvent.setup({ document: window.document })
  const button = (name: string) => screen.getByRole('button', { name })
  const network = (online: boolean) =>
    act(() => {
      connected = online
      window.dispatchEvent(new window.Event(online ? 'online' : 'offline'))
    })
  t.after(() => {
    cleanup()
    window.close()
  })

  render(createElement(ChurchApp))
  await screen.findByText('Attendance trends')
  assert.ok(screen.getByRole('button', { name: /Total members 260/ }))
  assert.ok(screen.getByText('Member engagement'))
  await user.click(button('Reports'))
  const checkIns = await screen.findByRole('button', { name: /^Check-ins \d+ .*View people/ })
  await user.click(checkIns)
  const people = await screen.findByRole('dialog', { name: 'Check-ins' })
  const list = within(people)
  const first = list.getAllByRole('listitem')[0]
  const code = first.textContent!.match(/COC-[2-9]{4}-[A-HJ-NP-Z]{2}/)![0]
  assert.match(first.textContent!, /\d+ check-in/)
  assert.doesNotMatch(people.textContent!, /CH-\d{6}/)
  await user.type(list.getByRole('textbox'), code.replaceAll('-', ''))
  assert.equal(list.getAllByRole('listitem').length, 1)
  await user.click(list.getByRole('checkbox'))
  await user.clear(list.getByRole('textbox'))
  await user.click(list.getByRole('button', { name: 'Show selected (1)' }))
  assert.equal(list.getAllByRole('listitem').length, 1)
  assert.ok(list.getByRole('button', { name: 'Prepare message' }))
  assert.ok(list.getByRole('button', { name: 'Print cards (1)' }))
  await user.click(list.getByRole('button', { name: new RegExp(code) }))
  const detail = await screen.findByRole('dialog', { name: 'Member profile' })
  assert.ok(detail.textContent?.includes(code))
  await user.click(within(detail).getByRole('button', { name: 'Close' }))
  await screen.findByRole('dialog', { name: 'Check-ins' })
  assert.equal(list.getAllByRole('listitem').length, 1)
  await user.click(list.getByRole('button', { name: 'Close' }))
  await waitFor(() => assert.ok(window.document.activeElement === checkIns))
  await user.click(screen.getByRole('button', { name: /^Participation .*eligible members/ }))
  const participation = within(await screen.findByRole('dialog', { name: 'Participation' }))
  const filter = participation.getByLabelText('Filter people') as HTMLSelectElement
  assert.equal(filter.value, 'Attended')
  await user.selectOptions(filter, 'No recorded check-in')
  assert.ok(
    participation
      .getAllByRole('listitem')
      .every((li) => li.textContent?.includes('No recorded check-in')),
  )
  await user.click(button('Close'))
  const group = screen.getAllByRole('button', { name: / Attended \d+ · View people$/ })[0]
  await user.click(group)
  const membersInGroup = (group.getAttribute('aria-label') ?? '').match(/Attended (\d+)/)![1]
  const groupDialog = within(await screen.findByRole('dialog'))
  assert.equal(groupDialog.getByRole('status').textContent?.split(' ')[0], membersInGroup)
  await user.click(button('Close'))
  await user.click(button('Service attendance'))
  const metric = await screen.findByRole('button', { name: /^Members present · / })
  const search = screen.getByLabelText('Search register') as HTMLInputElement
  await user.type(search, 'no such person')
  await user.click(metric)
  assert.equal(search.value, '')
  const status = screen.getByLabelText('Register status') as HTMLSelectElement
  assert.equal(status.value, 'present')
  assert.equal(window.document.activeElement?.textContent, 'Attendance register')
  await user.click(screen.getAllByRole('button', { name: /^View profile for / })[0])
  await screen.findByRole('dialog', { name: 'Member profile' })
  await user.click(button('Close'))
  await user.selectOptions(status, 'summary')
  assert.equal(screen.queryByRole('button', { name: /View in attendance register/ }), null)
  assert.equal(screen.queryByRole('table', { name: 'Attendance register' }), null)
  await user.click(button('Retention'))
  await user.click(await screen.findByRole('button', { name: /^New members .*returned .*View people/ }))
  const returns = within(await screen.findByRole('dialog', { name: 'New members' }))
  assert.match(returns.getByRole('status').textContent!, /\d+ people/)
  await user.click(button('Close'))
  await user.click(button('Leadership'))
  await user.click(await screen.findByRole('button', { name: 'Date range' }))
  await user.click(button('Apply dates'))
  await user.click(await screen.findByRole('button', { name: /^Distinct people .*View people/ }))
  const distinct = within(await screen.findByRole('dialog', { name: 'Distinct people' }))
  assert.match(distinct.getByRole('status').textContent!, /\d+ people/)
  await user.click(button('Close'))
  await user.click(button('Saved reports'))
  assert.equal(screen.queryByRole('button', { name: /· View people$/ }), null)
  const savedPeriod = (screen.getByLabelText('Saved leadership report') as HTMLSelectElement).value
  await user.click(button('View people for these dates'))
  await screen.findByRole('heading', { name: 'Custom leadership report' })
  assert.equal((screen.getByLabelText('End date') as HTMLInputElement).value, savedPeriod.slice(-10))
  await user.click(button('Saved reports'))
  assert.equal(
    (screen.getByLabelText('Saved leadership report') as HTMLSelectElement).value,
    savedPeriod,
  )
  await user.click(button('Members'))
  await user.type(screen.getByPlaceholderText(/Search by name, ID/), 'CH-000001')
  await user.click(button('View profile'))
  const profile = await screen.findByRole('dialog', { name: 'Member profile' })
  assert.ok(within(profile).getByText('Emmanuel Sunday'))
  const roster = (await app.inject({ url: '/api/bootstrap', cookies })).json<Bootstrap>()
  const person = roster.members.find((m) => m.id === 'CH-000001')
  assert.ok(person?.publicId)
  assert.match(person.publicId, /^COC-[2-9]{4}-[A-HJ-NP-Z]{2}$/)
  assert.ok(profile.textContent?.includes(person.publicId))
  assert.ok(!profile.textContent?.includes(person.id))
  await user.click(button('Membership card'))
  const card = await screen.findByRole('dialog', { name: 'Membership card' })
  await waitFor(() => assert.ok(card.querySelector('.membership-card svg path')))
  // Decode the exact rendered card with the same decoder as the camera. Its only
  // payload must match the credential hash on the issuing station's roster.
  const vector = card.querySelector('.membership-card svg')!
  const graphic = new Resvg(new window.XMLSerializer().serializeToString(vector)).render()
  const decoded = jsQR(new Uint8ClampedArray(graphic.pixels), graphic.width, graphic.height)
  assert.ok(decoded)
  assert.match(decoded.data, /^[\w-]{43}$/)
  assert.equal(card.querySelector('.card-owner h2')?.textContent, 'Emmanuel Sunday')
  assert.equal(card.querySelector('.card-owner p')?.textContent, person.publicId)
  assert.ok(!card.textContent?.includes(person.id))
  assert.equal(createHash('sha256').update(decoded.data).digest('hex'), person.qrHash)
  assert.equal((button('Print card') as HTMLButtonElement).disabled, false)
  const print = t.mock.method(window, 'print', () => {})
  await user.click(button('Print card'))
  await user.click(button('Leave unconfirmed'))
  const refreshed = async () => (await app.inject({ url: '/api/bootstrap', cookies })).json<Bootstrap>()
  assert.deepEqual((await refreshed()).cardPrints, {})
  await user.click(button('Print card'))
  await user.click(button('Confirm printed'))
  await screen.findByText(/Last print confirmed/)
  assert.equal(print.mock.callCount(), 2)
  assert.ok((await refreshed()).cardPrints?.[person.id])
  await user.click(button('Close'))
  await user.click(button('Print cards'))
  await screen.findByText('0 matches')
  await user.click(button('Printed 1'))
  assert.ok(screen.getByText('1 match'))
  assert.ok(screen.getByText(/Printed · .*WAT/))
  await user.click(button('Close'))

  await user.click(button('View profile'))
  await user.click(button('Assign follow-up'))
  const task = await screen.findByRole('dialog', { name: 'Assign follow-up' })
  await user.type(within(task).getByLabelText('Reason'), 'Welcome call')
  await user.selectOptions(within(task).getByLabelText(/Follow-up officer/), 'care')
  await user.click(within(task).getByRole('button', { name: 'Assign follow-up' }))
  await screen.findByText('Follow-up assigned.')

  await user.click(button('Attendance'))
  network(false)
  await screen.findByText('Attendance officer')
  await user.click(button('Manual check-in'))
  await user.type(
    screen.getByPlaceholderText(/Enter a name or member ID/),
    person.publicId.toLowerCase().replaceAll('-', ''),
  )
  assert.ok(window.document.querySelector('.match-list')?.textContent?.includes(person.publicId))
  await user.click(button('Check in'))
  await screen.findByText(/Saved on this device/)
  assert.ok(screen.getByText('Pending'))
  cleanup()
  render(createElement(ChurchApp))
  await screen.findByText('Pending')
  assert.ok(screen.getByText(person.publicId))
  network(true)
  await screen.findByText('Church administrator')
  await screen.findByText('All synced')
  await user.click(button('Manual check-in'))
  await user.type(screen.getByPlaceholderText(/Enter a name or member ID/), 'CH-000001')
  assert.equal((button('Present') as HTMLButtonElement).disabled, true)
  const source = (await app.inject({ url: '/api/bootstrap', cookies })).json<Bootstrap>()
  const service = (screen.getByLabelText('Service') as HTMLSelectElement).value
  assert.equal(
    source.attendance.filter((r) => r.eventId === service && r.memberId === 'CH-000001').length,
    1,
  )
  assert.ok(
    source.tasks.some(
      (task) =>
        task.memberId === 'CH-000001' && task.reason === 'Welcome call' && task.officer === 'care',
    ),
  )
})
