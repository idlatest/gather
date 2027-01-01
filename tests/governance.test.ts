import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createApp } from '../server/app'
import { lagosDay } from '../server/store'
import { digest } from '../server/identity'
import {
  limitations,
  type ActiveSession,
  type SecurityOverview,
  type AccessPolicy,
} from '../shared/governance'
import type { Member, Bootstrap, Task } from '../shared/types'

async function workspace(t: TestContext) {
  let setupCode = ''
  const app = await createApp({
    sqlitePath: ':memory:',
    env: { NODE_ENV: 'test', GATHER_MODE: 'local' },
    onSetup(value) {
      setupCode = value
    },
  })
  t.after(() => app.close())
  const password = randomUUID()
  const root = await app.inject({
    url: '/api/setup',
    method: 'POST',
    payload: { id: 'owner', password, setupCode, churchName: 'Gather test', name: 'Owner' },
  })
  assert.equal(root.statusCode, 200)
  function session(value: string) {
    async function call<T = unknown>(
      path: string,
      body?: object,
      status = 200,
      method: 'POST' | 'PATCH' | 'GET' = body ? 'POST' : 'GET',
    ) {
      const response = await app.inject({
        url: '/api/' + path,
        method,
        payload: body,
        cookies: { gather_local: value },
      })
      assert.equal(response.statusCode, status, path + ' ' + response.body.slice(0, 145))
      return response.json<T>()
    }
    return call
  }
  const system = session(root.cookies[0].value)
  async function staff(id: string, fields: object = {}) {
    const password = randomUUID()
    await system('accounts', { id, role: id, password, name: 'Test ' + id, ...fields })
    const login = await app.inject({
      url: '/api/login',
      method: 'POST',
      payload: { username: id, password },
    })
    assert.equal(login.statusCode, 200)
    const update = await app.inject({
      url: '/api/password',
      method: 'POST',
      payload: { currentPassword: password, password: randomUUID() },
      cookies: { gather_local: login.cookies[0].value },
    })
    assert.equal(update.statusCode, 200)
    return session(update.cookies[0].value)
  }
  async function member(firstName: string, dob?: string) {
    return system<Member>('members', {
      firstName,
      surname: 'Test',
      department: 'Music',
      status: 'Active Member',
      registrationType: 'Existing Member',
      signedDate: lagosDay(),
      registrationDate: lagosDay(),
      signature: firstName + ' Test',
      consent: true,
      contactConsent: true,
      dob,
    })
  }
  const policy = async () => {
    const { policy } = await system<SecurityOverview>('security')
    return policy
  }
  const restrict = async () =>
    system<AccessPolicy>(
      'security/policy',
      { ...(await policy()), restricted: Object.keys(limitations) },
      200,
      'PATCH',
    )
  return { app, password, system, staff, member, policy, restrict }
}

test('session inventory uses scoped identifiers, hides invalidated logins and revokes just one browser', async (t) => {
  const { app, password, system, staff } = await workspace(t)
  const admin = await staff('admin')
  await admin('security/sessions', undefined, 403)
  await admin('security', undefined, 403)
  const second = await app.inject({
    url: '/api/login',
    method: 'POST',
    headers: { 'user-agent': 'Mozilla/5.0 (Macintosh) Private-Device Safari/10.1' },
    payload: { username: 'owner', password },
  })
  const cookie = second.cookies[0].value
  const all = await system<ActiveSession[]>('security/sessions')
  assert.equal(all.length, 3)
  const target = all.find((s) => s.accountId === 'owner' && !s.current)!
  assert.equal(target.device, 'Safari · macOS')
  assert.equal(all[0].current, true)
  assert.ok(target.expiresAt > target.issuedAt!)
  for (const secret of ['Private-Device', 'revision', cookie, digest(cookie), password])
    assert.ok(!JSON.stringify(all).includes(secret))
  const path = 'security/sessions/' + target.id + '/revoke'
  await admin(path, {}, 403)
  await system('security/sessions/' + all[0].id + '/revoke', {}, 409)
  await system(path, {})
  await system(path, {}, 404)
  assert.equal(
    (await app.inject({ url: '/api/bootstrap', cookies: { gather_local: cookie } })).statusCode,
    401,
  )
  await admin('bootstrap')
  await system('accounts/admin', { disabled: true }, 200, 'PATCH')
  assert.equal((await system<ActiveSession[]>('security/sessions')).length, 1)
  const audit = (await system<Bootstrap>('bootstrap')).audit
  assert.ok(audit.some((row) => row.action === 'Session revoked' && row.detail === 'owner'))
})

test('storage review, account coverage, recovery checks and policy versions are validated and audited', async (t) => {
  const { system, staff, member } = await workspace(t)
  const admin = await staff('admin')
  await member('Samuel')
  await member('Jane', lagosDay())
  const summary = await system<SecurityOverview>('security')
  assert.equal(summary.ageUnknown, 1)
  assert.equal(summary.minors, 1)
  assert.equal(summary.systemMissingMfa, 1)
  assert.equal(summary.mfa, 0)
  assert.equal(summary.accounts, 2)
  assert.ok(summary.databaseBytes > 0)
  assert.deepEqual(summary.checks, [])
  const initial = summary.policy
  const edit = {
    ...initial,
    reviewDays: 15,
    auditDays: 730,
    restricted: ['reviews', 'messages', 'departure', 'merging', 'history'],
  }
  const policy = 'security/policy'
  await admin(policy, edit, 403, 'PATCH')
  await system(policy, { ...edit, reviewDays: 0 }, 400, 'PATCH')
  await system(policy, { ...edit, restricted: ['superuser'] }, 400, 'PATCH')
  await system(policy, { ...edit, delete: true }, 400, 'PATCH')
  await system(policy, edit, 200, 'PATCH')
  await system(policy, edit, 409, 'PATCH')
  await admin('portal/requests', undefined, 403)
  await admin('messages', {}, 403)
  await admin('attendance/import', {}, 403)
  await admin('members/CH-000001/merge', {}, 403)
  await admin('members/CH-000001/departure', {}, 403)
  assert.equal((await admin<Bootstrap>('bootstrap')).portalPending, undefined)
  const memberRecord = (await system<Bootstrap>('bootstrap')).members[0]
  const { id, qrHash, publicId, ...form } = memberRecord
  await admin('members/' + id, { ...form, status: 'Exited', reason: 'Move' }, 403, 'PATCH')
  const evidence = {
    kind: 'backup',
    checkedOn: lagosDay(),
    passed: true,
    reference: 'RUN-1',
    confirmed: true,
  }
  await admin('security/checks', evidence, 403)
  for (const change of [
    { confirmed: false },
    { checkedOn: '2999-01-01' },
    { reference: 'https://example.invalid/file' },
    { kind: 'other' },
  ])
    await system('security/checks', { ...evidence, ...change }, 400)
  await system('security/checks', evidence)
  await system('security/checks', { ...evidence, kind: 'restore', passed: false, reference: 'DR-002' })
  const after = await system<SecurityOverview>('security')
  assert.equal(after.policy.auditDays, 730)
  assert.equal(after.checks.length, 2)
  assert.equal(after.checks[0].by, 'owner')
  assert.equal(after.checks[0].passed, false)
  assert.equal(after.members, summary.members)
  assert.ok(after.audit > summary.audit)
  await system(policy, { ...after.policy, restricted: [] }, 200, 'PATCH')
  await admin('portal/requests')
})

test('safeguarding and role restrictions cover existing tasks, new assignments, bulk actions and self-service', async (t) => {
  const { system, staff, member, restrict } = await workspace(t)
  const minor = await member('Deborah', lagosDay())
  const missing = await member('Ashley')
  const adult = await member('Martin', '1980-01-01')
  const care = await staff('care')
  const pastor = await staff('pastor')
  const leader = await staff('leader', { unit: 'Music' })
  const self = await staff('member', { memberId: adult.id })
  const task = { officer: 'care', memberId: missing.id, due: lagosDay(), reason: 'Check in' }
  const original = await pastor<Task>('tasks', task)
  assert.equal((await care<Bootstrap>('bootstrap')).tasks.length, 1)
  assert.equal((await leader<Bootstrap>('bootstrap')).members.length, 3)
  await restrict()
  await pastor('tasks', task, 403)
  await pastor('tasks/batch', {}, 403)
  await pastor('tasks/' + original.id, {}, 403, 'PATCH')
  const data = await care<Bootstrap>('bootstrap')
  assert.deepEqual(data.tasks, [])
  assert.deepEqual(data.members, [])
  await care('tasks/' + original.id, { outcome: 'External action' }, 404, 'PATCH')
  await system('tasks', { ...task, memberId: minor.id }, 400)
  await system('tasks', { ...task, memberId: adult.id })
  assert.equal((await care<Bootstrap>('bootstrap')).members[0].id, adult.id)
  assert.deepEqual(
    (await leader<Bootstrap>('bootstrap')).members.map((row) => row.id),
    [adult.id],
  )
  assert.equal((await self<Bootstrap>('bootstrap')).directEditsDisabled, true)
  await self('members/' + adult.id, {}, 403, 'PATCH')
  await self('members/' + adult.id + '/photo', {}, 403, 'PATCH')
  await self('portal/requests', { kind: 'Profile correction', field: 'lga', value: 'Town' })
  assert.equal((await system<Bootstrap>('bootstrap')).portalPending, 1)
})
