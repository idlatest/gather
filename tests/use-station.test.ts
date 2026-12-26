import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import type { Bootstrap, CheckIn } from '../shared/types'
import { restoreStation } from '../src/lib/offline'
import { useStation } from '../src/lib/use-station'

test('station recovers from a cold offline start, syncs on reconnect and stays signed out', async (t) => {
  const { window } = new JSDOM('<html><body></body></html>', {
    url: 'https://members.example.org/',
    pretendToBeVisual: true,
  })
  Object.assign(globalThis, { window, document: window.document, HTMLElement: window.HTMLElement })
  Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true })
  let connected = false
  Object.defineProperty(window.navigator, 'onLine', { get: () => connected })
  const { act, renderHook, waitFor } = await import('@testing-library/react')
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Lagos' }).format()
  const source: Bootstrap = {
    user: { id: 'staff', role: 'admin', name: 'Operator' },
    demo: false,
    expiresAt: Date.now() + 3600000,
    members: [
      {
        id: 'CH-100101',
        firstName: 'Test',
        surname: 'Member',
        registrationDate: date,
        registrationType: 'Existing Member',
        status: 'Active Member',
        phone: 'Test phone',
      },
    ],
    events: [{ id: 'today', date, time: '10:00', type: 'Special', name: 'Test' }],
    attendance: [],
    audit: [],
    officers: [],
    tasks: [],
  }
  const requests: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    requests.push(url)
    if (!connected) throw new TypeError('No network')
    if (url === '/api/bootstrap') return Response.json(source)
    if (url === '/api/logout') return Response.json({})
    assert.equal(url, '/api/sync')
    const { records }: { records: CheckIn[] } = JSON.parse(options.body as string)
    source.attendance.push(...records)
    return Response.json({
      results: records.map((record) => ({ id: record.id, status: 'accepted', record })),
    })
  })
  let { result, unmount } = renderHook(useStation)
  t.after(() => {
    unmount()
    window.close()
  })
  await waitFor(() => assert.equal(result.current.ready, true))
  assert.equal(Boolean(result.current.data), false)
  assert.match(result.current.error, /Unable to connect/)

  connected = true
  await act(() => result.current.reload())
  assert.equal(result.current.data?.user.role, 'admin')
  assert.equal(result.current.canScan, true)
  assert.equal(result.current.error, '')
  assert.deepEqual(requests, ['/api/bootstrap'])

  connected = false
  act(() => {
    window.dispatchEvent(new window.Event('offline'))
  })
  await waitFor(() => assert.equal(result.current.data?.user.role, 'attendance'))
  assert.equal(result.current.data?.members[0]?.phone, undefined)
  await act(async () => {
    await result.current.checkIn('today', { memberId: 'CH-100101' })
  })
  assert.equal(result.current.pending.length, 1)
  assert.deepEqual(requests, ['/api/bootstrap'])

  unmount()
  ;({ result, unmount } = renderHook(useStation))
  await waitFor(() => assert.equal(result.current.ready, true))
  assert.equal(result.current.pending.length, 1)
  assert.equal(result.current.canScan, true)
  assert.equal(result.current.data?.user.role, 'attendance')
  assert.deepEqual(requests, ['/api/bootstrap'])

  connected = true
  act(() => {
    window.dispatchEvent(new window.Event('online'))
  })
  await waitFor(() => assert.equal(result.current.data?.attendance.length, 1))
  assert.equal(result.current.pending.length, 0)
  assert.equal(result.current.conflicts.length, 0)
  assert.equal(result.current.error, '')
  assert.deepEqual(requests, ['/api/bootstrap', '/api/sync', '/api/bootstrap'])

  await act(() => result.current.logout())
  assert.equal(Boolean(result.current.data), false)
  assert.equal(await restoreStation(), null)
  const lastRequest = requests.length
  act(() => {
    window.dispatchEvent(new window.Event('online'))
    window.document.dispatchEvent(new window.Event('visibilitychange'))
  })
  await act(() => result.current.sync())
  assert.equal(requests.length, lastRequest)
  assert.equal(Boolean(result.current.data), false)
})
