import type { ContextValue } from '../src/components/common'
import type { Bootstrap } from '../shared/types'
import { createApp } from '../server/app'
import { summarize } from '../shared/analytics'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import type { Station } from '../src/lib/use-station'

test('member portal screens', async (t) => {
  const { window } = new JSDOM('<body></body>', {
    url: 'http://localhost/#member',
    pretendToBeVisual: true,
  })
  Object.assign(globalThis, { window })
  for (const key of [
    'document',
    'location',
    'navigator',
    'HTMLElement',
    'HTMLInputElement',
    'Node',
    'HTMLTextAreaElement',
    'EventTarget',
    'ShadowRoot',
    'NodeFilter',
    'CustomEvent',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'Element',
    'MutationObserver',
    'FormData',
    'getComputedStyle',
  ] as const)
    Object.defineProperty(globalThis, key, { value: window[key], configurable: true })
  const { createElement: h } = await import('react')
  const { render, screen, cleanup, fireEvent, waitFor, configure } =
    await import('@testing-library/react')
  const { SignIn } = await import('../src/features/administration/SignIn')
  t.after(() => {
    cleanup()
    window.close()
  })
  configure({ asyncUtilTimeout: 5000 })
  await t.test('phone activation returns to normal sign-in without an automatic login', async (t) => {
    t.after(() => cleanup())
    const requests: string[] = []
    t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
      requests.push(url)
      if (url.endsWith('options')) return Response.json({ activation: true, registration: true })
      if (url.endsWith('code')) return Response.json({ token: 'ticket' })
      assert.deepEqual(JSON.parse(String(init.body)), {
        token: 'ticket',
        code: '012345',
        password: 'member secret password',
      })
      return Response.json({ activated: true })
    })
    render(
      h(SignIn, {
        station: { online: true } as Station,
        workspace: {
          mode: 'production',
          configured: true,
          churchName: 'Gather test',
          workspaceId: 'test',
        },
        onRefresh: async () => assert.fail('unexpected login'),
      }),
    )
    const change = (label: string, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } })
    fireEvent.click(await screen.findByRole('button', { name: 'Activate my account' }))
    change('Membership number', 'COC-3323-XL')
    change('Registered phone number', '08010001001')
    fireEvent.click(screen.getByRole('button', { name: 'Send verification code' }))
    await screen.findByLabelText('Verification code')
    change('Verification code', '012345')
    change('New password', 'member secret password')
    change('Confirm password', 'member secret password')
    fireEvent.click(screen.getByRole('button', { name: 'Activate account' }))
    await screen.findByText(/Account activated/)
    assert.ok(screen.getByLabelText('Membership number or assigned username'))
    assert.deepEqual(requests.slice(0, 3), [
      '/api/portal/options',
      '/api/portal/code',
      '/api/portal/activate',
    ])
  })

  await t.test(
    'a member can ask the office to verify a change and only a reviewer can apply it',
    async (t) => {
      const { WorkspaceContext } = await import('../src/components/common')
      const { MemberPortal, RequestInbox } = await import('../src/features/portal')
      const { api } = await import('../src/lib/api')
      const app = await createApp({
        sqlitePath: ':memory:',
        env: { NODE_ENV: 'test', GATHER_MODE: 'demo' },
      })
      t.after(async () => {
        cleanup()
        await app.close()
      })
      let cookies: Record<string, string> = {}
      t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
        const reply = await app.inject({
          url,
          cookies,
          method: init.method as 'GET' | 'POST',
          headers: init.headers as Record<string, string>,
          payload: init.body as string,
        })
        return new Response(reply.body, { status: reply.statusCode })
      })
      const notices: string[] = []
      async function open(role: 'member' | 'admin') {
        cleanup()
        const login = await app.inject({
          url: '/api/login',
          method: 'POST',
          payload: { username: role, password: 'demo-church' },
        })
        cookies = { church_session: login.cookies[0].value }
        const data = await api<Bootstrap>('bootstrap')
        const value: ContextValue = {
          data,
          stats: summarize(data),
          station: { online: true, async reload() {} } as Station,
          admin: role === 'admin',
          manageCare: role === 'admin',
          go() {},
          open() {},
          close() {},
          notify(text) {
            notices.push(text)
          },
          church: 'Test church',
          selectedEvent: '',
          setSelectedEvent() {},
        }
        render(
          h(WorkspaceContext.Provider, { value }, h(role === 'member' ? MemberPortal : RequestInbox)),
        )
        return data
      }
      const initial = await open('member')
      const me = initial.members[0]
      assert.ok(screen.getByRole('button', { name: 'Membership card' }))
      fireEvent.change(await screen.findByLabelText('Field to correct'), { target: { value: 'lga' } })
      fireEvent.change(screen.getByLabelText('Correct value'), { target: { value: 'Pilot area' } })
      fireEvent.click(screen.getByRole('button', { name: 'Send request' }))
      await screen.findByText('Pending')
      assert.equal((await api<Bootstrap>('bootstrap')).members[0].lga, me.lga)
      const office = await open('admin')
      assert.equal(office.portalPending, 1)
      fireEvent.click(await screen.findByRole('button', { name: 'Review request' }))
      await screen.findByText(/Proposed · Pilot area/)
      const approve = screen.getByRole('button', { name: 'Approve request' }) as HTMLButtonElement
      assert.equal(approve.disabled, true)
      fireEvent.click(screen.getByLabelText(/I independently verified/))
      fireEvent.click(approve)
      await waitFor(() => assert.equal(notices.length, 2))
      assert.equal((await open('member')).members[0].lga, 'Pilot area')
      await screen.findByText('Approved')
      const [closed] = await api<object[]>('portal/requests')
      assert.equal('value' in closed, false)
    },
  )
})
