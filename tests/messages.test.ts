import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { accountSchema } from '../server/accounts'
import { configuration } from '../server/config'
import { openDatabase } from '../server/database'
import { dispatchMessages } from '../server/delivery'
import {
  cancelMessages,
  listMessages,
  messageConfig,
  messageIssues,
  messageReceipt,
  decideMessage,
  messageSchema,
  previewMessages,
  scheduleMessages,
  type MessageConfig,
} from '../server/messages'
import { insertMember, memberId, schema } from '../server/store'
import type { MessageDraft } from '../shared/messages'
import type { Member, Service, User } from '../shared/types'

const admin: User = { id: 'approver', name: 'Example Admin', role: 'admin' }
const officer: User = { id: 'officer', name: 'Example Officer', role: 'attendance' }
const offline = { secret: 'synthetic-secret-'.repeat(3) }
const gateway = { url: 'https://gateway.invalid/messages', token: 'synthetic-bearer-'.repeat(3) }
const live = { ...offline, gateway }
const draft: MessageDraft = {
  kind: 'Announcement',
  text: 'Choir practice is on Friday.',
  date: '2031-02-28',
  time: '10:00',
}
const due = Date.parse('2031-02-28T09:00:00Z') // 10:00 WAT
const now = due - 3600000

async function fixture(t: TestContext, profiles: Partial<Member>[] = [{}]) {
  const db = await openDatabase(undefined, ':memory:')
  t.after(() => db.close())
  const people = profiles.map((profile, index): Member => ({
    id: memberId(index + 1),
    firstName: 'Example',
    surname: 'Person',
    registrationDate: '2024-01-01',
    registrationType: 'Existing Member',
    status: 'Active Member',
    department: 'Choir',
    dob: '1990-02-28',
    email: 'person' + (index + 1) + '@example.org',
    preferredChannel: 'Email',
    consent: true,
    contactConsent: true,
    ...profile,
  }))
  await db.transaction(async (sql) => {
    await schema(sql)
    await accountSchema(sql)
    await messageSchema(sql)
    await sql.run(
      'INSERT INTO accounts (id,name,role,disabled,must_change,password_hash,revision) VALUES (?,?,?,0,0,?,?)',
      [admin.id, admin.name, admin.role, 'unused', '1'],
    )
    for (const m of people) await insertMember(sql, live.secret, m)
  }, true)
  const edit = (index: number, patch: Partial<Member>) => {
    const member = Object.assign(people[index], patch)
    return db.transaction(
      (sql) => sql.run('UPDATE members SET data=? WHERE id=?', [JSON.stringify(member), member.id]),
      true,
    )
  }
  const preview = (message: MessageDraft = draft, config: MessageConfig = live) =>
    db.transaction((sql) => previewMessages(sql, admin, config, message, now))
  const approve = async (message: MessageDraft = draft, config: MessageConfig = live) => {
    const { ticket } = await preview(message, config)
    return { draft: message, ticket, confirmed: true, live: !!config.gateway }
  }
  const schedule = (request: unknown, config: MessageConfig = live, user = admin) =>
    db.transaction((sql) => scheduleMessages(sql, user, config, request, now), true)
  const list = (config: MessageConfig = live) =>
    db.transaction((sql) => listMessages(sql, admin, config))
  const cancel = (id: string, user = admin) =>
    db.transaction((sql) => cancelMessages(sql, user, id), true)
  const calls: {
    url: string
    init: RequestInit
    body: { id: string; to: string; channel: string; text: string }
  }[] = []
  // Every dispatch uses this fake transport, including the negative cases.
  const send = (at = due, config: MessageConfig = live, respond = (to: string) => 202) =>
    dispatchMessages(db, config, at, async (url, init = {}) => {
      const body = JSON.parse(String(init.body))
      calls.push({ url: String(url), init, body })
      return new Response(null, { status: respond(body.to) })
    })
  return { db, people, edit, preview, approve, schedule, list, cancel, calls, send }
}

test('live gateway requires production and separate HTTPS credentials', () => {
  const settings = { GATHER_MESSAGE_URL: gateway.url, GATHER_MESSAGE_TOKEN: gateway.token }
  const config = configuration(
    {
      GATHER_MODE: 'production',
      QR_SECRET: live.secret,
      APP_ORIGIN: 'https://example.org',
      DATABASE_URL: 'unused',
      REDIS_URL: 'unused',
    },
    ':memory:',
  )
  assert.deepEqual(messageConfig(config, {}), offline)
  assert.deepEqual(messageConfig(config, settings), live)
  assert.throws(() => messageConfig(configuration({ GATHER_MODE: 'local' }, ':memory:'), settings))
  for (const url of [
    'http://gateway.invalid',
    'https://user@host.invalid',
    'https://host.invalid/?key=test',
    'https://host.invalid/#token',
  ])
    assert.throws(() => messageConfig(config, { ...settings, GATHER_MESSAGE_URL: url }))
  for (const token of ['', 'short', config.secret, 'not valid '.repeat(5)])
    assert.throws(() => messageConfig(config, { ...settings, GATHER_MESSAGE_TOKEN: token }))
})

test('preview counts eligible channels, adults, permissions and ambiguous destinations without exposing contact details', async (t) => {
  const f = await fixture(t, [
    { dob: '2013-02-28' },
    { preferredChannel: 'SMS', phone: '08000000001' },
    { preferredChannel: 'WhatsApp', whatsapp: '+2348000000002' },
    { dob: '2013-03-01' },
    { dob: undefined },
    { consent: false },
    { contactConsent: false },
    { status: 'Visitor' },
    { status: 'On Leave' },
    { status: 'Exited' },
    { status: 'Transferred' },
    { preferredChannel: 'Phone Call' },
    { preferredChannel: 'WhatsApp', phone: '08000000003' },
    { preferredChannel: 'SMS', phone: '08000000004' },
    { department: 'Other', contactConsent: false, altPhone: '+234 800 000 0004' },
    { email: 'shared@example.org' },
    { department: 'Other', email: 'SHARED@example.org' },
  ])
  const result = await f.preview({ ...draft, department: 'Choir' })
  assert.deepEqual(result.audience, {
    total: 3,
    channels: { Email: 1, SMS: 1, WhatsApp: 1 },
    excluded: {
      'No permission': 2,
      'Age unverified or under 18': 2,
      'Inactive or visitor': 4,
      'Missing preferred destination': 2,
      'Shared destination': 2,
    },
  })
  assert.deepEqual(
    result.recipients,
    ['Email', 'SMS', 'WhatsApp'].map((channel, i) => ({ id: memberId(i + 1), channel })),
  )
  assert.doesNotMatch(JSON.stringify(result), /@example|0800000|Bearer|synthetic/)
  assert.deepEqual((await f.list()).batches, [])
  assert.equal(f.calls.length, 0)
})

test('birthday preview handles leap day, limits to the selected unit and blocks empty audiences', async (t) => {
  const f = await fixture(t, [{ dob: '2000-02-29' }, { dob: '1990-03-01' }, { department: 'Other' }])
  const birthday: MessageDraft = { ...draft, kind: 'Birthday', department: 'Choir' }
  assert.deepEqual((await f.preview(birthday)).recipients, [{ id: memberId(1), channel: 'Email' }])
  await assert.rejects(f.schedule(await f.approve({ ...birthday, department: 'Empty' })), /No eligible/)
  for (const invalid of [
    { time: '09:00' },
    { time: '24:00' },
    { date: '2031-02-29' },
    { date: '2031-06-01' },
    { text: ' ' },
    { serviceId: 'extra' },
  ])
    await assert.rejects(f.preview({ ...draft, ...invalid }))
})

test('approval is explicit, admin-only and bound to the preview, author, gateway and current audience', async (t) => {
  const f = await fixture(t)
  const approved = await f.approve()
  await assert.rejects(
    f.db.transaction((sql) => previewMessages(sql, officer, live, draft, now)),
    { code: 403 },
  )
  await assert.rejects(
    f.db.transaction((sql) => listMessages(sql, officer, live)),
    { code: 403 },
  )
  await assert.rejects(f.schedule(approved, live, officer), { code: 403 })
  await assert.rejects(f.schedule({ ...approved, confirmed: false }))
  await assert.rejects(f.schedule({ ...approved, draft: { ...draft, text: 'Changed' } }), { code: 409 })
  await assert.rejects(f.schedule(approved, live, { ...admin, id: 'second' }), { code: 409 })
  await assert.rejects(
    f.schedule(approved, { ...live, gateway: { ...gateway, url: 'https://other.invalid' } }),
    { code: 409 },
  )
  await f.edit(0, { profileVersion: 2 })
  await assert.rejects(f.schedule(approved), { code: 409 })
  assert.deepEqual((await f.list()).batches, [])
  const fresh = await f.approve()
  await f.schedule(fresh)
  await assert.rejects(f.schedule(fresh), { code: 409 })
  assert.equal((await f.list()).batches[0].counts.Waiting, 1)
})

test('rehearsal without a gateway refuses live delivery and never queues a target', async (t) => {
  const f = await fixture(t)
  const request = await f.approve(draft, offline)
  assert.equal((await f.preview(draft, offline)).live, false)
  await assert.rejects(f.schedule({ ...request, live: true }, offline), { code: 403 })
  await f.schedule(request, offline)
  const { enabled, batches } = await f.list(offline)
  assert.equal(enabled, false)
  assert.equal(batches[0].live, false)
  assert.equal(batches[0].counts.Waiting, 0)
  await f.send(due, offline)
  await f.send()
  assert.equal(f.calls.length, 0)
})

test('cancellation affects only waiting targets and logs the decision without recording destinations', async (t) => {
  const f = await fixture(t, [{}, {}])
  const { id } = await f.schedule(await f.approve())
  await assert.rejects(f.cancel(id, officer), { code: 403 })
  assert.deepEqual(await f.cancel(id), { cancelled: 2 })
  await assert.rejects(f.cancel(id), { code: 409 })
  await f.send()
  assert.equal(f.calls.length, 0)
  assert.equal((await f.list()).batches[0].counts.Cancelled, 2)
  const logs = await f.db.transaction((sql) => sql.all('SELECT data FROM audit'))
  assert.match(JSON.stringify(logs), /Message scheduled/)
  assert.match(JSON.stringify(logs), /Scheduled message cancelled/)
  assert.doesNotMatch(JSON.stringify(logs), /@example|synthetic|Choir practice/)
})

test('concurrent workers respect the Lagos schedule, claim each target once and send only the approved payload', async (t) => {
  const f = await fixture(
    t,
    Array.from({ length: 16 }, () => ({})),
  )
  const { id } = await f.schedule(await f.approve())
  await f.send(due - 1)
  await f.send(due, offline)
  assert.equal(f.calls.length, 0)
  await Promise.all([f.send(), f.send(), f.send()])
  await f.send()
  assert.equal(f.calls.length, 16)
  assert.equal(new Set(f.calls.map((c) => c.body.id)).size, 16)
  assert.deepEqual(new Set(f.calls.map((c) => c.body.to)), new Set(f.people.map((m) => m.email)))
  for (const { url, init, body } of f.calls) {
    const headers = new Headers(init.headers)
    assert.equal(url, gateway.url)
    assert.equal(init.method, 'POST')
    assert.equal(init.redirect, 'error')
    assert.equal(headers.get('authorization'), 'Bearer ' + gateway.token)
    assert.equal(headers.get('idempotency-key'), body.id)
    assert.deepEqual(body, { id: body.id, to: body.to, text: draft.text, channel: 'Email' })
  }
  const status = await f.list()
  assert.equal(status.batches[0].counts.Accepted, 16)
  assert.doesNotMatch(JSON.stringify(status), /@example|synthetic|actorId|gateway/)
  await assert.rejects(f.cancel(id), { code: 409 })
})

test('dispatch omits withdrawals, profile changes, shared contacts, retirements and new arrivals', async (t) => {
  const f = await fixture(t, [{}, {}, {}, {}, {}, {}, {}, {}, {}, { contactConsent: false }])
  await f.schedule(await f.approve({ ...draft, department: 'Choir' }))
  await f.edit(0, { contactConsent: false })
  await f.edit(1, { email: 'new@example.org' })
  await f.edit(2, { profileVersion: 3 })
  await f.edit(3, { status: 'On Leave' })
  await f.edit(4, { department: 'Other' })
  await f.edit(5, { dob: '2020-03-01' })
  await f.db.transaction(
    (sql) => sql.run('UPDATE members SET retired=1 WHERE id=?', [memberId(7)]),
    true,
  )
  await f.edit(9, { email: f.people[7].email, contactConsent: true })
  await f.send()
  assert.deepEqual(
    f.calls.map((c) => c.body.to),
    [f.people[8].email],
  )
  const { counts } = (await f.list()).batches[0]
  assert.equal(counts.Skipped, 8)
  assert.equal(counts.Accepted, 1)
})

test('dispatch skips a batch after permission loss, a gateway change, excessive delay or local midnight', async (t) => {
  for (const change of ['disabled=1', 'must_change=1', "role='pastor'", 'gateway', 'late', 'midnight']) {
    const f = await fixture(t)
    const midnight = change === 'midnight'
    await f.schedule(await f.approve(midnight ? { ...draft, time: '23:59' } : draft))
    if (change === 'gateway')
      await f.send(due, { ...live, gateway: { ...gateway, url: 'https://other.invalid' } })
    else if (change === 'late') await f.send(due + 7200001)
    else if (midnight) await f.send(Date.parse('2031-02-28T23:00:00Z'))
    else {
      await f.db.transaction((sql) => sql.run('UPDATE accounts SET ' + change), true)
      await f.send()
    }
    assert.equal(f.calls.length, 0, change)
    assert.equal((await f.list()).batches[0].counts.Skipped, 1, change)
  }
})

test('service reminders freeze the event details and skip changed or started services', async (t) => {
  const event: Service = {
    id: 'eve',
    type: 'Special',
    name: 'Choir practice',
    date: draft.date,
    time: '10:30',
  }
  const reminder: MessageDraft = { ...draft, kind: 'Service reminder', serviceId: event.id }
  for (const mode of ['changed', 'started', 'current']) {
    const f = await fixture(t)
    await assert.rejects(f.preview(reminder), /Choose a service/)
    await f.db.transaction(
      (sql) => sql.run('INSERT INTO events (id,data) VALUES (?,?)', [event.id, JSON.stringify(event)]),
      true,
    )
    await assert.rejects(f.preview({ ...reminder, time: event.time }), /Choose a service/)
    const body = 'Choir practice · 2031-02-28 10:30 WAT\n' + draft.text
    assert.equal((await f.preview(reminder)).body, body)
    await f.schedule(await f.approve(reminder))
    if (mode === 'changed')
      await f.db.transaction(
        (sql) => sql.run('UPDATE events SET data=?', [JSON.stringify({ ...event, name: 'Changed' })]),
        true,
      )
    await f.send(mode === 'started' ? due + 1800000 : due)
    assert.deepEqual(
      f.calls.map((c) => c.body.text),
      mode === 'current' ? [body] : [],
    )
  }
})

test('failed responses, uncertain network outcomes and abandoned claims stay terminal across retries', async (t) => {
  const f = await fixture(t, [{}, {}, {}, {}])
  await f.schedule(await f.approve())
  await f.db.transaction(
    (sql) =>
      sql.run("UPDATE message_targets SET state='Sending', updated_at=? WHERE member_id=?", [
        new Date(due).toISOString(),
        memberId(4),
      ]),
    true,
  )
  await f.send(due, live, (to) => {
    if (to === f.people[0].email) throw new Error('Connection lost')
    return to === f.people[1].email ? 503 : 202
  })
  assert.deepEqual((await f.list()).batches[0].counts, {
    Waiting: 0,
    Sending: 1,
    Accepted: 1,
    Skipped: 0,
    Cancelled: 0,
    Failed: 1,
    Uncertain: 1,
  })
  await f.send(due + 300001)
  await f.send(due + 360000)
  assert.equal(f.calls.length, 3)
  const [batch] = (await f.list()).batches
  assert.equal(batch.counts.Uncertain, 2)
  await assert.rejects(
    f.db.transaction((sql) => messageIssues(sql, officer, batch.id)),
    /Not authorized/,
  )
  const issues = await f.db.transaction((sql) => messageIssues(sql, admin, batch.id))
  assert.deepEqual(
    issues.map((item) => item.state),
    ['Failed', 'Uncertain', 'Uncertain'],
  )
  assert(
    issues.some((item) => item.id === f.calls.find((c) => c.body.to === f.people[0].email)!.body.id),
  )
  assert(!JSON.stringify(issues).includes('@'))
})

test('a department preview includes members of a second team exactly once', async (t) => {
  const f = await fixture(t, [
    { department: 'Media', additionalDepartments: ['Choir'] },
    { department: 'Other' },
  ])
  const result = await f.preview({ ...draft, department: 'Choir' })
  assert.deepEqual(result.recipients, [{ id: memberId(1), channel: 'Email' }])
  assert.deepEqual(f.calls, [])
})

test('message selections intersect units, dates and consent, and enforce batch cost before scheduling', async (t) => {
  const { people, preview, approve, schedule, list } = await fixture(t, [
    { zone: 'East', committee: 'Music', anniversary: '2010-02-28' },
    { zone: 'East', committee: 'Music', anniversary: '2010-02-28' },
    { zone: 'West', committee: 'Music', anniversary: '2010-02-28' },
    { zone: 'East', committee: 'Media', anniversary: '2010-02-28' },
    { zone: 'East', committee: 'Music', anniversary: '2010-03-02' },
    { zone: 'East', committee: 'Music', anniversary: '2010-02-28', contactConsent: false },
  ])
  const config = { ...live, pricing: { rates: { Email: 1.5, WhatsApp: 3, SMS: 4 }, limit: 1 } }
  const note: MessageDraft = {
    ...draft,
    kind: 'Anniversary',
    memberIds: people.slice(1).map((m) => m.id),
    zone: 'East',
    committee: 'Music',
  }
  const result = await preview(note, config)
  assert.deepEqual(result.recipients, [{ id: people[1].id, channel: 'Email' }])
  assert.equal(result.audience.excluded['No permission'], 1)
  assert.deepEqual(result.estimate, { naira: 1.5, limit: 1 })
  await assert.rejects(schedule(await approve(note, config), config), /spending limit/)
  assert.deepEqual((await list()).batches, [])
})
test('only eligible first-time visitors get welcomes, callbacks are final and opt-out retries respect renewed consent', async (t) => {
  const visitor: Partial<Member> = {
    status: 'Visitor',
    registrationDate: '2031-02-01',
    registrationType: 'First-Time Visitor',
  }
  const { db, people, edit, preview, approve, schedule, list, send, calls } = await fixture(t, [
    visitor,
    { ...visitor, registrationDate: '2030-12-28' },
    { ...visitor, dob: undefined },
    { ...visitor, registrationType: 'Returning Visitor' },
    { contactConsent: false },
  ])
  const welcome: MessageDraft = { ...draft, kind: 'Visitor welcome' }
  assert.equal((await preview(draft)).audience.total, 0)
  assert.equal((await preview(welcome)).audience.total, 1)
  await schedule(await approve(welcome))
  await send()
  assert.equal(calls.length, 1)
  const id = calls[0].body.id
  const receipt = (status: string) => db.transaction((sql) => messageReceipt(sql, { id, status }), true)
  await receipt('Delivered')
  await receipt('Delivered')
  assert.equal((await list()).batches[0].counts.Delivered, 1)
  await assert.rejects(receipt('Failed'), /already recorded/)
  await receipt('Unsubscribed')
  assert.equal((await preview(welcome)).audience.total, 0)
  await edit(0, { profileVersion: (people[0].profileVersion ?? 0) + 2, contactConsent: true })
  await receipt('Unsubscribed')
  assert.equal((await preview(welcome)).audience.total, 1)
})

test('two-person approval binds content and recipients, refuses self approval and queues each live batch once', async (t) => {
  const { db, approve, preview, schedule, list, edit, send, calls } = await fixture(t)
  const reviewer: User = { id: 'second', name: 'Second administrator', role: 'system' }
  await db.transaction(async (sql) => {
    await sql.run('INSERT INTO settings(key_name,value) VALUES(?,?)', [
      'accessPolicy',
      JSON.stringify({ restricted: ['messageApproval'] }),
    ])
  }, true)
  const decide = (user: User, id: string, decision = 'approve') =>
    db.transaction((sql) => decideMessage(sql, user, live, id, { decision }, now), true)
  assert.equal((await preview()).requiresApproval, true)
  const submitted = await schedule(await approve())
  assert.equal(submitted.live, false)
  const queue = await list()
  assert.equal(queue.pending?.[0].own, true)
  assert.equal(queue.batches.length, 0)
  await send()
  assert.equal(calls.length, 0)
  await assert.rejects(decide(admin, submitted.id), { code: 403 })
  await assert.rejects(decide(officer, submitted.id), { code: 403 })
  await edit(0, { email: 'changed@example.org' })
  await assert.rejects(decide(reviewer, submitted.id), { code: 409 })
  await decide(admin, submitted.id, 'withdraw')
  const again = await schedule(await approve())
  await decide(reviewer, again.id)
  await assert.rejects(decide(reviewer, again.id), { code: 409 })
  assert.equal((await list()).batches.length, 1)
  await send()
  assert.equal(calls.length, 1)
})
