import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { parseEnv } from 'node:util'
import { randomKey } from '../server/identity'

test('deployment setup protects existing credentials and carries the original issuer only on explicit transfer', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'gather-deploy-'))
  t.after(() => rm(work, { recursive: true, force: true }))
  const file = join(work, '.env.compose')
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [resolve('scripts/create-deployment.mjs'), ...args], {
      cwd: work,
      encoding: 'utf8',
    })
  const origin = 'https://members.example.org'
  assert.notEqual(run('http://members.example.org').status, 0)
  assert.notEqual(run(origin, '--from-local').status, 0)
  const created = run(origin)
  assert.equal(created.status, 0)
  const initial = await readFile(file, 'utf8')
  const values = parseEnv(initial)
  assert.equal(values.APP_ORIGIN, origin)
  assert.equal((await stat(file)).mode & 0o077, 0)
  const keys = [
    values.SETUP_CODE,
    values.QR_SECRET,
    values.GATHER_DB_PASSWORD,
    values.GATHER_POSTGRES_PASSWORD,
    values.GATHER_REDIS_PASSWORD,
  ]
  assert.equal(new Set(keys).size, 5)
  for (const key of keys) {
    assert(key && key.length >= 32)
    assert(!(created.stdout + created.stderr).includes(key))
  }
  assert.notEqual(run(origin).status, 0)
  assert.equal(await readFile(file, 'utf8'), initial)
  await rm(file)
  const issuer = randomKey()
  await writeFile(join(work, 'gather.sqlite.key'), issuer)
  const transfer = run(origin, '--from-local', work)
  assert.equal(transfer.status, 0)
  assert(!(transfer.stdout + transfer.stderr).includes(issuer))
  const migrated = parseEnv(await readFile(file, 'utf8'))
  assert.equal(migrated.QR_SECRET, issuer)
  assert.equal(migrated.SETUP_CODE, undefined)
})
