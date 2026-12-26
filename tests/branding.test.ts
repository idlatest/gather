import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import type { ContextValue } from '../src/components/common'
import type { Station } from '../src/lib/use-station'
import type { Bootstrap } from '../shared/types'
import { summarize } from '../src/lib/analytics'

test('branding and photo previews require explicit confirmation and only submit the square pixels', async (t) => {
  const { window } = new JSDOM('<html><body></body></html>', { url: 'http://localhost/' })
  Object.assign(globalThis, { window, document: window.document, HTMLElement: window.HTMLElement })
  t.after(() => window.close())
  const { createElement: h } = await import('react')
  const { render, screen, cleanup, fireEvent, waitFor } = await import('@testing-library/react')
  const { WorkspaceContext } = await import('../src/components/common')
  const { BrandingEditor } = await import('../src/features/branding/BrandingEditor')
  const { PhotoEditor } = await import('../src/features/branding/PhotoEditor')
  const { prepareImage } = await import('../src/features/branding/artwork')
  t.after(cleanup)
  const moves: number[][] = []
  const bitmap = { width: 400, height: 200, close: () => {} }
  const file = new window.File(['original photo metadata'], 'file.jpeg', { type: 'image/jpeg' })
  await assert.rejects(
    prepareImage(new window.File(['svg'], 'image.svg', { type: 'image/svg+xml' }), 'logo'),
    /JPEG/,
  )
  Object.defineProperty(globalThis, 'createImageBitmap', {
    value: async () => bitmap,
    configurable: true,
  })
  t.mock.method(window.HTMLCanvasElement.prototype, 'getContext', () => ({
    drawImage(_image: unknown, ...coords: number[]) {
      moves.push(coords)
    },
    getImageData() {
      return { data: new Uint8ClampedArray(192 * 192 * 4) }
    },
  }))
  t.mock.method(window.HTMLCanvasElement.prototype, 'toDataURL', () => 'data:image/png;base64,preview')
  const requests: { url: string; method: string; body: Record<string, unknown> }[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    requests.push({ url, method: options.method!, body: JSON.parse(options.body as string) })
    return Response.json({ revision: 'updated' })
  })
  let refreshed = 0
  const data: Bootstrap = {
    user: { role: 'system', id: 'owner', name: 'Owner' },
    members: [],
    events: [],
    tasks: [],
    officers: [],
    audit: [],
    attendance: [],
    demo: false,
    expiresAt: Date.now() + 3600000,
    photoVersions: { 'CH-000001': 'prior' },
  }
  const value: ContextValue = {
    church: 'Example Church',
    data,
    stats: summarize(data),
    admin: true,
    manageCare: true,
    go: () => {},
    open: () => {},
    close: () => {},
    selectedEvent: '',
    setSelectedEvent: () => {},
    station: {
      online: true,
      reload: async () => {
        refreshed++
      },
    } as Station,
    notify: () => {},
  }
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
  const select = (label: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { files: [file] } })
  render(h(WorkspaceContext.Provider, { value }, h(BrandingEditor)))
  fireEvent.click(screen.getByText('Church branding & membership cards'))
  select('Choose logo')
  await screen.findByAltText('Church logo preview')
  assert.deepEqual(moves[0], [0, 48, 192, 96])
  click('Indigo')
  fireEvent.change(screen.getByLabelText('Card message'), { target: { value: 'Welcome' } })
  fireEvent.click(screen.getByLabelText('Show profile photos on membership cards'))
  assert.equal(requests.length, 0)
  click('Save branding')
  await waitFor(() => assert.equal(refreshed, 1))
  const saved = requests[0]!
  assert.equal(saved.url, '/api/branding')
  assert.equal(saved.method, 'PATCH')
  assert.equal(saved.body.accent, '#414f94')
  assert.equal(saved.body.cardPhoto, true)
  assert.equal(saved.body.cardNote, 'Welcome')
  assert.equal(Buffer.from(saved.body.pixels as string, 'base64').length, 192 * 192 * 4)
  assert(!JSON.stringify(saved.body).includes('file.jpeg'))
  cleanup()
  render(h(WorkspaceContext.Provider, { value }, h(PhotoEditor, { id: 'CH-000001' })))
  select('Choose photo')
  await screen.findByAltText('Profile photo preview')
  assert.deepEqual(moves[1], [-96, 0, 384, 192])
  assert.equal(requests.length, 1)
  click('Save photo')
  await waitFor(() => assert.equal(refreshed, 2))
  assert.equal(requests[1]?.url, '/api/members/CH-000001/photo')
  assert.equal(requests[1]?.body.revision, 'prior')
  click('Remove photo')
  click('Cancel')
  assert.equal(requests.length, 2)
  click('Remove photo')
  click('Confirm removal')
  await waitFor(() => assert.equal(refreshed, 3))
  assert.deepEqual(requests[2]?.body, { revision: 'prior', pixels: null })
})
