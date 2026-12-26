import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { accountSchema, getAccount, setupChurch, updateAccount } from '../server/accounts'
import { createApp } from '../server/app'
import { openDatabase, type Query } from '../server/database'
import { randomKey } from '../server/identity'
import {
  manageMfa,
  mfaSchema,
  mfaStatus,
  recoverPassword,
  revokeRecovery,
  totp,
  verifyLoginMfa,
} from '../server/mfa'
import { schema } from '../server/store'

const owner = {
  name: 'Test Owner',
  id: 'owner',
  churchName: 'Test Church',
  password: 'original test password',
}
const currentPassword = owner.password

test('six-digit TOTP matches the final six digits of all RFC 6238 Appendix B SHA-1 vectors', () => {
  // ASCII 12345678901234567890, encoded independently in Base32.
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
  for (const [seconds, expected] of [
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ] as const) {
    assert.equal(totp(secret, seconds * 1000), expected.slice(-6))
  }
})

async function fixture(t: TestContext) {
  const db = await openDatabase(undefined, ':memory:')
  t.after(() => db.close())
  const write = <T>(action: (sql: Query) => Promise<T>) => db.transaction(action, true)
  const issuer = randomKey()
  const actor = await write(async (sql) => {
    await schema(sql)
    await accountSchema(sql)
    await mfaSchema(sql)
    return setupChurch(sql, owner)
  })
  const manage = (body: object) => write((sql) => manageMfa(sql, actor, issuer, body))
  const start = async () => {
    const result = await manage({ action: 'start', currentPassword })
    assert('secret' in result && result.secret && result.uri && result.challenge)
    assert.equal(new URL(result.uri).searchParams.get('secret'), result.secret)
    return { secret: result.secret, challenge: result.challenge }
  }
  const login = (code?: string) => write((sql) => verifyLoginMfa(sql, actor, issuer, code))
  const status = () => db.transaction((sql) => mfaStatus(sql, actor))
  const revision = () => db.transaction(async (sql) => (await getAccount(sql, actor.id))!.revision)
  return { write, manage, status, revision, actor, start, login, issuer }
}

test('enrollment requires password reauthentication and a current authenticator code bound to a short-lived setup', async (t) => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { write, manage, status, actor, start, revision } = await fixture(t)
  const before = await revision()
  await assert.rejects(manage({ action: 'start', currentPassword: 'incorrect' }), /current password/)
  const { secret, challenge } = await start()
  const confirm = (value: string, code = totp(secret)) =>
    manage({ action: 'confirm', challenge: value, code })
  await assert.rejects(confirm(challenge + 'a'), /expired or changed/)
  await assert.rejects(confirm(challenge, 'malformed'), /Incorrect/)
  assert.deepEqual(await status(), { enabled: false, remaining: 0 })
  assert.equal(await revision(), before)
  now += 601_000
  await assert.rejects(confirm(challenge), /expired/)
  const next = await start()
  await write((sql) => updateAccount(sql, actor, actor.id, { name: 'Updated Owner' }))
  await assert.rejects(confirm(next.challenge, totp(next.secret)), /expired or changed/)
})

test('secrets stay out of storage and audit, accepted time steps cannot be replayed and recovery codes rotate', async (t) => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { manage, start, write, login, status, revision } = await fixture(t)
  const { secret, challenge } = await start()
  const token = totp(secret)
  const before = await revision()
  const confirmed = await manage({ action: 'confirm', challenge, code: token })
  assert('codes' in confirmed)
  const { codes } = confirmed
  assert.equal(new Set(codes).size, 8)
  assert.notEqual(await revision(), before)
  const data = await write(async (sql) =>
    JSON.stringify([
      await sql.all('SELECT * FROM account_security'),
      await sql.all('SELECT * FROM audit'),
    ]),
  )
  for (const sensitive of [challenge, secret, currentPassword, ...codes])
    assert(!data.includes(sensitive))
  await assert.rejects(login(), { code: 428 })
  await assert.rejects(login(token), { code: 401 })
  now += 120_000
  const fresh = totp(secret)
  const results = await Promise.allSettled([login(fresh), login(fresh)])
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1)
  await assert.rejects(login(totp(secret, now - 30_000)), { code: 401 })
  await login(codes[0])
  await assert.rejects(login(codes[0]), { code: 401 })
  assert.deepEqual(await status(), { enabled: true, remaining: 7 })
  await assert.rejects(manage({ action: 'codes', currentPassword }), { code: 428 })
  const replacement = await manage({ action: 'codes', currentPassword, code: codes[1] })
  assert('codes' in replacement)
  await assert.rejects(login(codes[2]), { code: 401 })
  await assert.rejects(
    manage({ action: 'disable', currentPassword: 'bad', code: replacement.codes[0] }),
    { code: 403 },
  )
  await manage({ action: 'disable', currentPassword, code: replacement.codes[0] })
  assert.deepEqual(await status(), { enabled: false, remaining: 0 })
  await login()
})

test('password-only users can create, consume once, replace and revoke recovery codes', async (t) => {
  const { manage, write, actor, status, revision, issuer } = await fixture(t)
  const generated = await manage({ action: 'codes', currentPassword })
  assert('codes' in generated)
  const { codes } = generated
  const password = 'replacement password'
  const reset = (recoveryCode: string) =>
    write((sql) => recoverPassword(sql, { username: 'OWNER', password, recoveryCode }, issuer))
  const before = await revision()
  await assert.rejects(reset('unknown'), { code: 401 })
  assert.equal(await revision(), before)
  const attempts = await Promise.allSettled([
    reset(codes[0].toLowerCase().replaceAll('-', '')),
    reset(codes[0]),
  ])
  assert.equal(attempts.filter((result) => result.status === 'fulfilled').length, 1)
  assert.notEqual(await revision(), before)
  assert.deepEqual(await status(), { enabled: false, remaining: 7 })
  await write((sql) => revokeRecovery(sql, actor.id))
  await assert.rejects(reset(codes[1]), { code: 401 })
})

test('a final recovery code cannot be consumed for a password reset without a working authenticator', async (t) => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { start, manage, actor, issuer, write, login, status } = await fixture(t)
  const { secret, challenge } = await start()
  const enabled = await manage({ action: 'confirm', challenge, code: totp(secret) })
  assert('codes' in enabled)
  const pending = enabled.codes.pop()!
  for (const code of enabled.codes) await login(code)
  const reset = (code?: string) =>
    write((sql) =>
      recoverPassword(
        sql,
        { username: actor.id, recoveryCode: pending, password: 'new final password', code },
        issuer,
      ),
    )
  await assert.rejects(reset(), { code: 428 })
  await assert.rejects(reset('invalid'), { code: 401 })
  await write((sql) => revokeRecovery(sql, actor.id, false))
  assert.deepEqual(await status(), { enabled: true, remaining: 1 })
  now += 120_000
  await reset(totp(secret))
  assert.deepEqual(await status(), { enabled: true, remaining: 0 })
  await assert.rejects(login(), { code: 428 })
  now += 120_000
  await login(totp(secret))
})

test('HTTP sign-in never issues a partial session, recovery keeps MFA and changes invalidate existing cookies', async (t) => {
  let setupCode = ''
  const app = await createApp({
    env: { NODE_ENV: 'test', GATHER_MODE: 'local' },
    sqlitePath: ':memory:',
    onSetup: (code) => {
      setupCode = code
    },
  })
  t.after(() => app.close())
  async function request(path: string, status: number, token?: string, payload?: object) {
    const response = await app.inject({
      url: '/api/' + path,
      method: payload ? 'POST' : 'GET',
      payload,
      cookies: token ? { gather_local: token } : {},
    })
    assert.equal(response.statusCode, status, path + ' returned ' + response.statusCode)
    return response
  }
  const login = (status: number, password = currentPassword, code?: string) =>
    request('login', status, undefined, { username: owner.id, password, code })
  const setup = await request('setup', 200, undefined, { ...owner, setupCode })
  const first = setup.cookies[0].value
  const other = (await login(200)).cookies[0].value
  await request('mfa', 401)
  const begin = await request('mfa', 200, first, { action: 'start', currentPassword })
  const { secret, challenge } = begin.json()
  const confirmed = await request('mfa', 200, begin.cookies[0]?.value ?? first, {
    action: 'confirm',
    challenge,
    code: totp(secret),
  })
  const codes = confirmed.json<{ codes: string[] }>().codes
  const current = confirmed.cookies[0].value
  await request('bootstrap', 401, other)
  const info = await request('mfa', 200, current)
  assert.deepEqual(info.json(), { enabled: true, remaining: 8 })
  const publicData = (await request('bootstrap', 200, current)).body
  for (const value of [secret, challenge, ...codes]) assert(!publicData.includes(value))
  assert.equal((await login(428)).cookies.length, 0)
  await login(401, 'incorrect', codes[0])
  const password = 'updated test password'
  const body = { username: owner.id, recoveryCode: codes[0], password }
  assert.equal((await request('recover', 200, undefined, body)).cookies.length, 0)
  await request('recover', 401, undefined, body)
  await request('bootstrap', 401, current)
  await login(401)
  await login(428, password)
  await login(401, password, codes[0])
  const final = await login(200, password, codes[1])
  const status = await request('mfa', 200, final.cookies[0].value)
  assert.deepEqual(status.json(), { enabled: true, remaining: 6 })
  const lost = (code: string, status: number) =>
    request('login', status, undefined, { username: owner.id, password, code, lostAuthenticator: true })
  await lost(totp(secret, Date.now() + 30_000), 401)
  await lost(codes[1], 401)
  const replacement = await lost(codes[2], 200)
  await request('bootstrap', 401, final.cookies[0].value)
  const disabled = await request('mfa', 200, replacement.cookies[0].value)
  assert.deepEqual(disabled.json(), { enabled: false, remaining: 0 })
  await request('recover', 401, undefined, { ...body, recoveryCode: codes[3] })
})

test('the security dialog and sign-in form support setup, saved codes, password recovery and a lost phone', async (t) => {
  const { JSDOM } = await import('jsdom')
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
  const { render, screen, cleanup, waitFor, fireEvent, configure } =
    await import('@testing-library/react')
  const { MfaDialog } = await import('../src/features/administration/MfaDialog')
  const { SignIn } = await import('../src/features/administration/SignIn')
  const { api } = await import('../src/lib/api')
  configure({ asyncUtilTimeout: 5000 })
  let setupCode = ''
  const app = await createApp({
    env: { GATHER_MODE: 'local', NODE_ENV: 'test' },
    sqlitePath: ':memory:',
    onSetup: (value) => {
      setupCode = value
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
      url,
      cookies,
      method: init.method as 'POST' | 'GET',
      payload: init.body as string,
      headers: init.headers as Record<string, string>,
    })
    for (const cookie of reply.cookies) cookies[cookie.name] = cookie.value
    return new Response(reply.body, { status: reply.statusCode })
  })
  await api('setup', { ...owner, setupCode })
  const station = {
    online: true,
    error: '',
    data: { user: owner },
    reload: async () => {},
  } as unknown as import('../src/lib/use-station').Station
  const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }))
  const fill = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  const dialog = render(h(MfaDialog, { station, onClose: () => {} }))
  await click('Set up authenticator')
  fill('Current password', currentPassword)
  await click('Continue')
  await screen.findByLabelText('Authenticator code')
  const key = window.document.querySelector('details code')?.textContent
  assert(key)
  fill('Authenticator code', totp(key))
  await click('Verify and enable')
  const list = await screen.findByLabelText('Recovery codes')
  const codes = Array.from(list.children, (item) => item.textContent!)
  assert.equal(codes.length, 8)
  dialog.unmount()
  await api('logout', {})
  let refreshed = false
  render(
    h(SignIn, {
      station,
      workspace: await api<import('../shared/types').Workspace>('workspace'),
      onRefresh: async () => {
        refreshed = true
      },
    }),
  )
  await click('Forgot password?')
  fill('Username', owner.id)
  fill('Recovery code', codes[0])
  const password = 'browser test replacement'
  fill('New password', password)
  fill('Confirm password', password)
  await click('Reset password')
  await screen.findByText(/Password updated/)
  fill('Username', owner.id)
  fill('Password', password)
  await click('Sign in')
  await click('Use a recovery code')
  fill('Recovery code', codes[1])
  fireEvent.click(screen.getByRole('checkbox', { name: /I lost my authenticator/ }))
  await click('Sign in')
  await waitFor(() => assert(refreshed))
  assert.deepEqual(await api('mfa'), { enabled: false, remaining: 0 })
})
