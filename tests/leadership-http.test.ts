import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createApp } from '../server/app'
import { lagosDay } from '../server/store'
import { dayOffset } from '../shared/analytics'
import type { GeneratedReport, SavedReport } from '../shared/leadership'
import type { Bootstrap, Member, Role, Service, SyncResult } from '../shared/types'

const reports = '/api/reports/leadership'
const range = reports + '/range'
const regenerate = reports + '/regenerate'
const bootstrap = '/api/bootstrap'
type Archive = { reports: SavedReport[] }

function aggregatesOnly(response: string) {
  assert.doesNotMatch(
    response,
    /CH-\d+|@example\.invalid|PrivateArrival|ConfidentialStation|PrivateService|Emmanuel Sunday|Welcome call/,
  )
  assert.doesNotMatch(
    response,
    /"(?:firstName|surname|memberId|phone|email|qrHash|profileVersion|officer|reason|history|contactConsent|priorVisitorRegistrations|at|station|signature|dob|address|unit|household|department|audit)"\s*:/,
  )
}

test('leadership HTTP access, scoped visitor conversions and refreshed reports survive a restart', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'gather-leadership-'))
  const start = () =>
    createApp({
      sqlitePath: join(dir, 'synthetic.sqlite'),
      env: { NODE_ENV: 'test', GATHER_MODE: 'demo' },
    })
  let app = await start()
  t.after(async () => {
    await app.close()
    await rm(dir, { recursive: true, force: true })
  })
  async function login(username: Role) {
    const res = await app.inject({
      url: '/api/login',
      method: 'POST',
      payload: { username, password: 'demo-church' },
    })
    assert.equal(res.statusCode, 200)
    assert.equal(res.json().user.role, username)
    const cookies = { church_session: res.cookies[0].value }
    return async (url: string, payload?: object, status = 200) => {
      const result = await app.inject({
        url,
        method: !payload ? 'GET' : url.startsWith('/api/members/') ? 'PATCH' : 'POST',
        cookies,
        payload,
      })
      assert.equal(result.statusCode, status, username + ' ' + url + ' ' + result.body.slice(0, 100))
      assert.match(String(result.headers['cache-control']), /no-store/)
      return result
    }
  }
  assert.equal((await app.inject({ url: reports })).statusCode, 401)
  assert.equal((await app.inject({ url: range })).statusCode, 401)
  assert.equal((await app.inject({ url: regenerate, method: 'POST', payload: {} })).statusCode, 401)
  const admin = await login('admin')
  const system = await login('system')
  const pastor = await login('pastor')
  const leader = await login('leader')
  const officer = await login('attendance')
  const care = await login('care')
  const member = await login('member')

  await t.test(
    'only leaders with church-wide oversight can read a report and only admins can refresh one',
    async () => {
      const before = await admin(bootstrap)
      const initial = await admin(reports)
      aggregatesOnly(initial.body)
      const { reports: items } = initial.json<Archive>()
      assert.deepEqual(items.map((item) => item.report.period.kind).sort(), ['monthly', 'weekly'])
      assert(items.every((item) => item.version === 1))
      const body = { id: items[0].id, version: 1 }
      for (const read of [system, pastor]) assert.deepEqual((await read(reports)).json(), initial.json())
      for (const read of [leader, officer, care, member]) {
        const denied = await read(reports, undefined, 403)
        assert(!('reports' in denied.json()))
        await read(regenerate, body, 403)
      }
      await pastor(regenerate, body, 403)
      const after = await admin(bootstrap)
      assert(before.headers.etag)
      assert.equal(after.headers.etag, before.headers.etag)
      assert(!('reports' in after.json()))
    },
  )

  const original = (await admin(reports))
    .json<Archive>()
    .reports.find((item) => item.report.period.kind === 'weekly')!
  const visit = dayOffset(original.report.period.end, -45)
  const joined = original.report.period.start
  const query = range + '?start=' + joined + '&end=' + original.report.period.end
  await t.test(
    'custom dates require leadership access, valid Lagos dates and a complete range',
    async () => {
      for (const read of [leader, officer, care, member]) await read(query, undefined, 403)
      const today = lagosDay()
      for (const params of [
        '',
        'start=' + today,
        'start=2024-02-30&end=2024-03-01',
        'start=2024-03-01&end=2024-02-29',
        'start=0001-01-01&end=' + today,
        'start=' + today + '&end=' + dayOffset(today, 1),
        'start=' + today + '&end=' + today + '&memberId=unknown',
      ])
        await admin(range + '?' + params, undefined, 400)

      const current = await pastor(range + '?start=' + today + '&end=' + today)
      assert.deepEqual(current.json<GeneratedReport>().report.period, {
        kind: 'custom',
        start: today,
        end: today,
      })
      for (const read of [admin, system, pastor]) {
        const response = await read(query)
        aggregatesOnly(response.body)
        const result = response.json<GeneratedReport>()
        assert.deepEqual(Object.keys(result).sort(), ['generatedAt', 'report'])
        assert.deepEqual(result.report.current, original.report.current)
        assert.deepEqual(result.report.prior, original.report.prior)
      }
      assert.equal((await admin(reports)).json<Archive>().reports.length, 2)
    },
  )
  const originals: Record<string, string> = {}
  await t.test(
    'original first-visit dates survive conversion within the requesting role’s scope',
    async () => {
      for (const department of ['Choir', 'Media']) {
        const registration = {
          firstName: 'PrivateArrival',
          surname: department + 'Example',
          department,
          consent: true,
          registrationDate: visit,
          registrationType: 'First-Time Visitor',
          status: 'Visitor',
        }
        const created = (await admin('/api/members', registration)).json<Member>()
        assert.equal(created.status, 'Visitor')
        const converted = (
          await admin('/api/members/' + created.id, {
            ...registration,
            registrationType: 'New Member',
            registrationDate: joined,
            status: 'New Member',
            signature: 'PrivateArrival',
            signedDate: joined,
            reason: 'Submitted member declaration',
            profileVersion: created.profileVersion,
          })
        ).json<Member>()
        assert.equal(converted.id, created.id)
        assert.equal(converted.status, 'New Member')
        assert.equal(converted.registrationDate, joined)
        originals[created.id] = visit
      }
      const [choir, media] = Object.keys(originals)
      for (const read of [admin, system, pastor]) {
        const data = (await read(bootstrap)).json<Bootstrap>()
        assert.deepEqual(data.priorVisitorRegistrations, originals)
        assert.equal(data.members.find((m) => m.id === choir)?.registrationDate, joined)
      }
      const scoped = (await leader(bootstrap)).json<Bootstrap>()
      assert.deepEqual(scoped.priorVisitorRegistrations, { [choir]: visit })
      assert(!scoped.members.some((m) => m.id === media))
      for (const read of [officer, care, member])
        assert(!('priorVisitorRegistrations' in (await read(bootstrap)).json()))
    },
  )

  await t.test(
    'late check-ins enter a new aggregate version without overwriting the visitor return window',
    async () => {
      const memberId = Object.keys(originals)[0]
      for (const date of [visit, dayOffset(visit, 7), joined]) {
        const service = (
          await admin('/api/events', { name: 'PrivateService', date, type: 'Special', time: '12:00' })
        ).json<Service>()
        const response = await officer('/api/sync', {
          userId: 'attendance',
          records: [
            {
              id: randomUUID(),
              memberId,
              eventId: service.id,
              at: date + 'T11:05:00Z',
              station: 'ConfidentialStation',
              method: 'Manual',
            },
          ],
        })
        assert.equal(response.json<{ results: SyncResult[] }>().results[0].status, 'accepted')
      }
      assert.deepEqual(
        (await admin(reports)).json<Archive>().reports.find((item) => item.id === original.id),
        original,
      )
      const custom = await pastor(query)
      aggregatesOnly(custom.body)
      assert.equal(
        custom.json<GeneratedReport>().report.current.checkIns,
        original.report.current.checkIns + 1,
      )
      const body = { id: original.id, version: original.version }
      const response = await admin(regenerate, body)
      aggregatesOnly(response.body)
      const updated = response.json<SavedReport>()
      assert.equal(updated.id, original.id)
      assert.equal(updated.version, 2)
      assert.equal(updated.report.current.checkIns, original.report.current.checkIns + 1)
      assert.equal(updated.report.current.newMembers, original.report.current.newMembers + 2)
      assert.equal(
        updated.report.retention.visitors.retained,
        original.report.retention.visitors.retained + 1,
      )
      await system(regenerate, body, 409)
      const latest = (await pastor(reports)).json<Archive>().reports
      assert.deepEqual(
        latest.filter((item) => item.id === original.id),
        [updated],
      )
    },
  )

  await t.test(
    'server restart keeps regenerated aggregates and the original visitor dates',
    async () => {
      const archived = (await pastor(reports)).json<Archive>()
      await app.close()
      app = await start()
      await pastor(reports, undefined, 401)
      const fresh = await login('pastor')
      const restored = await fresh(reports)
      aggregatesOnly(restored.body)
      assert.deepEqual(restored.json(), archived)
      assert.deepEqual((await fresh(bootstrap)).json<Bootstrap>().priorVisitorRegistrations, originals)
    },
  )
})
