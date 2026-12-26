import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../server/app'
import { escalateDue } from '../server/care-workflows'
import { openDatabase, type Query } from '../server/database'
import { insertMember, lagosDay, rows, schema } from '../server/store'
import { task } from '../server/tasks'
import { dayOffset } from '../shared/analytics'
import { careNotifications, needsAcknowledgement } from '../shared/care'
import type { Audit, Bootstrap, Member, Task, User } from '../shared/types'

const care: User = { id: 'officer', name: 'Test Officer', role: 'care' }
const pastor: User = { id: 'supervisor', name: 'Test Pastor', role: 'pastor' }

test('a legacy follow-up escalates once at three days overdue and officer changes prompt fresh review', async (t) => {
  const db = await openDatabase(undefined, ':memory:')
  t.after(() => db.close())
  const write = <T>(run: (sql: Query) => Promise<T>) => db.transaction(run, true)
  const accounts = new Map([[care.id, care]])
  const check = (day: string) => write((sql) => escalateDue(sql, accounts, day))
  const read = () => db.transaction((sql) => rows<Task>(sql, 'SELECT data FROM tasks ORDER BY id'))
  const legacy: Task = {
    id: 'active',
    officer: care.id,
    memberId: 'CH-000001',
    reason: 'Private review',
    due: '2028-02-27',
    status: 'In progress',
    history: [],
  }
  await write(async (sql) => {
    await schema(sql)
    await insertMember(sql, 'test', {
      id: legacy.memberId,
      registrationType: 'Existing Member',
      registrationDate: '2028-02-01',
      firstName: 'Test',
      surname: 'Member',
      status: 'Active Member',
    })
    for (const item of [legacy, { ...legacy, id: 'closed', status: 'Completed' }])
      await sql.run('INSERT INTO tasks (id,member_id,data) VALUES (?,?,?)', [
        item.id,
        item.memberId,
        JSON.stringify(item),
      ])
  })
  assert.deepEqual(await check('2028-02-29'), [])
  const runs = await Promise.all([check('2028-03-01'), check('2028-03-01')])
  assert.equal(runs.flat().length, 1)
  const [escalated] = runs.flat()
  assert.equal(escalated.version, 1)
  assert.equal(escalated.escalation?.cause, 'Overdue')
  assert.equal(escalated.history[0].event, 'escalation')
  assert.equal(escalated.history[0].at, escalated.escalation?.at)
  assert(needsAcknowledgement(escalated))
  const all = await read()
  assert.deepEqual(careNotifications(all, '2028-03-01', true), {
    escalations: [escalated],
    reminders: [],
  })
  assert.deepEqual(careNotifications(all, '2028-03-01', false), {
    escalations: [],
    reminders: [escalated],
  })
  const acknowledged = await write((sql) =>
    task(
      sql,
      pastor,
      accounts,
      { version: 1, action: 'acknowledge', outcome: 'Private plan' },
      legacy.id,
    ),
  )
  assert.equal(needsAcknowledgement(acknowledged), false)
  assert.deepEqual(await check('2028-03-02'), [])
  assert.deepEqual((await read())[0], acknowledged)
  accounts.delete(care.id)
  const [unavailable] = await check('2028-03-02')
  assert.equal(unavailable.escalation?.cause, 'Officer unavailable')
  assert.equal(unavailable.version, 3)
  assert(needsAcknowledgement(unavailable))
  assert.deepEqual(await check('2028-03-03'), [])
  const replacement = { ...care, id: 'replacement' }
  accounts.set(replacement.id, replacement)
  const reassigned = await write((sql) =>
    task(sql, pastor, accounts, { version: 3, officer: replacement.id }, legacy.id),
  )
  assert.equal(reassigned.escalation, undefined)
  const [overdue] = await check('2028-03-03')
  assert.equal(overdue.escalation?.cause, 'Overdue')
  assert.equal(overdue.officer, replacement.id)
  assert.equal(overdue.version, 5)
  const [active, closed] = await read()
  assert.deepEqual(active, overdue)
  assert.deepEqual(closed, { ...legacy, id: 'closed', status: 'Completed' })
  const audit = await db.transaction((sql) => rows<Audit>(sql, 'SELECT data FROM audit'))
  assert.equal(audit.filter((row) => row.action === 'Follow-up escalated').length, 3)
  assert.equal(audit.length, 5)
  assert.doesNotMatch(JSON.stringify(audit), /Private/)
})

test('local care access ends at closure, and disabling an officer immediately escalates their open work', async (t) => {
  let setupCode = ''
  const app = await createApp({
    env: { NODE_ENV: 'test', GATHER_MODE: 'local' },
    sqlitePath: ':memory:',
    onSetup: (code) => {
      setupCode = code
    },
  })
  t.after(() => app.close())
  function client() {
    let session = ''
    async function request(
      method: 'GET' | 'POST' | 'PATCH',
      path: string,
      payload?: object,
      expected = 200,
    ) {
      const response = await app.inject({
        url: '/api/' + path,
        method,
        payload,
        cookies: session ? { gather_local: session } : {},
      })
      assert.equal(response.statusCode, expected, method + ' ' + path)
      session = response.cookies.find((c) => c.name === 'gather_local')?.value ?? session
      return response
    }
    return {
      bootstrap: async () => (await request('GET', 'bootstrap')).json<Bootstrap>(),
      request,
    }
  }
  const owner = client()
  await owner.request('POST', 'setup', {
    setupCode,
    id: 'owner',
    name: 'Test Owner',
    password: 'local owner password',
    churchName: 'Test Assembly',
  })
  async function login(user: User) {
    const password = 'temporary test phrase'
    await owner.request('POST', 'accounts', { ...user, password })
    const browser = client()
    await browser.request('POST', 'login', { username: user.id, password })
    await browser.request('POST', 'password', {
      currentPassword: password,
      password: 'updated test phrase',
    })
    return browser
  }
  const officer = await login(care)
  const supervisor = await login(pastor)
  const today = lagosDay()
  async function register(firstName: string, phone: string, contactConsent: boolean) {
    const reply = await owner.request('POST', 'members', {
      registrationType: 'Existing Member',
      registrationDate: today,
      status: 'Active Member',
      firstName,
      surname: 'Sample',
      phone,
      preferredChannel: 'WhatsApp',
      whatsapp: phone.replace(/^08/, '09'),
      email: firstName + '@example.invalid',
      consent: true,
      contactConsent,
      signature: firstName + ' Sample',
      signedDate: today,
    })
    return reply.json<Member>()
  }
  const active = await register('Active', '08000000001', true)
  const restricted = await register('Restricted', '08000000002', false)
  const unassigned = await register('Unassigned', '08000000003', true)
  const assign = (memberId: string, days: number) => ({
    memberId,
    due: dayOffset(today, days),
    reason: 'Private review',
    officer: care.id,
  })
  await officer.request('POST', 'tasks', assign(unassigned.id, 2), 403)
  const first = (await supervisor.request('POST', 'tasks', assign(active.id, -3))).json<Task>()
  const second = (await supervisor.request('POST', 'tasks', assign(restricted.id, 5))).json<Task>()
  assert.equal(first.escalation?.cause, 'Overdue')
  assert.equal(first.version, 2)
  assert.equal(second.escalation, undefined)
  const overview = await supervisor.bootstrap()
  assert.deepEqual(overview.contactEligibility, {
    [active.id]: true,
    [restricted.id]: false,
    [unassigned.id]: true,
  })
  assert(overview.members.every((m) => !m.phone && !m.email && !m.whatsapp && !m.contactConsent))
  const assigned = await officer.bootstrap()
  assert.deepEqual(assigned.contactEligibility, { [active.id]: true, [restricted.id]: false })
  assert.deepEqual(
    assigned.members.map((m) => m.id),
    [active.id, restricted.id],
  )
  assert.equal(assigned.members[0].phone, active.phone)
  assert.equal(assigned.members[0].email, active.email)
  assert.equal(assigned.members[0].whatsapp, active.whatsapp)
  assert(!assigned.members[1].phone && !assigned.members[1].email && !assigned.members[1].whatsapp)
  await officer.request('PATCH', 'tasks/' + second.id, { version: 1, result: 'Contacted' }, 400)
  await officer.request(
    'PATCH',
    'tasks/' + first.id,
    {
      version: first.version,
      action: 'acknowledge',
      outcome: 'Unauthorized',
    },
    403,
  )
  await officer.request('PATCH', 'tasks/' + first.id, {
    version: first.version,
    result: 'Contacted',
    status: 'Completed',
    outcome: 'Private update',
  })
  const closed = await officer.bootstrap()
  assert.equal(closed.contactEligibility?.[active.id], false)
  assert(closed.members.every((m) => !m.phone && !m.email && !m.whatsapp))
  await owner.request('PATCH', 'accounts/' + care.id, { disabled: true })
  await officer.request('GET', 'bootstrap', undefined, 401)
  const after = await supervisor.bootstrap()
  assert.deepEqual(after.officers, [])
  const pending = after.tasks.find((item) => item.id === second.id)!
  assert.equal(pending.escalation?.cause, 'Officer unavailable')
  assert.equal(pending.version, 2)
  assert.equal(after.tasks.find((item) => item.id === first.id)?.escalation, undefined)
  await supervisor.request('PATCH', 'tasks/' + second.id, { version: 1, outcome: 'Stale note' }, 409)
  await supervisor.request('PATCH', 'tasks/' + second.id, {
    version: 2,
    action: 'acknowledge',
    outcome: 'Private plan',
  })
  const replacement = {
    id: 'replacement',
    name: 'Replacement',
    role: 'care',
    password: 'temporary test phrase',
  }
  await owner.request('POST', 'accounts', replacement)
  const moved = (
    await supervisor.request('PATCH', 'tasks/' + second.id, {
      version: 3,
      officer: replacement.id,
    })
  ).json<Task>()
  assert.equal(moved.escalation, undefined)
  const current = async () => (await supervisor.bootstrap()).tasks.find((item) => item.id === second.id)!
  await owner.request('PATCH', 'accounts/' + replacement.id, { disabled: true })
  const flagged = await current()
  assert.equal(flagged.escalation?.cause, 'Officer unavailable')
  assert(needsAcknowledgement(flagged))
  assert.equal(flagged.version, 5)
  await supervisor.request('PATCH', 'tasks/' + second.id, {
    version: 5,
    action: 'acknowledge',
    outcome: 'Private plan',
  })
  await owner.request('PATCH', 'accounts/' + replacement.id, { disabled: false })
  const restored = await current()
  assert.equal(restored.officer, replacement.id)
  assert.equal(restored.escalation, undefined)
  assert.equal(restored.version, 7)
  assert.equal(restored.history.at(-1)?.event, 'update')
  await owner.request('PATCH', 'accounts/' + replacement.id, { disabled: true })
  const again = await current()
  assert.equal(again.version, 8)
  assert.equal(again.escalation?.cause, 'Officer unavailable')
  assert(needsAcknowledgement(again))
  const log = (await owner.bootstrap()).audit
  assert.equal(log.filter((entry) => entry.action === 'Follow-up escalated').length, 4)
  assert.doesNotMatch(JSON.stringify(log), /Private|Unauthorized|Stale note/)
})
