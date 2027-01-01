import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import Fastify from 'fastify'
import { createApp } from '../server/app'
import { getAccount, accountSchema } from '../server/accounts'
import { openDatabase } from '../server/database'
import { sessions, verifyPassword } from '../server/identity'
import { portalRoutes } from '../server/portal'
import { insertMember, schema, RequestError } from '../server/store'
import type { Bootstrap, Member } from '../shared/types'
import type { PortalRequest } from '../shared/portal'

const password = 'long private passphrase'
async function activationFixture(t: TestContext) {
  const db = await openDatabase(undefined, ':memory:')
  const cache = await sessions()
  const app = Fastify()
  t.after(async () => {
    await app.close()
    await db.close()
    await cache.close()
  })
  const secret = 'test-secret'
  const sent: { text: string; channel: string; to: string }[] = []
  const gateway = { url: 'https://example.invalid/fixture', token: 'test' }
  portalRoutes(
    app,
    db,
    cache,
    'testing:',
    { secret, gateway },
    { GATHER_PORTAL_ACTIVATION: 'true' },
    false,
    async (_url, init) => {
      sent.push(JSON.parse(String(init!.body)))
      return Response.json({ ok: true })
    },
  )
  app.setErrorHandler((err, _, reply) =>
    reply.code(err instanceof RequestError ? err.code : 500).send({ error: 'unavailable' }),
  )
  const profile: Member = {
    id: 'CH-000001',
    firstName: 'Ada',
    surname: 'Test',
    registrationDate: '2026-01-01',
    status: 'Active Member',
    registrationType: 'Existing Member',
    phone: '08012345678',
    dob: '1990-01-01',
    preferredChannel: 'SMS',
    consent: true,
    contactConsent: true,
  }
  const member = await db.transaction(async (sql) => {
    await schema(sql)
    await accountSchema(sql)
    return insertMember(sql, secret, profile)
  }, true)
  const begin = async (phone = '+2348012345678') => {
    const reply = await app.inject({
      url: '/api/portal/code',
      method: 'POST',
      payload: { number: member.publicId, phone },
    })
    assert.equal(reply.statusCode, 200)
    assert.deepEqual(Object.keys(reply.json()), ['token'])
    return reply.json().token as string
  }
  const finish = (token: string, code: string) =>
    app.inject({ url: '/api/portal/activate', method: 'POST', payload: { token, code, password } })
  const update = async (change: Partial<Member>) =>
    db.transaction(
      (sql) =>
        sql.run('UPDATE members SET data=? WHERE id=?', [
          JSON.stringify({ ...member, ...change }),
          member.id,
        ]),
      true,
    )
  return { db, member, begin, finish, update, sent }
}

test('activation links only the existing profile and allows one use of a private phone code', async (t) => {
  const { db, member, begin, finish, sent } = await activationFixture(t)
  await begin('08055555555')
  assert.equal(sent.length, 0)
  const token = await begin()
  const other = await begin()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].channel, 'SMS')
  assert.equal(sent[0].to, member.phone)
  const code = sent[0].text.match(/\d{6}/)![0]
  assert.equal((await finish(other, code)).statusCode, 400)
  const replies = await Promise.all([finish(token, code), finish(token, code)])
  assert.deepEqual(replies.map((r) => r.statusCode).sort(), [200, 400])
  const account = await db.transaction((sql) => getAccount(sql, member.publicId!))
  assert.equal(account?.account.memberId, member.id)
  assert.equal(account?.account.role, 'member')
  assert.equal(account?.account.mustChangePassword, false)
  assert.ok(await verifyPassword(password, account!.passwordHash))
  const audit = await db.transaction((sql) => sql.all('SELECT data FROM audit'))
  assert.doesNotMatch(JSON.stringify(audit), /08012345678|passphrase/)
})

test('activation refuses stale, unverified, shared and expired or exhausted challenges', async (t) => {
  const { db, member, begin, finish, sent, update } = await activationFixture(t)
  await update({ dob: undefined })
  await begin()
  await update({ contactConsent: false })
  await begin()
  await update({ dob: '2020-01-01' })
  await begin()
  await update({})
  const second = await db.transaction(
    (sql) =>
      insertMember(sql, 'secret', {
        ...member,
        id: 'another',
        phone: undefined,
        altPhone: '+2348012345678',
      }),
    true,
  )
  await begin()
  assert.equal(sent.length, 0)
  await db.transaction((sql) => sql.run('DELETE FROM members WHERE id=?', [second.id]), true)
  const now = Date.now()
  let time = now
  t.mock.method(Date, 'now', () => time)
  const token = await begin()
  const code = sent[0].text.match(/\d{6}/)![0]
  for (let n = 0; n < 5; n++)
    assert.equal((await finish(token, code === '000000' ? '111111' : '000000')).statusCode, 400)
  assert.equal((await finish(token, code)).statusCode, 400)
  time += 91000
  const stale = await begin()
  await update({ profileVersion: 2 })
  assert.equal((await finish(stale, sent[1].text.match(/\d{6}/)![0])).statusCode, 400)
  time += 91000
  const expired = await begin()
  time += 301000
  assert.equal((await finish(expired, sent[2].text.match(/\d{6}/)![0])).statusCode, 400)
  assert.equal(await db.transaction((sql) => getAccount(sql, member.publicId!)), undefined)
})

test('public membership submissions require opt-in, declaration and independent admin approval', async (t) => {
  let setupCode = ''
  const app = await createApp({
    sqlitePath: ':memory:',
    env: { NODE_ENV: 'test', GATHER_MODE: 'local', GATHER_PORTAL_REGISTRATION: 'true' },
    onSetup: (value) => {
      setupCode = value
    },
  })
  t.after(() => app.close())
  const root = await app.inject({
    url: '/api/setup',
    method: 'POST',
    payload: { setupCode, name: 'Owner', churchName: 'Fictional', id: 'owner', password },
  })
  assert.equal(root.statusCode, 200)
  const cookies = Object.fromEntries(root.cookies.map((c) => [c.name, c.value]))
  const entry = await app.inject({ url: '/member' })
  assert.equal(entry.headers.location, '/#member')
  assert.deepEqual((await app.inject({ url: '/api/portal/options' })).json(), {
    activation: false,
    registration: true,
  })
  const registration = {
    firstName: 'Joseph',
    surname: 'Test',
    phone: '08088888888',
    signature: 'Joseph Test',
    adult: true,
    consent: true,
  }
  const url = '/api/portal/register'
  assert.equal(
    (await app.inject({ url, method: 'POST', payload: { ...registration, adult: false } })).statusCode,
    400,
  )
  assert.equal(
    (await app.inject({ url, method: 'POST', payload: { ...registration, role: 'admin' } })).statusCode,
    400,
  )
  assert.deepEqual((await app.inject({ url, method: 'POST', payload: registration })).json(), {
    received: true,
  })
  assert.equal((await app.inject({ url: '/api/portal/requests' })).statusCode, 401)
  const snapshot = async () => (await app.inject({ url: '/api/bootstrap', cookies })).json<Bootstrap>()
  assert.equal((await snapshot()).members.length, 0)
  assert.equal((await snapshot()).portalPending, 1)
  const [item] = (await app.inject({ url: '/api/portal/requests', cookies })).json<PortalRequest[]>()
  const decide = (verified: boolean) =>
    app.inject({
      url: '/api/portal/requests/' + item.id + '/decision',
      method: 'POST',
      cookies,
      payload: { approve: true, verified },
    })
  assert.equal((await decide(false)).statusCode, 400)
  assert.equal((await decide(true)).statusCode, 200)
  assert.equal((await decide(true)).statusCode, 409)
  const people = (await snapshot()).members
  assert.equal(people.length, 1)
  assert.equal((await snapshot()).portalPending, 0)
  assert.equal(people[0].status, 'New Member')
  assert.equal(people[0].contactConsent, false)
  assert.ok(people[0].publicId)
  assert.deepEqual((await app.inject({ url: '/api/portal/requests', cookies })).json(), [])
})

test('member requests are scoped, corrections wait for approval and a stale lost-card request cannot rotate a new card', async (t) => {
  const app = await createApp({
    sqlitePath: ':memory:',
    env: {
      NODE_ENV: 'test',
      GATHER_MODE: 'demo',
      GATHER_PORTAL_REGISTRATION: 'true',
      GATHER_PORTAL_ACTIVATION: 'true',
    },
  })
  t.after(() => app.close())
  const login = async (username: string) => {
    const reply = await app.inject({
      url: '/api/login',
      method: 'POST',
      payload: { username, password: 'demo-church' },
    })
    const cookies = { church_session: reply.cookies[0].value }
    return async (path: string, payload?: object, code = 200) => {
      const result = await app.inject({
        url: '/api/' + path,
        method: payload ? 'POST' : 'GET',
        cookies,
        payload,
      })
      assert.equal(result.statusCode, code, result.body.slice(0, 105))
      return result.json()
    }
  }
  const self = await login('member')
  const admin = await login('admin')
  const other = await login('leader')
  assert.deepEqual(await self('portal/options'), { activation: false, registration: false })
  await self('portal/register', {}, 403)
  await self('portal/code', {}, 403)
  await other('portal/requests', undefined, 403)
  const data: Bootstrap = await self('bootstrap')
  const me = data.members[0]
  const existing = data.attendance[0]
  const correction = {
    action: 'remove',
    memberId: me.id,
    eventId: existing.eventId,
    attendanceId: existing.id,
    reason: 'Check attendance',
  }
  await self('corrections', { ...correction, memberId: 'CH-000002' }, 403)
  await self('corrections', correction)
  assert.equal((await self('bootstrap')).attendance.length, data.attendance.length)
  assert.ok(
    (await admin('bootstrap')).correctionRequests.some(
      (r: { memberId: string }) => r.memberId === me.id,
    ),
  )
  await self(
    'portal/requests',
    { kind: 'Profile correction', field: 'status', value: 'Active Member' },
    400,
  )
  for (const [field, value] of [
    ['phone', 'invalid'],
    ['email', 'wrong'],
    ['dob', '2100-01-01'],
  ])
    await self('portal/requests', { kind: 'Profile correction', field, value }, 400)
  await self('portal/requests', { kind: 'Pastoral contact', memberId: 'CH-000002' }, 400)
  await self('portal/requests', { kind: 'Lost card' })
  await self('portal/requests', { kind: 'Lost card' }, 409)
  const [pending] = await admin('portal/requests')
  assert.equal('cardRevision' in pending, false)
  const decision = 'portal/requests/' + pending.id + '/decision'
  const review = { verified: true, approve: true }
  await self(decision, review, 403)
  await admin('members/' + me.id + '/reissue', {})
  await admin(decision, review, 409)
  await admin(decision, { approve: false, verified: false })
  assert.equal((await self('portal/requests'))[0].status, 'Declined')
  await self('portal/requests', { kind: 'Lost card' })
  const active = (await admin('portal/requests'))[0]
  const before = (await self('members/' + me.id + '/card')).token
  await admin('portal/requests/' + active.id + '/decision', review)
  assert.notEqual((await self('members/' + me.id + '/card')).token, before)
})
