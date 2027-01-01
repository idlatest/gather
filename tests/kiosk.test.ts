import 'fake-indexeddb/auto'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { Resvg } from '@resvg/resvg-js'
import { JSDOM } from 'jsdom'
import type { Bootstrap, CheckIn, Service } from '../shared/types'
import type { ContextValue } from '../src/components/common'
import { summarize, today } from '../src/lib/analytics'
import { useStation } from '../src/lib/use-station'

test('a supervised kiosk scans one service privately, retains offline arrivals and stops on pause', async (t) => {
  const { window } = new JSDOM('<html><body></body></html>', {
    url: 'https://church.example/',
    pretendToBeVisual: true,
  })
  Object.assign(globalThis, {
    window,
    document: window.document,
    HTMLElement: window.HTMLElement,
    HTMLInputElement: window.HTMLInputElement,
  })
  Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true })
  let connected = true
  Object.defineProperty(window.navigator, 'onLine', { get: () => connected })
  const vibrate = t.mock.fn(() => true)
  Object.defineProperty(window.navigator, 'vibrate', { value: vibrate })
  const { createElement: h } = await import('react')
  const { act, cleanup, render, screen, waitFor, fireEvent, configure } =
    await import('@testing-library/react')
  const { default: userEvent } = await import('@testing-library/user-event')
  const { WorkspaceContext } = await import('../src/components/common')
  const { Kiosk } = await import('../src/features/kiosk')
  const { QRCodeSVG } = await import('qrcode.react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  configure({ asyncUtilTimeout: 5000 })
  const user = userEvent.setup({ document: window.document })
  t.after(() => {
    cleanup()
    window.close()
  })

  const date = today()
  const service: Service = {
    id: 'service-one',
    name: 'Early Worship',
    type: 'Sunday',
    time: '09:00',
    date,
  }
  const tokens = ['camera-code', 'scanner-code', 'expired-code']
  const source: Bootstrap = {
    user: { id: 'staff', role: 'attendance', name: 'Private operator' },
    desk: { id: crypto.randomUUID(), name: 'East entrance', version: 1, paused: false },
    demo: false,
    expiresAt: Date.now() + 3600000,
    events: [service, { ...service, id: 'two', name: 'Late Worship', time: '11:00' }],
    members: ['Ada', 'Lara', 'Jo'].map((firstName, i) => ({
      id: 'CH-100' + i,
      firstName,
      surname: 'Private surname',
      phone: 'Private number',
      registrationDate: date,
      registrationType: 'Existing Member',
      status: 'Active Member',
      qrHash: createHash('sha256').update(tokens[i]).digest('hex'),
    })),
    attendance: [],
    audit: [],
    officers: [],
    tasks: [],
  }
  let syncCount = 0
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (!connected) throw new TypeError('Disconnected')
    if (url === '/api/bootstrap') return Response.json(source)
    assert.equal(url, '/api/sync')
    syncCount++
    const { records }: { records: CheckIn[] } = JSON.parse(init.body as string)
    return Response.json({
      results: records.map(({ token, ...record }) => {
        if (token === tokens[2])
          return { id: record.id, status: 'rejected', reason: 'Private sync reason', record }
        source.attendance.push(record)
        return { id: record.id, status: 'accepted', record }
      }),
    })
  })

  // A synthetic camera feeds an actual QR image to the same decoder used on devices.
  const frame = new Resvg(
    renderToStaticMarkup(
      h(QRCodeSVG, { xmlns: 'http://www.w3.org/2000/svg', value: tokens[0], size: 180, marginSize: 4 }),
    ),
  ).render()
  let stopped = false
  let frames = 0
  Object.defineProperty(window.navigator, 'mediaDevices', {
    value: {
      getUserMedia: async () => ({
        getTracks: () => [
          {
            stop: () => {
              stopped = true
            },
          },
        ],
      }),
    },
  })
  Object.defineProperties(window.HTMLVideoElement.prototype, {
    play: { value: async () => {} },
    readyState: { value: 4 },
    videoWidth: { value: frame.width },
    videoHeight: { value: frame.height },
  })
  Object.defineProperty(window.HTMLCanvasElement.prototype, 'getContext', {
    value: () => ({
      drawImage: () => {},
      getImageData: () => {
        frames++
        return { data: new Uint8ClampedArray(frame.pixels) }
      },
    }),
  })

  let exited = false
  let attempts = 0
  function Desk() {
    const station = useStation()
    const data = station.data
    if (!data) return null
    const value: ContextValue = {
      admin: false,
      data,
      station: {
        ...station,
        checkIn(...args) {
          attempts++
          return station.checkIn(...args)
        },
      },
      stats: summarize(data),
      church: 'Test Assembly',
      manageCare: false,
      selectedEvent: service.id,
      setSelectedEvent: () => {},
      notify: () => {},
      go: () => {},
      open: () => {},
      close: () => {},
    }
    return h(
      WorkspaceContext.Provider,
      { value },
      h(Kiosk, {
        event: service,
        onExit: () => {
          exited = true
        },
      }),
    )
  }
  const click = (name: string) => user.click(screen.getByRole('button', { name }))
  const scanner = () => screen.getByLabelText('QR scanner input') as HTMLInputElement
  const network = (online: boolean) =>
    act(() => {
      connected = online
      window.dispatchEvent(new window.Event(online ? 'online' : 'offline'))
    })
  const view = render(h(Desk))
  await screen.findByText('All synced')
  assert.ok(screen.getByText('East entrance'))
  assert.ok(screen.getByText('Early Worship'))
  assert.ok(!screen.queryByText('Late Worship'))
  assert.equal(scanner().type, 'password')
  assert.equal(fireEvent.keyDown(scanner(), { key: 'k', ctrlKey: true, cancelable: true }), false)
  assert.equal(fireEvent.keyDown(scanner(), { key: 'K', metaKey: true, cancelable: true }), false)
  network(false)
  await screen.findByText('Offline · 0 pending')
  await click('Start camera')
  await screen.findByText('Welcome, Ada')
  // Simulate a frame beyond the old 3.5-second repeat interval with the same card still in view.
  const previousFrames = frames
  const later = Date.now() + 4000
  const clock = t.mock.method(Date, 'now', () => later)
  await waitFor(() => assert.ok(frames > previousFrames))
  await click('Stop camera')
  clock.mock.restore()
  assert.ok(stopped)
  assert.equal(attempts, 1, 'A held QR must not turn a success into a duplicate')
  assert.equal(vibrate.mock.callCount(), 1)
  await screen.findByText('Offline · 1 pending')
  assert.doesNotMatch(window.document.body.textContent!, /Private|CH-100|camera-code/)
  await waitFor(() => assert.ok(!screen.queryByText('Welcome, Ada')))
  assert.ok(screen.getByText('Scan a membership card'))

  // A reload reopens the same service with only the active station's encrypted queue.
  view.unmount()
  render(h(Desk))
  await screen.findByText('Offline · 1 pending')
  assert.ok(screen.getByText('East entrance'))
  await user.keyboard(tokens[0] + '{Enter}')
  await screen.findByText('Already checked in')
  assert.equal(vibrate.mock.callCount(), 1)
  await user.keyboard('invalid-code{Enter}')
  await screen.findByText('Card not recognized')
  assert.equal(vibrate.mock.callCount(), 1)
  assert.equal(scanner().value, '')
  await user.click(screen.getByText('Early Worship'))
  await user.keyboard(tokens[1] + '{Enter}')
  await screen.findByText('Welcome, Lara')
  await screen.findByText('Offline · 2 pending')
  assert.equal(vibrate.mock.callCount(), 2)
  assert.equal(syncCount, 0)
  network(true)
  await screen.findByText('All synced')
  assert.equal(syncCount, 1)
  assert.equal(vibrate.mock.callCount(), 2, 'Sync must not repeat the local confirmation')
  assert.equal(source.attendance.length, 2)
  assert.ok(source.attendance.every((r) => r.eventId === service.id && r.station === source.desk?.name))
  await user.keyboard(tokens[2] + '{Enter}')
  await screen.findByText('Check-in needs review')
  await screen.findByText('Review needed')
  assert.equal(vibrate.mock.callCount(), 3, 'A later rejection does not replay local feedback')
  assert.doesNotMatch(window.document.body.textContent!, /Private|CH-100|expired-code|Welcome, Jo/)
  source.desk!.paused = true
  network(true)
  await screen.findByText('Station paused')
  assert.ok(!screen.queryByLabelText('QR scanner input'))
  assert.ok(!screen.queryByRole('button', { name: 'Start camera' }))
  await click('Exit kiosk')
  assert.ok(exited)
})
