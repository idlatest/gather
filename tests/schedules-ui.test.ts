import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { createApp } from '../server/app'
import type { Bootstrap, Service } from '../shared/types'
import type { ContextValue } from '../src/components/common'

test('service dialog preserves single check-in, previews month ends, blocks conflicts and confirms cancellation scope', async (t) => {
  const { window } = new JSDOM('<body></body>', { url: 'http://localhost/', pretendToBeVisual: true })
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
  const { render, screen, cleanup, fireEvent, waitFor, configure } =
    await import('@testing-library/react')
  const { api } = await import('../src/lib/api')
  const { WorkspaceContext } = await import('../src/components/common')
  const { ServiceDialog } = await import('../src/features/schedules')
  configure({ asyncUtilTimeout: 5000 })
  let setupCode = ''
  const app = await createApp({
    env: { NODE_ENV: 'test', GATHER_MODE: 'local' },
    sqlitePath: ':memory:',
    onSetup: (code) => {
      setupCode = code
    },
  })
  t.after(async () => {
    cleanup()
    window.close()
    await app.close()
  })
  const cookies: Record<string, string> = {}
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const reply = await app.inject({
      method: init.method as 'GET' | 'POST',
      url,
      cookies,
      payload: init.body as string,
      headers: init.headers as Record<string, string>,
    })
    for (const item of reply.cookies) cookies[item.name] = item.value
    return new Response(reply.body, { status: reply.statusCode })
  })
  await api('setup', {
    setupCode,
    id: 'owner',
    name: 'Test Owner',
    churchName: 'Example Church',
    password: 'sample owner password',
  })
  let data = await api<Bootstrap>('bootstrap')
  let attendance = ''
  const notices: string[] = []
  const station = {
    online: true,
    pending: [],
    reload: async () => {
      data = await api<Bootstrap>('bootstrap')
    },
  }
  function show(service?: Service) {
    cleanup()
    const value = {
      station,
      data,
      close: () => {},
      notify: (text: string) => notices.push(text),
      go: (page: string, id: string) => {
        if (page === 'Attendance') attendance = id
      },
    } as unknown as ContextValue
    render(h(WorkspaceContext.Provider, { value }, h(ServiceDialog, { service })))
  }
  const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
  const edit = (name: string, value: string) =>
    fireEvent.change(window.document.querySelector('[name="' + name + '"]')!, { target: { value } })
  show()
  edit('name', 'Single service')
  edit('type', 'Special')
  edit('attendanceTarget', '0')
  assert(button('Create service').disabled)
  edit('attendanceTarget', '275')
  fireEvent.click(button('Create service'))
  await waitFor(() => assert(attendance))
  assert.equal(data.events[0].id, attendance)
  assert.equal(data.events[0].type, 'Special')
  assert.equal(data.events[0].attendanceTarget, 275)
  await api('events', {
    name: 'Choir rehearsal',
    date: '2096-02-29',
    time: '09:00',
    type: 'Unit',
    unit: 'Choir',
  })
  await station.reload()
  show()
  edit('name', 'Choir rehearsal')
  edit('type', 'Unit')
  edit('unit', 'Choir')
  edit('frequency', 'monthly')
  edit('date', '2096-01-31')
  edit('count', '3')
  edit('attendanceTarget', '80')
  assert.deepEqual(
    [...window.document.querySelectorAll('time')].map((item) => item.dateTime),
    ['2096-01-31', '2096-02-29', '2096-03-31'],
  )
  assert.match(screen.getByRole('alert').textContent!, /already exists/)
  assert(button('Schedule 3 services').disabled)
  edit('time', '10:00')
  fireEvent.click(button('Schedule 3 services'))
  await waitFor(() => assert(notices.includes('3 services scheduled.')))
  const series = () =>
    data.events.filter((item) => item.seriesId).sort((a, b) => a.date.localeCompare(b.date))
  assert.equal(series().length, 3)
  assert(series().every((s) => s.attendanceTarget === 80))
  const second = series()[1]
  show(second)
  edit('date', '2096-03-31')
  assert(button('Save changes').disabled)
  edit('date', '2096-02-27')
  edit('reason', 'Room change')
  fireEvent.click(button('Save changes'))
  await waitFor(() => assert(notices.includes('Service rescheduled.')))
  assert.equal(series()[1].id, second.id)
  assert.equal(series()[1].date, '2096-02-27')
  assert.equal(series()[1].attendanceTarget, 80)
  show(series()[1])
  fireEvent.click(button('Cancel service'))
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'following' } })
  const confirmation = screen.getByRole('checkbox') as HTMLInputElement
  assert(!confirmation.checked)
  assert.equal(screen.getAllByRole('listitem').length, 2)
  edit('reason', 'Venue closed')
  fireEvent.click(confirmation)
  fireEvent.click(button('Cancel 2 services'))
  await waitFor(() => assert(notices.includes('2 services cancelled.')))
  assert.equal(series().length, 1)
  assert.equal(data.events.length, 3)
})
