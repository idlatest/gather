import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmod, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { parseEnv } from 'node:util'

// Inject a fetch replacement before loading the CLI. Even a missing validation
// guard can only reach these synthetic responses. No test opens a socket.
const origin = 'https://members.gather-preflight.internal'
const stub = `
globalThis.fetch = async (url, options) => {
  const { method, credentials, redirect, cache, signal, headers, body } = options
  if (method !== 'GET' || credentials !== 'omit' || redirect !== 'error' ||
    cache !== 'no-store' || !signal || headers || body ||
    !url.startsWith('${origin}/api/')) throw Error('Unexpected request')
  const endpoint = url.slice('${origin}/api/'.length)
  const fault = process.env.FAULT
  console.log('Mock request', endpoint)
  if(fault === 'network') throw Error('PrivateNetworkFailure')
  return Response.json(
    endpoint === 'workspace'
      ? {mode:fault==='local'?'local':'production',configured:process.env.CONFIGURED==='yes',churchName:'PrivateChurch'}
      : {ok:!(fault===endpoint),error:'PrivateResponseBody'},
    {status:endpoint==='bootstrap' && fault!=='bootstrap'?401:200,
     headers: {'Cache-Control': fault==='cache'?'public':'private, no-store'}}
  )
}
`

async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'gather-preflight-'))
  t.after(() => rm(dir, { force: true, recursive: true }))
  const file = join(dir, '.env.compose')
  const generated = spawnSync(process.execPath, [resolve('scripts/create-deployment.mjs'), origin], {
    cwd: dir,
    env: {},
    encoding: 'utf8',
  })
  assert.equal(generated.status, 0)
  const fresh = await readFile(file, 'utf8')
  const existing = fresh.replace(/^SETUP_CODE=.*\n/m, '')
  const token = randomBytes(32).toString('hex')
  const keys = Object.values(parseEnv(fresh))
  function run(args: string[] = [], env: Record<string, string> = {}, expected = 0) {
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        'data:text/javascript,' + encodeURIComponent(stub),
        resolve('scripts/preflight.mjs'),
        ...args,
      ],
      {
        cwd: dir,
        env,
        encoding: 'utf8',
        timeout: 10000,
      },
    )
    const output = result.stdout + result.stderr
    for (const secret of [...keys, token, 'Private']) {
      assert.ok(secret && !output.includes(secret), 'Unexpected sensitive value in preflight output')
    }
    assert.equal(result.status, expected, output)
    return output
  }
  return { dir, file, existing, fresh, run, token }
}

test('preflight checks the setup stage, owner-only permissions, overrides, literal values and independent secrets', async (t) => {
  const { dir, file, fresh, existing, run } = await fixture(t)
  assert.match(run(['--setup']), /first setup/)
  assert.match(run([], {}, 1), /Remove SETUP_CODE/)
  assert.match(run(['--setup'], { APP_ORIGIN: 'https://PrivateOverride' }, 1), /override/)
  await chmod(file, 0o640)
  assert.match(run(['--setup'], {}, 1), /chmod 600/)
  await chmod(file, 0o600)
  await symlink(file, join(dir, 'link'))
  assert.match(run(['--setup', '--file', 'link'], {}, 1), /symbolic links/)
  assert.equal(await readFile(file, 'utf8'), fresh)
  await writeFile(file, existing)
  assert.match(run(), /existing church/)
  assert.match(run(['--setup'], {}, 1), /needs SETUP_CODE/)
  for (const content of [
    existing.replace(origin, 'https://members.example.org'),
    existing.replace(origin, 'https://user:PrivatePassword@gather.internal'),
    existing.replace(origin, 'http://unsafe.internal'),
    existing.replace(origin, origin + '/path'),
    existing.replace('3200', '65536'),
    existing.replace(/^GATHER_DB_PASSWORD=.*/m, 'GATHER_DB_PASSWORD=PrivateWeak'),
    existing.replace(/^QR_SECRET=.*/m, 'QR_SECRET=replace_with_a_permanent_random_32_byte_secret'),
    existing.replace(/^QR_SECRET=.*/m, 'QR_SECRET=' + parseEnv(existing).GATHER_DB_PASSWORD),
    existing + 'QR_SECRET=PrivateDuplicate\n',
    existing + 'SETUP_CODE=$PrivateInterpolation\n',
  ]) {
    await writeFile(file, content)
    assert.doesNotMatch(run([], {}, 1), /Mock request/)
  }
})

test('preflight can compare a private original issuer and keeps .invalid rehearsals offline', async (t) => {
  const { file, dir, existing, run, token } = await fixture(t)
  const issuer = join(dir, 'original.key')
  const secret = randomBytes(32).toString('base64url')
  await writeFile(issuer, secret + '\n', { mode: 0o600 })
  await writeFile(file, existing.replace(/^QR_SECRET=.*/m, 'QR_SECRET=' + secret))
  assert.match(run(['--issuer-file', issuer]), /Issuer key matches/)
  await writeFile(issuer, token)
  assert.match(run(['--issuer-file', issuer], {}, 1), /does not match/)
  const mock = 'https://rehearsal.invalid'
  await writeFile(file, existing.replace(origin, mock))
  assert.match(run([], {}, 1), /APP_ORIGIN/)
  assert.match(run(['--rehearsal']), /Local checks only/)
  assert.doesNotMatch(run(['--rehearsal', '--live', mock], {}, 1), /Mock request/)
})

test('preflight checks the optional messaging pair and never contacts the provider', async (t) => {
  const { file, existing, run, token } = await fixture(t)
  const endpoint = 'https://messages.gather-preflight.internal/delivery'
  const messages = (url: string, secret: string) =>
    writeFile(file, existing + 'GATHER_MESSAGE_URL=' + url + '\nGATHER_MESSAGE_TOKEN=' + secret + '\n')
  await messages('', '')
  assert.match(run(), /messaging disabled/)
  await messages(endpoint, token)
  assert.match(run(), /Delivery was not tested/)
  const configured =
    existing + 'GATHER_MESSAGE_URL=' + endpoint + '\nGATHER_MESSAGE_TOKEN=' + token + '\n'
  await writeFile(
    file,
    configured +
      `GATHER_PORTAL_ACTIVATION=true
GATHER_PORTAL_REGISTRATION=false
GATHER_MESSAGE_RATES='{"Email":1,"WhatsApp":4,"SMS":2.50}'
GATHER_MESSAGE_LIMIT=500
`,
  )
  assert.match(run(), /Delivery was not tested/)
  for (const option of [
    'GATHER_PORTAL_REGISTRATION=yes',
    'GATHER_MESSAGE_LIMIT=20',
    'GATHER_RECEIPT_TOKEN=' + token,
    'GATHER_MESSAGE_RATES={}',
  ]) {
    await writeFile(file, configured + option + '\n')
    assert.doesNotMatch(run([], {}, 1), /Mock request/)
  }
  for (const [url, secret] of [
    [endpoint, ''],
    ['', token],
    [endpoint, 'PrivateShort'],
    [endpoint, parseEnv(existing).QR_SECRET!],
    [endpoint, "'" + token + " PrivateSpace'"],
    ['http://messages.gather-preflight.internal', token],
    [endpoint + '?token=PrivateQuery', token],
    [endpoint + '#PrivateFragment', token],
    ['https://user:PrivatePassword@gather.internal/delivery', token],
  ]) {
    await messages(url, secret)
    assert.doesNotMatch(run([], {}, 1), /Mock request/)
  }
})

test('live checks require an explicit matching HTTPS origin, healthy services, production state and anonymous rejection', async (t) => {
  const { file, existing, run } = await fixture(t)
  const live = ['--live', origin]
  assert.match(run(['--setup', ...live]), /Live HTTPS checks passed/)
  await writeFile(file, existing)
  assert.doesNotMatch(run(), /Mock request/)
  assert.doesNotMatch(run(['--live', 'https://elsewhere.internal'], {}, 1), /Mock request/)
  assert.doesNotMatch(run(live, { NODE_TLS_REJECT_UNAUTHORIZED: '0' }, 1), /Mock request/)
  assert.match(run(live, {}, 1), /api\/workspace/)
  const ready = { CONFIGURED: 'yes' }
  const actual = run(live, ready)
  assert.deepEqual(actual.match(/Mock request \w+/g), [
    'Mock request health',
    'Mock request ready',
    'Mock request workspace',
    'Mock request bootstrap',
  ])
  for (const fault of ['network', 'health', 'ready', 'local', 'cache', 'bootstrap'])
    assert.match(run(live, { ...ready, FAULT: fault }, 1), /Check \/api\//)
})
