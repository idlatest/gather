import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { migrateLocal } from '../scripts/migrate-source'
import { createApp } from '../server/app'
import { issuerFile, liveFile } from '../server/config'
import { randomKey } from '../server/identity'
import { totp } from '../server/mfa'
import { lagosDay } from '../server/store'
import type { Bootstrap, Member, Service, SyncResult } from '../shared/types'

async function localChurch(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'gather-transfer-'))
  t.after(async () => {
    await chmod(dir, 0o700)
    await rm(dir, { recursive: true, force: true })
  })
  const env = {
    NODE_ENV: 'test',
    GATHER_MODE: 'local',
    GATHER_DATA_DIR: dir,
    GATHER_PORTAL_REGISTRATION: 'true',
  }
  const file = liveFile(env)
  const password = randomUUID()
  let setupCode = ''
  const app = await createApp({
    env,
    onSetup: (code) => {
      setupCode = code
    },
  })
  try {
    const setup = await app.inject({
      method: 'POST',
      url: '/api/setup',
      payload: { setupCode, id: 'owner', name: 'Test Owner', churchName: 'Sample Church', password },
    })
    assert.equal(setup.statusCode, 200)
    const cookies = { gather_local: setup.cookies[0].value }
    async function call<T>(url: string, payload?: object) {
      const res = await app.inject({
        url: '/api/' + url,
        method: payload ? 'POST' : 'GET',
        payload,
        cookies,
      })
      assert.equal(res.statusCode, 200, url)
      return res.json<T>()
    }
    const member = await call<Member>('members', {
      firstName: 'Test',
      surname: 'Visitor',
      household: 'Sample household',
      status: 'Visitor',
      registrationType: 'First-Time Visitor',
      registrationDate: lagosDay(),
      consent: true,
    })
    const cardPath = 'members/' + member.id + '/card'
    const card = await call<{ token: string }>(cardPath)
    const printed = await call<Member>('members', {
      firstName: 'Ada',
      surname: 'Example',
      status: 'Active Member',
      registrationType: 'Existing Member',
      registrationDate: lagosDay(),
      signature: 'Ada Example',
      signedDate: lagosDay(),
      consent: true,
    })
    const { printedAt } = await call<{ printedAt: string }>('cards/confirm', {
      cards: [{ id: printed.id, qrHash: printed.qrHash, printedAt: null }],
    })
    await call('cards/distribution', {
      id: printed.id,
      qrHash: printed.qrHash,
      printedAt,
      status: 'Ready for collection',
      previous: null,
    })
    await call('portal/register', {
      firstName: 'New',
      surname: 'Applicant',
      signature: 'New Applicant',
      phone: '08010001001',
      adult: true,
      consent: true,
    })
    const event = await call<Service>('events', {
      name: 'Sunday Worship',
      date: lagosDay(),
      time: '08:00',
      type: 'Sunday',
    })
    const workspace = await call<{ workspaceId: string }>('workspace')
    const stationId = randomUUID()
    await call('stations/heartbeat', {
      id: stationId,
      workspaceId: workspace.workspaceId,
      userId: 'owner',
      eventId: event.id,
      pending: 0,
    })
    const sync = await call<{ results: SyncResult[] }>('sync', {
      userId: 'owner',
      workspaceId: workspace.workspaceId,
      records: [
        {
          id: randomUUID(),
          memberId: member.id,
          eventId: event.id,
          method: 'Manual',
          at: new Date().toISOString(),
          station: 'Entrance',
          stationId,
        },
      ],
    })
    assert.equal(sync.results[0].status, 'accepted')
    const pixels = Buffer.alloc(192 * 192 * 4, 255).toString('base64')
    for (const [path, body] of [
      ['branding', { revision: null, accent: '#116953', cardNote: 'Welcome', cardPhoto: true, pixels }],
      ['members/' + member.id + '/photo', { revision: null, pixels }],
    ] as const) {
      const response = await app.inject({ url: '/api/' + path, method: 'PATCH', cookies, payload: body })
      assert.equal(response.statusCode, 200, path)
    }
    await call('reports/leadership')
    const before = await call<Bootstrap>('bootstrap')
    const enrol = await call<{ secret: string; challenge: string }>('mfa', {
      action: 'start',
      currentPassword: password,
    })
    const { codes } = await call<{ codes: string[] }>('mfa', {
      action: 'confirm',
      challenge: enrol.challenge,
      code: totp(enrol.secret),
    })
    const secret = await readFile(issuerFile(file), 'utf8')
    return { dir, file, secret, before, password, cardPath, card, code: codes[0] }
  } finally {
    await app.close()
  }
}

function modifyFixture(file: string, sql: string) {
  const db = new DatabaseSync(file)
  try {
    db.exec(sql)
  } finally {
    db.close()
  }
}

test('migration preflight refuses live, wrong-issuer, unconfigured and incompatible SQLite files before PostgreSQL access', async (t) => {
  const { file, dir, secret } = await localChurch(t)
  const env = {
    GATHER_DATA_DIR: dir,
    QR_SECRET: secret,
    DATABASE_URL: 'postgresql://test:synthetic@db.invalid/unused',
  }
  await assert.rejects(migrateLocal({ ...env, DATABASE_URL: '' }), /DATABASE_URL/)
  await writeFile(file + '-wal', '')
  await assert.rejects(migrateLocal(env), /Stop the local server/)
  await rm(file + '-wal')
  const wrong = randomKey()
  const snapshot = await readFile(file)
  await chmod(dir, 0o500)
  try {
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/migrate-local.ts'], {
      env: { ...process.env, ...env, QR_SECRET: wrong },
      encoding: 'utf8',
    })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /QR_SECRET must match/)
    for (const value of [env.DATABASE_URL, secret, wrong, 'Sample Church'])
      assert(!(result.stderr + result.stdout).includes(value))
    assert.deepEqual(await readFile(file), snapshot)
    assert.deepEqual((await readdir(dir)).sort(), ['gather.sqlite', 'gather.sqlite.key'])
  } finally {
    await chmod(dir, 0o700)
  }
  modifyFixture(file, 'UPDATE accounts SET disabled=1')
  await assert.rejects(migrateLocal(env), /active system administrator/)
  modifyFixture(file, 'CREATE TABLE extra_data (id TEXT)')
  await assert.rejects(migrateLocal(env), /Unexpected source schema/)
})

const { TEST_DATABASE_URL, TEST_REDIS_URL } = process.env
test(
  'the transfer rolls back on invalid data, preserves local identity and cards, and refuses every subsequent transfer',
  {
    skip: !(TEST_DATABASE_URL && TEST_REDIS_URL) && 'Set isolated TEST_DATABASE_URL and TEST_REDIS_URL',
    timeout: 60000,
  },
  async (t) => {
    assert(TEST_DATABASE_URL && TEST_REDIS_URL)
    assert(TEST_DATABASE_URL !== process.env.DATABASE_URL && TEST_REDIS_URL !== process.env.REDIS_URL)
    const { file, dir, secret, before, password, cardPath, card, code } = await localChurch(t)
    const { Client } = await import('pg')
    const schema = 'transfer_test_' + randomUUID().replaceAll('-', '')
    const admin = new Client({ connectionString: TEST_DATABASE_URL, connectionTimeoutMillis: 5000 })
    await admin.connect()
    try {
      await admin.query('CREATE SCHEMA ' + schema)
    } catch (error) {
      await admin.end()
      throw error
    }
    const url = new URL(TEST_DATABASE_URL)
    url.searchParams.set('options', '-csearch_path=' + schema)
    const pg = new Client({ connectionString: url.href, connectionTimeoutMillis: 5000 })
    t.after(async () => {
      try {
        await pg.end()
        await admin.query('DROP SCHEMA ' + schema + ' CASCADE')
      } finally {
        await admin.end()
      }
    })
    await pg.connect()
    assert.equal((await pg.query('SELECT current_schema() AS name')).rows[0].name, schema)
    const env = { GATHER_DATA_DIR: dir, DATABASE_URL: url.href, QR_SECRET: secret }
    // SQLite supports wider integers. Force a real INSERT failure after several batches.
    modifyFixture(file, 'UPDATE attendance SET voided=2147483648')
    await assert.rejects(migrateLocal(env), { code: '22003' })
    assert.equal(
      (await pg.query('SELECT 1 FROM pg_tables WHERE schemaname=current_schema()')).rowCount,
      0,
    )
    modifyFixture(file, 'UPDATE attendance SET voided=0')
    const source = await readFile(file)
    await chmod(dir, 0o500)
    await migrateLocal(env)
    await assert.rejects(migrateLocal(env), /empty PostgreSQL schema/)
    assert.deepEqual(await readFile(file), source)
    await chmod(dir, 0o700)
    const local = new DatabaseSync(file, { readOnly: true })
    try {
      for (const table of [
        'members',
        'accounts',
        'schema_migrations',
        'org_units',
        'unit_history',
        'member_photos',
        'card_prints',
        'card_handoffs',
        'portal_requests',
        'milestones',
        'account_security',
        'checkin_stations',
        'leadership_reports',
        'attendance',
        'receipts',
        'audit',
      ]) {
        const query = 'SELECT * FROM ' + table + ' ORDER BY 1'
        const rows = local
          .prepare(query)
          .all()
          .map((row) => ({ ...row }))
        assert(rows.length > 0)
        assert.deepEqual((await pg.query(query)).rows, rows)
      }
      const revision = local.prepare("SELECT value FROM settings WHERE key_name='revision'").get()?.value
      assert.notEqual(
        (await pg.query("SELECT value FROM settings WHERE key_name='revision'")).rows[0].value,
        revision,
      )
    } finally {
      local.close()
    }
    const origin = 'https://church.example.invalid'
    const app = await createApp({
      env: { ...env, NODE_ENV: 'production', REDIS_URL: TEST_REDIS_URL, APP_ORIGIN: origin },
    })
    try {
      const login = await app.inject({
        method: 'POST',
        url: '/api/login',
        headers: { origin },
        payload: { username: 'owner', password, code },
      })
      assert.equal(login.statusCode, 200)
      const cookies = { [login.cookies[0].name]: login.cookies[0].value }
      const after = (await app.inject({ url: '/api/bootstrap', cookies })).json<Bootstrap>()
      assert.deepEqual(after.workspace, { ...before.workspace, mode: 'production' })
      assert.deepEqual(after.attendance, before.attendance)
      assert.deepEqual(after.branding, before.branding)
      assert.deepEqual(after.photoVersions, before.photoVersions)
      assert.deepEqual(after.cardPrints, before.cardPrints)
      assert.deepEqual(after.cardDistribution, before.cardDistribution)
      assert.equal(after.portalPending, 1)
      assert.deepEqual(after.memberAddedAt, before.memberAddedAt)
      assert.deepEqual(after.units, before.units)
      assert.deepEqual((await app.inject({ url: '/api/' + cardPath, cookies })).json(), card)
    } finally {
      await app.close()
    }
  },
)
