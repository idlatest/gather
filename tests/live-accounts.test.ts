import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { createApp } from '../server/app'
import type { Account, Bootstrap, Member, Workspace } from '../shared/types'

type App = Awaited<ReturnType<typeof createApp>>
const owner = {
  id: 'founder',
  name: 'Test Owner',
  churchName: 'Example Assembly',
  password: 'setup test phrase',
}
const colleague = {
  id: 'office',
  name: 'Test Administrator',
  role: 'admin',
  password: 'temporary test phrase',
}
const member = {
  registrationDate: '2024-01-16',
  firstName: 'Test',
  surname: 'Member',
  registrationType: 'Existing Member',
  status: 'Active Member',
  department: 'Music',
  consent: true,
  signature: 'Test Member',
  signedDate: '2024-01-16',
}
const host = '127.0.0.1:3100'

function client(app: App, session?: string) {
  async function send(
    method: 'GET' | 'POST' | 'PATCH',
    path: string,
    status: number,
    payload?: object,
    headers: Record<string, string> = {},
  ) {
    const reply = await app.inject({
      method,
      url: '/api/' + path,
      payload,
      cookies: session ? { gather_local: session } : {},
      headers: { host, origin: 'http://' + host, ...headers },
    })
    assert.equal(reply.statusCode, status, method + ' /api/' + path + ' returned ' + reply.statusCode)
    return reply
  }
  return {
    get: (path: string, status = 200, headers?: Record<string, string>) =>
      send('GET', path, status, undefined, headers),
    post: (path: string, body: object, status = 200, headers?: Record<string, string>) =>
      send('POST', path, status, body, headers),
    patch: (path: string, body: object, status = 200) => send('PATCH', path, status, body),
  }
}
type Response = Awaited<ReturnType<ReturnType<typeof client>['post']>>
function issued(app: App, response: Response) {
  const token = response.cookies.find((c) => c.name === 'gather_local')
  assert(token?.httpOnly)
  assert.equal(token.sameSite?.toLowerCase(), 'strict')
  assert.equal(token.path, '/')
  assert(!response.body.includes(token.value))
  return { session: token.value, ...client(app, token.value) }
}
async function local(t: TestContext) {
  let setupCode = ''
  const app = await createApp({
    sqlitePath: ':memory:',
    env: { NODE_ENV: 'test', GATHER_MODE: 'local' },
    onSetup: (code) => {
      setupCode = code
    },
  })
  t.after(() => app.close())
  const guest = client(app)
  return {
    app,
    guest,
    setupCode,
    setup: async () => issued(app, await guest.post('setup', { ...owner, setupCode })),
    login: async (username: string, password: string) =>
      issued(app, await guest.post('login', { username, password })),
  }
}

test('local startup keeps the roster empty, restricts setup to the owner code and serializes simultaneous claims', async (t) => {
  const { app, guest, setupCode } = await local(t)
  assert(setupCode.length >= 32)
  const info = await guest.get('workspace')
  const first = info.json<Workspace>()
  assert.equal(first.mode, 'local')
  assert.equal(first.configured, false)
  assert.equal(first.churchName, '')
  assert(first.workspaceId)
  assert(!info.body.includes(setupCode))
  assert.equal((await guest.get('ready')).json().ok, true)
  assert.equal((await guest.get('bootstrap', 401)).cookies.length, 0)
  await guest.get('accounts', 401)
  await guest.get('workspace', 403, { host: 'other.invalid' })
  await guest.post('login', { username: 'admin', password: 'demo-church' }, 401)
  await guest.post('setup', owner, 400)
  await guest.post('setup', { ...owner, setupCode: 'wrong' }, 403)
  await guest.post('setup', { ...owner, setupCode }, 403, { origin: 'http://localhost:9100' })
  await guest.post('setup', { ...owner, setupCode }, 403, { 'sec-fetch-site': 'cross-site' })
  await guest.post('setup', { ...owner, setupCode, password: 'short' }, 400)
  assert.equal((await guest.get('workspace')).json<Workspace>().configured, false)
  const attempts = await Promise.all(
    [owner.id, 'other'].map((id) =>
      app.inject({ method: 'POST', url: '/api/setup', payload: { ...owner, id, setupCode } }),
    ),
  )
  assert.deepEqual(attempts.map((r) => r.statusCode).sort(), [200, 409])
  const successful = attempts.find((r) => r.statusCode === 200)!
  const system = issued(app, successful)
  const initial = (await system.get('bootstrap')).json<Bootstrap>()
  assert.equal(initial.demo, false)
  assert.equal(initial.user.role, 'system')
  assert(!initial.user.mustChangePassword)
  assert.deepEqual(initial.workspace, { ...first, configured: true, churchName: owner.churchName })
  for (const key of ['members', 'attendance', 'events', 'officers', 'tasks'] as const)
    assert.deepEqual(initial[key], [])
  const list = await system.get('accounts')
  assert.equal(list.json<Account[]>().length, 1)
  for (const text of [list.body, successful.body, JSON.stringify(initial)]) {
    assert(!text.includes(setupCode))
    assert(!text.includes(owner.password))
    assert.doesNotMatch(text, /passwordHash|password_hash|"revision"/)
  }
  await guest.post('setup', { ...owner, setupCode }, 409)
})

test('conditional snapshots are scoped to the current session and invalidate on workspace and account edits', async (t) => {
  const { app, guest, setup, login } = await local(t)
  const system = await setup()
  const first = await system.get('bootstrap')
  const etag = String(first.headers.etag)
  assert.match(etag, /^".+"$/)
  const unchanged = await system.get('bootstrap', 304, { 'if-none-match': etag })
  assert.equal(unchanged.body, '')
  assert.equal(unchanged.headers.etag, etag)
  assert.match(String(first.headers['cache-control']), /no-store/)
  await guest.get('bootstrap', 401, { 'if-none-match': etag })
  const churchName = 'Renamed Parish'
  await system.patch('workspace', { churchName })
  const next = await system.get('bootstrap', 200, { 'if-none-match': etag })
  assert.notEqual(next.headers.etag, etag)
  assert.equal(next.json<Bootstrap>().workspace?.churchName, churchName)
  assert.equal((await guest.get('workspace')).json<Workspace>().churchName, churchName)
  const other = await login(owner.id, owner.password)
  const afterLogin = await system.get('bootstrap')
  const tag = String(afterLogin.headers.etag)
  assert.notEqual((await other.get('bootstrap', 200, { 'if-none-match': tag })).headers.etag, tag)
  await system.patch('accounts/' + owner.id, { disabled: true }, 403)
  await system.patch('accounts/' + owner.id, { role: 'admin' }, 403)
  const changed = issued(app, await system.patch('accounts/' + owner.id, { name: 'New Display Name' }))
  await system.get('bootstrap', 401, { 'if-none-match': tag })
  await other.get('bootstrap', 401)
  assert.equal((await changed.get('bootstrap')).json<Bootstrap>().user.name, 'New Display Name')
  await changed.post('logout', {})
  await changed.get('bootstrap', 401)
})

test('temporary passwords expose no records, rotation replaces the session, and reset or disable revokes other browsers', async (t) => {
  const { app, guest, setup, login } = await local(t)
  const system = await setup()
  await system.post('members', member)
  const created = await system.post('accounts', colleague)
  assert.equal(created.json<Account>().mustChangePassword, true)
  const original = await login(colleague.id, colleague.password)
  const second = await login(colleague.id.toUpperCase(), colleague.password)
  const before = (await original.get('bootstrap')).json<Bootstrap>()
  assert.equal(before.user.mustChangePassword, true)
  for (const key of ['members', 'attendance', 'audit', 'officers', 'events', 'tasks'] as const)
    assert.deepEqual(before[key], [])
  await original.get('accounts', 403)
  await original.post('members', member, 403)
  await original.get('members/CH-000001/card', 403)
  const password = 'new sign-in example phrase'
  await original.post('password', { currentPassword: 'wrong password', password }, 403)
  const primary = issued(
    app,
    await original.post('password', { currentPassword: colleague.password, password }),
  )
  assert.notEqual(primary.session, original.session)
  await original.get('bootstrap', 401)
  await second.get('bootstrap', 401)
  await guest.post('login', { username: colleague.id, password: colleague.password }, 401)
  const after = (await primary.get('bootstrap')).json<Bootstrap>()
  assert(!after.user.mustChangePassword)
  assert.equal(after.members.length, 1)
  await primary.get('accounts', 403)
  await primary.patch('workspace', { churchName: 'Unauthorized' }, 403)
  await primary.patch('accounts/' + owner.id, { disabled: true }, 403)
  const secondary = await login(colleague.id, password)
  const replacement = 'temporary replacement phrase'
  await system.patch('accounts/' + colleague.id, { password: replacement })
  await primary.get('bootstrap', 401)
  await secondary.get('bootstrap', 401)
  const reset = await login(colleague.id, replacement)
  assert((await reset.get('bootstrap')).json<Bootstrap>().user.mustChangePassword)
  await reset.post('members', member, 403)
  await system.patch('accounts/' + colleague.id, { disabled: true })
  await reset.get('bootstrap', 401)
  await guest.post('login', { username: colleague.id, password: replacement }, 401)
  await system.patch('accounts/' + colleague.id, { disabled: false })
  await reset.get('bootstrap', 401)
  assert(
    (await (await login(colleague.id, replacement)).get('bootstrap')).json<Bootstrap>().user
      .mustChangePassword,
  )
})

test('member access requires a valid link, and an existing session loses access on transfer', async (t) => {
  const { app, setup, login } = await local(t)
  const system = await setup()
  const target = (await system.post('members', member)).json<Member>()
  const linked = { ...colleague, role: 'member', memberId: target.id }
  await system.post('accounts', { ...linked, memberId: 'CH-999999' }, 404)
  await system.post('accounts', { ...colleague, role: 'leader', unit: 'Unknown' }, 400)
  await system.post('accounts', linked)
  await system.post('accounts', { ...linked, id: 'copy' }, 409)
  const first = await login(linked.id, linked.password)
  const password = 'new profile test phrase'
  const self = issued(app, await first.post('password', { currentPassword: linked.password, password }))
  assert.deepEqual(
    (await self.get('bootstrap')).json<Bootstrap>().members.map((m) => m.id),
    [target.id],
  )
  await self.get('members/' + target.id + '/card')
  await system.patch('members/' + target.id, {
    ...member,
    status: 'Transferred',
    reason: 'Confirmed departure',
  })
  await self.get('bootstrap', 401)
  await self.get('members/' + target.id + '/card', 401)
  await client(app).post('login', { username: linked.id, password }, 401)
})

test('simultaneous profile edits cannot silently overwrite changed data', async (t) => {
  const { setup, login } = await local(t)
  const first = await setup()
  const second = await login(owner.id, owner.password)
  const path = 'members/' + (await first.post('members', member)).json<Member>().id
  const update = { ...member, reason: 'Member requested a correction' }
  const latest = (await first.patch(path, { ...update, department: 'Ushers' })).json<Member>()
  await second.patch(path, { ...update, city: 'Lagos' }, 409)
  assert.equal((await second.get('bootstrap')).json<Bootstrap>().members[0]?.department, 'Ushers')
  const retry = { ...update, department: 'Ushers', city: 'Lagos', profileVersion: latest.profileVersion }
  await second.patch(path, retry)
  await first.patch(path, retry, 409)
  const saved = (await first.get('bootstrap')).json<Bootstrap>().members[0]!
  assert.equal(saved.city, 'Lagos')
  assert.equal(saved.department, 'Ushers')
})

test('repeated invalid passwords share a case-insensitive login throttle', async (t) => {
  const { guest, setup } = await local(t)
  const system = await setup()
  for (let n = 0; n < 15; n++) {
    await guest.post(
      'login',
      { username: n % 2 ? owner.id : owner.id.toUpperCase(), password: 'invalid test input' },
      401,
    )
  }
  await guest.post('login', { username: owner.id, password: owner.password }, 429)
  await system.get('accounts')
})

test('default local workspace preserves the owner and name on restart without granting a fresh setup or replaying sessions', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'gather-owner-test-'))
  const env = { NODE_ENV: 'test', GATHER_DATA_DIR: dir }
  let setupCode = ''
  const start = () =>
    createApp({
      env,
      onSetup: (code) => {
        setupCode = code
      },
    })
  let app = await start()
  t.after(async () => {
    await app.close()
    await rm(dir, { recursive: true, force: true })
  })
  const system = issued(app, await client(app).post('setup', { ...owner, setupCode }))
  const before = (await system.get('bootstrap')).json<Bootstrap>().workspace
  assert.equal(before?.mode, 'local')
  await system.post('accounts', colleague)
  await app.close()
  setupCode = ''
  app = await start()
  assert.equal(setupCode, '')
  await client(app, system.session).get('bootstrap', 401)
  assert.deepEqual((await client(app).get('workspace')).json<Workspace>(), before)
  const signedIn = issued(
    app,
    await client(app).post('login', { username: owner.id, password: owner.password }),
  )
  assert.equal((await signedIn.get('accounts')).json<Account[]>().length, 2)
  assert.deepEqual((await signedIn.get('bootstrap')).json<Bootstrap>().members, [])
})
