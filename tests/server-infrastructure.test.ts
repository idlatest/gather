import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { openDatabase } from '../server/database'
import { dispatchMessages } from '../server/delivery'
import { scheduleMessages, previewMessages, listMessages, scheduledAt } from '../server/messages'
import type { HistoryResult } from '../shared/history-import'
import { createApp } from '../server/app'
import { lagosDay } from '../server/store'
import type { Bootstrap, Member, Service, SyncResult, Task } from '../shared/types'

const { TEST_DATABASE_URL, TEST_REDIS_URL } = process.env

// Requires *dedicated*, disposable test services. Do not reuse application URLs.
// No global Redis commands. PostgreSQL objects live only in a new random schema.
test(
  'PostgreSQL and Redis share sessions and enforce cross-instance check-in and follow-up uniqueness',
  {
    skip:
      !(TEST_DATABASE_URL && TEST_REDIS_URL) &&
      'Set TEST_DATABASE_URL and TEST_REDIS_URL for this isolated test',
    timeout: 60000,
  },
  async (t) => {
    assert.ok(TEST_DATABASE_URL && TEST_REDIS_URL)
    assert.notEqual(TEST_DATABASE_URL, process.env.DATABASE_URL)
    assert.notEqual(TEST_REDIS_URL, process.env.REDIS_URL)
    const { Client } = await import('pg')
    const schema = 'church_test_' + randomUUID().replaceAll('-', '')
    const admin = new Client({ connectionString: TEST_DATABASE_URL, connectionTimeoutMillis: 5000 })
    await admin.connect()
    try {
      await admin.query('CREATE SCHEMA ' + schema)
    } catch (error) {
      await admin.end()
      throw error
    }
    const apps: Awaited<ReturnType<typeof createApp>>[] = []
    t.after(async () => {
      try {
        await Promise.all(apps.map((app) => app.close()))
        await admin.query('DROP SCHEMA ' + schema + ' CASCADE')
      } finally {
        await admin.end()
      }
    })
    const url = new URL(TEST_DATABASE_URL)
    url.searchParams.set('options', '-csearch_path=' + schema)
    const scoped = new Client({ connectionString: url.href, connectionTimeoutMillis: 5000 })
    await scoped.connect()
    try {
      const { rows } = await scoped.query('SELECT current_schema() AS name')
      assert.equal(rows[0].name, schema, 'Refusing to run without a verified isolated search_path')
    } finally {
      await scoped.end()
    }

    const username = 'admin-' + randomUUID()
    const origin = 'https://' + randomUUID() + '.example.invalid'
    const password = randomUUID()
    const env = {
      NODE_ENV: 'production',
      DATABASE_URL: url.href,
      REDIS_URL: TEST_REDIS_URL,
      APP_ORIGIN: origin,
      QR_SECRET: randomUUID(),
      SETUP_CODE: randomUUID(),
    }
    const api = await createApp({ env })
    apps.push(api)
    const second = await createApp({ env })
    apps.push(second)
    const unauth = await api.inject({ url: '/api/bootstrap' })
    assert.equal(unauth.statusCode, 401)
    const setup = await api.inject({
      method: 'POST',
      url: '/api/setup',
      headers: { origin },
      payload: {
        id: username,
        name: 'Owner',
        churchName: 'Integration test',
        password,
        setupCode: env.SETUP_CODE,
      },
    })
    assert.equal(setup.statusCode, 200, setup.body.slice(0, 150))
    const login = await api.inject({
      method: 'POST',
      url: '/api/login',
      headers: { origin },
      payload: { username, password },
    })
    assert.equal(login.statusCode, 200)
    assert.ok(login.cookies[0]?.secure && login.cookies[0]?.httpOnly)
    const cookies = { [login.cookies[0]!.name]: login.cookies[0]!.value }
    const initial = await second.inject({ url: '/api/bootstrap', cookies })
    assert.equal(initial.statusCode, 200)
    assert.equal(initial.json<Bootstrap>().members.length, 0)
    async function post<T>(app: typeof api, path: string, payload: object) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/' + path,
        headers: { origin },
        cookies,
        payload,
      })
      assert.equal(res.statusCode, 200, res.body.slice(0, 120))
      return res.json<T>()
    }
    // Two independent cookies for one administrator, shared between instances.
    const listing = await second.inject({ url: '/api/security/sessions', cookies })
    assert.equal(listing.statusCode, 200)
    const inventory = listing.json<{ id: string; current: boolean }[]>()
    assert.equal(inventory.length, 2)
    assert.equal(inventory.filter((session) => session.current).length, 1)
    assert(!listing.body.includes(setup.cookies[0].value))
    const other = inventory.find((session) => !session.current)!
    await post(api, 'security/sessions/' + other.id + '/revoke', {})
    assert.equal(
      (
        await second.inject({
          url: '/api/bootstrap',
          cookies: { [setup.cookies[0].name]: setup.cookies[0].value },
        })
      ).statusCode,
      401,
    )
    const security = await api.inject({ url: '/api/security', cookies })
    assert.equal(security.statusCode, 200)
    assert(security.json().databaseBytes > 0)
    const member = await post<Member>(api, 'members', {
      firstName: 'Test',
      surname: 'Visitor',
      status: 'Visitor',
      registrationType: 'First-Time Visitor',
      registrationDate: lagosDay(),
      consent: true,
      contactConsent: true,
    })
    const event = await post<Service>(second, 'events', {
      date: lagosDay(),
      time: '08:00',
      name: 'Test service',
      type: 'Sunday',
    })
    const scans = await Promise.all(
      apps.map((app) =>
        post<{ results: SyncResult[] }>(app, 'sync', {
          userId: username,
          workspaceId: initial.json<Bootstrap>().workspace?.workspaceId,
          records: [
            {
              id: randomUUID(),
              memberId: member.id,
              eventId: event.id,
              method: 'Manual',
              station: 'Test',
              at: new Date().toISOString(),
            },
          ],
        }),
      ),
    )
    assert.deepEqual(scans.map((result) => result.results[0]?.status).sort(), ['accepted', 'duplicate'])
    const reports = await Promise.all(
      apps.map((app) => app.inject({ url: '/api/reports/leadership', cookies })),
    )
    for (const result of reports) assert.equal(result.statusCode, 200, result.body.slice(0, 100))
    assert.deepEqual(reports[0].json(), reports[1].json())
    assert.equal(reports[0].json().reports.length, 2)
    const { id, version } = reports[0].json().reports[0]
    const refreshes = await Promise.all(
      apps.map((app) =>
        app.inject({
          method: 'POST',
          url: '/api/reports/leadership/regenerate',
          headers: { origin },
          cookies,
          payload: { id, version },
        }),
      ),
    )
    assert.deepEqual(refreshes.map((r) => r.statusCode).sort(), [200, 409])
    await post(api, 'accounts', {
      id: 'officer',
      name: 'Test Officer',
      role: 'care',
      password: randomUUID(),
    })
    // Both replicas see the same visitor and the same unresolved escalation.
    // Concurrent requests must produce a single assignment and acknowledgement.
    await t.test('only one supervisor can claim each care transition', async () => {
      const requests = async (method: 'POST' | 'PATCH', path: string, payload: object) => {
        const responses = await Promise.all(
          apps.map((app) =>
            app.inject({
              method,
              url: '/api/tasks' + path,
              headers: { origin },
              cookies,
              payload,
            }),
          ),
        )
        assert.deepEqual(responses.map((r) => r.statusCode).sort(), [200, 409])
        return responses.find((r) => r.statusCode === 200)!.json<Task>()
      }
      const assigned = await requests('POST', '', {
        memberId: member.id,
        officer: 'officer',
        kind: 'Visitor welcome',
        due: lagosDay(Date.now() - 4 * 86400000),
        reason: 'Arrange welcome',
      })
      assert.equal(assigned.escalation?.cause, 'Overdue')
      const reviewed = await requests('PATCH', '/' + assigned.id, {
        action: 'acknowledge',
        version: assigned.version,
        outcome: 'Plan agreed',
      })
      assert.equal(reviewed.escalation?.acknowledgedBy, 'Owner')
      assert.deepEqual(
        reviewed.history.map((h) => h.event),
        ['escalation', 'acknowledgement'],
      )
      for (const app of apps) {
        const result = await app.inject({ url: '/api/bootstrap', cookies })
        assert.deepEqual(result.json<Bootstrap>().tasks, [reviewed])
      }
    })
    await t.test('replicas reconcile imports and claim each approved delivery once', async () => {
      const date = lagosDay(Date.now() - 86400000)
      const profile = await post<Member>(api, 'members', {
        firstName: 'Fictional',
        surname: 'Recipient',
        registrationDate: date,
        registrationType: 'Existing Member',
        status: 'Active Member',
        consent: true,
        contactConsent: true,
        signature: 'Fictional Recipient',
        signedDate: date,
        dob: '1991-05-05',
        email: 'synthetic@example.org',
        preferredChannel: 'Email',
      })
      const historical = await post<Service>(api, 'events', {
        date,
        time: '18:00',
        name: 'Test register',
        type: 'Special',
      })
      const request = {
        mode: 'commit',
        workspaceId: initial.json<Bootstrap>().workspace?.workspaceId,
        userId: username,
        items: [
          {
            row: 2,
            memberId: profile.id,
            version: profile.profileVersion ?? 0,
            eventId: historical.id,
            date,
            time: historical.time,
            service: historical.name,
            present: true,
          },
        ],
      }
      const results = await Promise.all(
        apps.map((app) => post<{ results: HistoryResult[] }>(app, 'attendance/import', request)),
      )
      assert.deepEqual(results.map((r) => r.results[0].status).sort(), ['Existing', 'Imported'])
      assert.equal(results[0].results[0].attendanceId, results[1].results[0].attendanceId)

      // No server has a gateway enabled. Only these two isolated workers get the injected transport.
      const workers = await Promise.all(apps.map(() => openDatabase(url.href, ':memory:')))
      const user = initial.json<Bootstrap>().user
      const config = {
        secret: env.QR_SECRET,
        gateway: { url: 'https://synthetic.invalid/messages', token: randomUUID() },
      }
      const draft = {
        kind: 'Announcement',
        text: 'Rehearsal.',
        date: lagosDay(Date.now() + 86400000),
        time: '09:00',
      } as const
      try {
        await workers[0].transaction(async (sql) => {
          const { ticket, recipients } = await previewMessages(sql, user, config, draft)
          assert.deepEqual(recipients, [{ id: profile.id, channel: 'Email' }])
          await scheduleMessages(sql, user, config, { draft, ticket, confirmed: true, live: true })
        }, true)
        let calls = 0
        await Promise.all(
          workers.map((db) =>
            dispatchMessages(db, config, scheduledAt(draft), async () => {
              calls++
              return new Response(null, { status: 202 })
            }),
          ),
        )
        assert.equal(calls, 1)
        const result = await workers[1].transaction((sql) => listMessages(sql, user, config))
        assert.equal(result.batches[0].counts.Accepted, 1)
      } finally {
        await Promise.all(workers.map((db) => db.close()))
      }
    })
    await post(second, 'logout', {})
    const denied = await api.inject({ url: '/api/bootstrap', cookies })
    assert.equal(denied.statusCode, 401)
  },
)
