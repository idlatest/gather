import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createApp } from '../server/app'
import type { Bootstrap, Workspace, Account } from '../shared/types'
import type { Station } from '../src/lib/use-station'
import type { ContextValue } from '../src/components/common'
import { summarize } from '../src/lib/analytics'

test('a fresh church can onboard its administrator and give scoped access to other operators', async (t) => {
  let code = ''
  const app = await createApp({
    sqlitePath: ':memory:',
    env: { NODE_ENV: 'test', GATHER_MODE: 'local' },
    onSetup: (value) => {
      code = value
    },
  })
  t.after(() => app.close())
  assert.ok(code)
  const { window } = new JSDOM('<html><body></body></html>', {
    url: 'http://localhost/#setup=' + code,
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
  ] as const) {
    Object.defineProperty(globalThis, key, { value: window[key], configurable: true })
  }
  const cookies: Record<string, string> = {}
  const requests: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const result = await app.inject({
      method: init.method as 'GET' | 'PATCH' | 'POST',
      url,
      cookies,
      headers: init.headers as Record<string, string>,
      payload: init.body as string,
    })
    for (const cookie of result.cookies) cookies[cookie.name] = cookie.value
    requests.push(init.method + ' ' + url)
    return new Response(result.body, { status: result.statusCode })
  })
  const { createElement: h } = await import('react')
  const { render, screen, cleanup, waitFor, within, configure, fireEvent } =
    await import('@testing-library/react')
  const { default: userEvent } = await import('@testing-library/user-event')
  const { WorkspaceContext } = await import('../src/components/common')
  const { SignIn, Administration, ChangePasswordDialog } = await import('../src/features/administration')
  const { api } = await import('../src/lib/api')
  configure({ asyncUtilTimeout: 5000 })
  const user = userEvent.setup({ document: window.document })
  const button = (name: string) => screen.getByRole('button', { name })
  const field = (label: string | RegExp, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  const notices: string[] = []
  const station = {
    online: true,
    error: '',
    async reload() {
      station.data = await api<Bootstrap>('bootstrap')
    },
    async logout() {
      await api('logout', {})
      station.data = null
    },
  } as Station
  t.after(() => {
    cleanup()
    window.close()
  })
  await t.test(
    'setup requires matching passwords, consumes the launch code and opens an empty church',
    async () => {
      const workspace = await api<Workspace>('workspace')
      assert.equal(workspace.configured, false)
      render(h(SignIn, { station, workspace, onRefresh: station.reload }))
      assert.equal((screen.getByLabelText('Setup code') as HTMLInputElement).value, code)
      field('Church name', 'Cornerstone Church')
      field('Your full name', 'Test Administrator')
      field('Username', 'TEST.OWNER')
      field('Password', 'owner passphrase 01')
      field('Confirm password', 'mismatched phrase')
      await user.click(button('Create workspace'))
      await screen.findByText(/passwords do not match/i)
      assert(!requests.includes('POST /api/setup'))
      field('Confirm password', 'owner passphrase 01')
      field('Setup code', 'expired-test-code')
      await user.click(button('Create workspace'))
      await screen.findByText(/incorrect setup code/i)
      assert.equal((screen.getByLabelText('Setup code') as HTMLInputElement).value, '')
      await screen.findByText(/latest setup link/i)
      field('Setup code', code)
      await user.click(button('Create workspace'))
      await waitFor(() => assert.equal(station.data?.user.id, 'test.owner'))
      assert.equal(station.data?.user.role, 'system')
      assert.equal(station.data?.members.length, 0)
      assert.equal(station.data?.workspace?.churchName, 'Cornerstone Church')
      assert.equal(window.location.hash, '')
      cleanup()
    },
  )
  function displayAdministration() {
    const data = station.data
    assert.ok(data?.workspace)
    const value: ContextValue = {
      data,
      church: data.workspace.churchName,
      stats: summarize(data),
      admin: data.user.role === 'system',
      manageCare: data.user.role === 'system',
      go: () => {},
      open: () => {},
      close: () => {},
      selectedEvent: '',
      setSelectedEvent: () => {},
      station,
      notify: (msg: string) => notices.push(msg),
    }
    render(h(WorkspaceContext.Provider, { value }, h(Administration)))
  }
  await t.test(
    'the owner can review active sessions, limit role actions and log a recovery result',
    async () => {
      displayAdministration()
      await user.click(screen.getByRole('button', { name: /Security & recovery/ }))
      await user.click(await screen.findByLabelText(/Reserve duplicate merges/))
      await user.click(button('Save access and retention'))
      await waitFor(() => assert.ok(notices.includes('Access and retention settings saved.')))
      await waitFor(() =>
        assert.equal(
          (screen.getByLabelText(/Reserve duplicate merges/) as HTMLInputElement).checked,
          true,
        ),
      )
      await user.click(button('Sessions'))
      await screen.findByText('This session')
      assert.equal(screen.queryByRole('button', { name: 'End session' }), null)
      await user.click(button('Recovery'))
      await screen.findByLabelText('Check type')
      field('Check type', 'restore')
      field(/Run or ticket ID/, 'REC-001')
      field('Result', 'fail')
      await user.click(screen.getByLabelText(/I reviewed the evidence/))
      await user.click(button('Record check'))
      await screen.findByText(/REC-001/)
      await screen.findByText(/Failed ·/)
      cleanup()
    },
  )
  await t.test('optional organization types can be hidden and restored by the owner', async () => {
    displayAdministration()
    await screen.findByText('Test Administrator')
    const save = () => user.click(button('Save organization settings'))
    const toggle = () => user.click(screen.getByRole('checkbox', { name: 'Departments' }))
    const original = station.data!.orgSettings!
    assert.equal(original.department, true)
    await toggle()
    await save()
    await waitFor(() => assert.equal(station.data!.orgSettings?.department, false))
    await assert.rejects(api('organization/settings', original, 'PATCH'), /settings changed/)
    await assert.rejects(api('units', { kind: 'department', name: 'Music' }), /Enable this unit type/)
    cleanup()
    displayAdministration()
    await screen.findByText('Test Administrator')
    await toggle()
    await save()
    await waitFor(() => assert.equal(station.data!.orgSettings?.department, true))
    cleanup()
  })
  await t.test(
    'system settings support rename, limit self-edit and create another operator',
    async () => {
      displayAdministration()
      await screen.findByText('Test Administrator')
      field('Church name', 'Cornerstone Assembly')
      await user.click(button('Save name'))
      await waitFor(() => assert.equal(station.data?.workspace?.churchName, 'Cornerstone Assembly'))
      await user.click(button('Edit account for test.owner'))
      assert(!screen.queryByRole('button', { name: 'Disable account' }))
      assert(!screen.queryByRole('button', { name: 'Reset password' }))
      await user.click(button('Cancel'))
      await user.click(button('Add account'))
      const dialog = await screen.findByRole('dialog', { name: 'Add account' })
      field('Full name', 'New Officer')
      field('Username', 'Door.One')
      await user.selectOptions(within(dialog).getByLabelText('Role'), 'attendance')
      field('Temporary password', 'temporary phrase')
      field('Confirm password', 'temporary phrase')
      await user.click(button('Create account'))
      await screen.findByText('New Officer')
      assert.ok(screen.getByText('Password change due'))
      cleanup()
    },
  )
  await t.test(
    'required password change keeps the operator signed in and account administration unavailable',
    async () => {
      await station.logout()
      const workspace = await api<Workspace>('workspace')
      render(h(SignIn, { station, workspace, onRefresh: station.reload }))
      assert(!screen.queryByLabelText('Setup code'))
      field('Username', 'Door.One')
      field('Password', 'temporary phrase')
      await user.click(button('Sign in'))
      await waitFor(() => assert.equal(station.data?.user.mustChangePassword, true))
      cleanup()
      let closed = false
      render(
        h(ChangePasswordDialog, {
          station,
          required: true,
          onClose: () => {
            closed = true
          },
        }),
      )
      assert.ok(button('Sign out'))
      field('Temporary password', 'temporary phrase')
      field('New password', 'temporary phrase')
      field('Confirm password', 'temporary phrase')
      await user.click(button('Save and continue'))
      await screen.findByText(/different from your current/i)
      assert(!requests.includes('POST /api/password'))
      field('New password', 'private passphrase')
      field('Confirm password', 'private passphrase')
      await user.click(button('Save and continue'))
      await waitFor(() => assert(closed))
      assert.equal(station.data?.user.mustChangePassword, false)
      assert.equal(station.data?.user.role, 'attendance')
      cleanup()
      const initialCount = requests.length
      displayAdministration()
      assert(!screen.queryByRole('button', { name: 'Add account' }))
      assert.equal(requests.length, initialCount)
      cleanup()
    },
  )
  await t.test(
    'administrators can reset credentials and suspend access with explicit confirmation',
    async () => {
      await station.logout()
      await api('login', { username: 'test.owner', password: 'owner passphrase 01' })
      await station.reload()
      displayAdministration()
      await screen.findByText('New Officer')
      await user.click(button('Edit account for door.one'))
      await user.click(button('Reset password'))
      field('Temporary password', 'new temporary phrase')
      field('Confirm password', 'new temporary phrase')
      await user.click(button('Reset password'))
      await screen.findByText('Password change due')
      await user.click(button('Edit account for door.one'))
      await user.click(button('Disable account'))
      await screen.findByText(/Online sessions will stop/)
      assert.equal(
        (await api<Account[]>('accounts')).find((user) => user.id === 'door.one')?.disabled,
        false,
      )
      await user.click(button('Disable account'))
      await waitFor(() => assert(notices.includes('Account disabled.')))
      await screen.findByText('New Officer')
      assert.equal(
        (await api<Account[]>('accounts')).find((user) => user.id === 'door.one')?.disabled,
        true,
      )
      await user.click(button('Edit account for door.one'))
      await user.click(button('Enable account'))
      await user.click(button('Enable account'))
      await waitFor(() => assert(notices.includes('Account enabled.')))
      cleanup()
    },
  )
  await t.test(
    'member accounts require an eligible link and role changes do not carry stale unit scopes',
    async () => {
      await api('members', {
        firstName: 'Test',
        surname: 'Member',
        registrationDate: '2020-01-02',
        registrationType: 'Existing Member',
        status: 'Active Member',
        consent: true,
        signature: 'Test Member',
        signedDate: '2020-01-02',
        department: 'Choir',
      })
      await api('members', {
        firstName: 'Test',
        surname: 'Visitor',
        registrationDate: '2020-01-02',
        registrationType: 'First-Time Visitor',
        status: 'Visitor',
        consent: true,
        department: 'Visitors only',
      })
      await station.reload()
      displayAdministration()
      await screen.findByText('New Officer')
      await user.click(button('Edit account for door.one'))
      await user.selectOptions(screen.getByLabelText('Role'), 'leader')
      assert(!screen.queryByRole('option', { name: 'Visitors only' }))
      await user.selectOptions(screen.getByLabelText('Department or fellowship'), 'Choir')
      await user.selectOptions(screen.getByLabelText('Role'), 'member')
      assert(!screen.queryByRole('button', { name: /Test Visitor/ }))
      await user.click(button('Save changes'))
      await screen.findByText(/Choose an eligible member to link/)
      await user.click(screen.getByRole('button', { name: /Test Member/ }))
      await user.click(button('Save changes'))
      await waitFor(() => assert(notices.includes('Account updated.')))
      const account = (await api<Account[]>('accounts')).find((row) => row.id === 'door.one')
      assert.equal(account?.memberId, station.data?.members[0]?.id)
      assert.equal(account?.unit, undefined)
      cleanup()
    },
  )
})
