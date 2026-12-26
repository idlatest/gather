import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { backupLocal, restoreLocal } from '../scripts/local-archive'
import { createApp } from '../server/app'
import { issuerFile, liveFile } from '../server/config'
import { randomKey } from '../server/identity'
import type { Bootstrap, Member } from '../shared/types'

type App = Awaited<ReturnType<typeof createApp>>
const owner = {
  churchName: 'Example Test Church',
  name: 'Test Owner',
  id: 'founder',
  password: 'test owner password',
}
const pass = 'test archive passphrase only'
async function request<T>(app: App, path: string, cookies: Record<string, string>, payload?: object) {
  const res = await app.inject({
    url: '/api/' + path,
    method: payload ? 'POST' : 'GET',
    payload,
    cookies,
  })
  assert.equal(res.statusCode, 200, path)
  return res.json<T>()
}

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'gather-archive-test-'))
  const env = { NODE_ENV: 'test', GATHER_MODE: 'local', GATHER_DATA_DIR: join(root, 'live') }
  const archive = join(root, 'backup.gather')
  const destination = join(root, 'restored')
  let setupCode = ''
  const app = await createApp({
    env,
    onSetup: (code) => {
      setupCode = code
    },
  })
  t.after(async () => {
    await app.close()
    await rm(root, { recursive: true, force: true })
  })
  const setup = await app.inject({ method: 'POST', url: '/api/setup', payload: { ...owner, setupCode } })
  assert.equal(setup.statusCode, 200)
  const cookies = { gather_local: setup.cookies[0].value }
  return { app, env, archive, destination, root, cookies }
}

test('the local CLIs recover a running workspace at snapshot time, including the issuer for existing QR cards', async (t) => {
  const { app, env, archive, destination, cookies } = await fixture(t)
  const member = await request<Member>(app, 'members', cookies, {
    firstName: 'Test',
    surname: 'Member',
    registrationType: 'Existing Member',
    status: 'Active Member',
    registrationDate: '2025-01-05',
    consent: true,
    signature: 'Test Member',
    signedDate: '2025-01-05',
  })
  const card = 'members/' + member.id + '/card'
  const { token } = await request<{ token: string }>(app, card, cookies)
  assert(token)
  const before = await request<Bootstrap>(app, 'bootstrap', cookies)
  const cli = (script: string, ...paths: string[]) => {
    const result = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/' + script + '.ts', ...paths],
      {
        env: { ...process.env, ...env, DATABASE_URL: '', REDIS_URL: '' },
        input: pass + '\n',
        encoding: 'utf8',
      },
    )
    assert(![result.stdout, result.stderr].join('').includes(pass))
    assert.equal(result.status, 0, result.stderr)
  }
  cli('backup', archive)
  const encrypted = await readFile(archive)
  const issuer = await readFile(issuerFile(liveFile(env)), 'utf8')
  for (const sensitive of [pass, owner.churchName, issuer, 'SQLite format 3'])
    assert(!encrypted.includes(sensitive))
  const rename = await app.inject({
    method: 'PATCH',
    url: '/api/workspace',
    cookies,
    payload: { churchName: 'Later Change' },
  })
  assert.equal(rename.statusCode, 200)
  cli('restore', archive, destination)
  const restoredEnv = { ...env, GATHER_DATA_DIR: destination }
  const file = liveFile(restoredEnv)
  assert.deepEqual((await readdir(destination)).sort(), ['gather.sqlite', 'gather.sqlite.key'])
  if (process.platform !== 'win32') {
    for (const path of [archive, file, issuerFile(file)])
      assert.equal((await stat(path)).mode & 0o777, 0o600)
    assert.equal((await stat(destination)).mode & 0o777, 0o700)
  }
  const restored = await createApp({ env: restoredEnv, onSetup: () => assert.fail('unexpected setup') })
  try {
    const login = await restored.inject({
      method: 'POST',
      url: '/api/login',
      payload: { username: owner.id, password: owner.password },
    })
    assert.equal(login.statusCode, 200)
    const signedIn = { gather_local: login.cookies[0].value }
    const after = await request<Bootstrap>(restored, 'bootstrap', signedIn)
    assert.deepEqual(after.workspace, before.workspace)
    assert.deepEqual(after.members, before.members)
    assert.equal((await request<{ token: string }>(restored, card, signedIn)).token, token)
  } finally {
    await restored.close()
  }
})

test('auth failures, ciphertext changes and truncation leave no recovered files', async (t) => {
  const { archive, destination, env, root } = await fixture(t)
  await backupLocal(archive, pass, env)
  await assert.rejects(
    restoreLocal(archive, destination, pass + 'wrong', env),
    /Incorrect passphrase or damaged archive/,
  )
  const bytes = await readFile(archive)
  bytes[bytes.length - 32] ^= 1
  await writeFile(archive, bytes)
  await assert.rejects(
    restoreLocal(archive, destination, pass, env),
    /Incorrect passphrase or damaged archive/,
  )
  await writeFile(archive, bytes.subarray(0, 20))
  await assert.rejects(restoreLocal(archive, destination, pass, env), /Incomplete archive/)
  assert.deepEqual((await readdir(root)).sort(), ['backup.gather', 'live'])
})

test('existing destinations, missing or mismatched issuer, short passphrases and non-local workspaces are refused', async (t) => {
  const { app, archive, env, cookies, root, destination } = await fixture(t)
  for (const mode of ['production', 'demo']) {
    const other = { ...env, GATHER_MODE: mode }
    await assert.rejects(backupLocal(archive, pass, other), /only for the local/)
    await assert.rejects(restoreLocal(archive, destination, pass, other), /only for the local/)
  }
  await assert.rejects(backupLocal(archive, 'short', env), /at least 16/)
  await backupLocal(archive, pass, env)
  const saved = await readFile(archive)
  await assert.rejects(backupLocal(archive, pass, env), { code: 'EEXIST' })
  assert.deepEqual(await readFile(archive), saved)
  await assert.rejects(restoreLocal(archive, env.GATHER_DATA_DIR, pass, env), { code: 'EEXIST' })
  assert.equal(
    (await request<Bootstrap>(app, 'bootstrap', cookies)).workspace?.churchName,
    owner.churchName,
  )
  const keyFile = issuerFile(liveFile(env))
  await writeFile(keyFile, randomKey())
  await assert.rejects(backupLocal(archive + '.new', pass, env), /issuer key does not match/)
  await rm(keyFile)
  await assert.rejects(backupLocal(archive + '.new', pass, env), { code: 'ENOENT' })
  assert.deepEqual((await readdir(root)).sort(), ['backup.gather', 'live'])
})
