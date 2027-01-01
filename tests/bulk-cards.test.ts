import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { createApp } from '../server/app'
import { cardPrintSchema, cardPrintSnapshot, confirmCards } from '../server/bulk-cards'
import { openDatabase } from '../server/database'
import { milestoneSchema } from '../server/milestones'
import { insertMember, memberId, schema } from '../server/store'
import type { Bootstrap, Member, Milestone } from '../shared/types'

async function fixture(t: TestContext) {
  const setupCode = randomUUID()
  const app = await createApp({
    sqlitePath: ':memory:',
    env: { GATHER_MODE: 'local', SETUP_CODE: setupCode },
  })
  t.after(() => app.close())
  function session() {
    const cookies: Record<string, string> = {}
    return async (
      path: string,
      body?: object,
      expected = 200,
      method: 'GET' | 'POST' | 'PATCH' = body ? 'POST' : 'GET',
    ) => {
      const reply = await app.inject({ method, url: '/api/' + path, payload: body, cookies })
      for (const cookie of reply.cookies) cookies[cookie.name] = cookie.value
      assert.equal(reply.statusCode, expected, path + ' returned ' + reply.statusCode)
      assert.match(reply.headers['cache-control'] ?? '', /no-store/)
      return reply
    }
  }
  const owner = session()
  await owner('setup', {
    id: 'owner',
    name: 'Owner',
    churchName: 'Local Assembly',
    password: randomUUID(),
    setupCode,
  })
  async function add(firstName: string, visitor = false, middleName?: string) {
    return (
      await owner('members', {
        firstName,
        middleName,
        surname: 'Example',
        registrationDate: '2024-01-01',
        consent: true,
        registrationType: visitor ? 'First-Time Visitor' : 'Existing Member',
        status: visitor ? 'Visitor' : 'Active Member',
        signature: firstName + ' Example',
        signedDate: '2024-01-01',
      })
    ).json<Member>().id
  }
  const ada = await add('Ada', false, 'Eno'),
    tunde = await add('Tunde'),
    guest = await add('Grace', true)
  return { owner, session, ada, tunde, guest }
}

test('batch cards preserve selection order and QR identity, enforce permissions and only include enabled portraits', async (t) => {
  const { owner, session, ada, tunde, guest } = await fixture(t)
  const ids = [tunde, ada]
  const batch = { ids }
  await session()('cards/batch', batch, 401)
  const password = randomUUID()
  await owner('accounts', { id: 'linked', memberId: ada, name: 'Ada Example', role: 'member', password })
  const linked = session()
  await linked('login', { username: 'linked', password })
  await linked('password', { currentPassword: password, password: randomUUID() })
  await linked('cards/batch', { ids: [ada] }, 403)
  await linked('cards/confirm', { cards: [] }, 403)
  const token = (await linked('members/' + ada + '/card')).json().token
  const self = (await linked('bootstrap')).json<Bootstrap>()
  assert.equal(self.memberAddedAt, undefined)
  assert.equal(self.cardPrints, undefined)
  const { publicId } = self.members[0]
  assert.match(publicId!, /^COC-[2-9]{4}-[A-HJ-NP-Z]{2}$/)
  for (const invalid of [[], [ada, ada], Array.from({ length: 21 }, (_, i) => 'CH-' + i)]) {
    await owner('cards/batch', { ids: invalid }, 400)
  }
  await owner('cards/batch', { ids: [ada, guest] }, 409)
  await owner('cards/batch', { ids: [ada, 'CH-999999'] }, 409)
  const pixels = Buffer.alloc(192 * 192 * 4, 255).toString('base64')
  await owner('members/' + ada + '/photo', { revision: null, pixels }, 200, 'PATCH')
  const first = (await owner('cards/batch', batch)).json()
  assert.equal(first.cards[0].id, tunde)
  assert.equal(first.cards[0].name, 'Tunde Example')
  assert.deepEqual(first.cards[1], { id: ada, publicId, name: 'Ada Eno Example', token })
  const { revision } = (
    await owner(
      'branding',
      { revision: null, cardPhoto: true, cardNote: 'Hello', accent: '#116953' },
      200,
      'PATCH',
    )
  ).json()
  const second = (await owner('cards/batch', batch)).json()
  assert.equal(second.brandingRevision, revision)
  assert.equal(second.cards[0].photo, undefined)
  assert.equal(second.cards[1].token, token)
  assert.match(second.cards[1].photo, /^data:image\/png;base64,/)
  const audit = (await owner('bootstrap'))
    .json<Bootstrap>()
    .audit.filter((entry) => entry.action === 'Membership cards prepared')
  assert.equal(audit.length, 2)
  assert(audit.every((entry) => entry.detail === ids.join(', ')))
  const replacement = (await owner('members/' + ada + '/reissue', {})).json().token
  assert.notEqual(replacement, token)
  const reissued = (await owner('cards/batch', batch)).json().cards[1]
  assert.equal(reissued.token, replacement)
  assert.equal(reissued.publicId, publicId)
  await owner('members/' + tunde + '/departure', {
    kind: 'Exited',
    date: '2024-03-01',
    detail: 'Requested by member',
  })
  await owner('cards/batch', batch, 409)
})

test('print confirmation is atomic, protects against stale selections and follows the current QR', async (t) => {
  const { owner, session, ada, tunde, guest } = await fixture(t)
  const snapshot = async () => (await owner('bootstrap')).json<Bootstrap>()
  const batch = { ids: [ada, tunde], unprintedOnly: true }
  await owner('cards/batch', batch)
  const initial = await snapshot()
  assert.deepEqual(initial.cardPrints, {})
  const card = (id: string, printedAt: string | null = null) => ({
    id,
    qrHash: initial.members.find((m) => m.id === id)!.qrHash!,
    printedAt,
  })
  const path = 'cards/confirm'
  const one = { cards: [card(ada)] }
  await session()(path, one, 401)
  await owner('cards/batch', one)
  await owner('cards/batch', { cards: [] }, 400)
  await owner('cards/batch', { cards: [card(ada), card(ada)] }, 400)
  await owner('cards/batch', { cards: Array(21).fill(card(ada)) }, 400)
  await owner('cards/batch', { ...one, ids: [ada] }, 400)
  await owner(path, { cards: [] }, 400)
  await owner(path, { cards: [card(ada), card(ada)] }, 400)
  await owner(path, { cards: Array(301).fill(card(ada)) }, 400)
  await owner(path, { cards: [card(ada), card(guest)] }, 409)
  await owner(path, { ...one, printedAt: '2020-01-01T00:00:00Z' }, 400)
  const { printedAt } = (await owner(path, { ...one, previous: true })).json()
  assert.equal(new Date(printedAt).toISOString(), printedAt)
  await owner('cards/batch', batch, 409)
  await owner('cards/batch', { cards: [card(tunde), card(ada)] }, 409)
  await owner('cards/batch', { ids: [ada] })
  await owner(path, { cards: [card(tunde), card(ada)] }, 409)
  await owner(path, { cards: [card(ada, printedAt)], previous: true }, 409)
  const first = await snapshot()
  assert.deepEqual(first.cardPrints, { [ada]: printedAt })
  assert(first.audit.some((a) => a.action === 'Prior card printing recorded' && a.detail === ada))
  const reprint = { cards: [card(ada, printedAt), card(tunde)] }
  const prepared = (await owner('cards/batch', reprint)).json<{ cards: { id: string }[] }>()
  assert.deepEqual(
    prepared.cards.map((entry) => entry.id),
    [ada, tunde],
  )
  const next = (await owner(path, reprint)).json().printedAt
  assert(next > printedAt)
  await owner('cards/batch', { cards: [card(ada, printedAt), card(tunde, next)] }, 409)
  await owner(path, reprint, 409)
  const printed = await snapshot()
  assert.deepEqual(printed.cardPrints, { [ada]: next, [tunde]: next })
  assert(
    printed.audit.some(
      (a) => a.action === 'Membership cards printed' && a.detail === [ada, tunde].join(', '),
    ),
  )
  assert(!JSON.stringify(printed.audit).includes(card(ada).qrHash))
  await owner('members/' + ada + '/reissue', {})
  const replaced = await snapshot()
  assert.deepEqual(replaced.cardPrints, { [tunde]: next })
  await owner('cards/batch', { ids: [ada], unprintedOnly: true })
  await owner('cards/batch', one, 409)
  await owner(path, one, 409)
  assert.deepEqual((await snapshot()).cardPrints, { [tunde]: next })
})

test('added timestamps use the registration milestone or visitor conversion, including backdated records', async (t) => {
  const { owner, ada, guest } = await fixture(t)
  const snapshot = async () => (await owner('bootstrap')).json<Bootstrap>()
  const history = async (id: string) =>
    (await owner('members/' + id + '/milestones')).json<Milestone[]>()
  const initial = await snapshot()
  assert.equal(initial.memberAddedAt?.[ada], (await history(ada))[0].recordedAt)
  assert.equal(initial.memberAddedAt?.[guest], undefined)
  await owner(
    'members/' + guest,
    {
      firstName: 'Grace',
      surname: 'Example',
      status: 'New Member',
      registrationType: 'New Member',
      registrationDate: '2024-02-01',
      signedDate: '2024-02-01',
      signature: 'Grace Example',
      consent: true,
      reason: 'Joining after first visit',
    },
    200,
    'PATCH',
  )
  const conversion = (await history(guest)).find((m) => m.kind === 'Status')!
  assert.equal((await snapshot()).memberAddedAt?.[guest], conversion.recordedAt)
})

test('a complete 300-card run can be recorded for legacy profiles without inventing creation times', async (t) => {
  const db = await openDatabase(undefined, ':memory:')
  t.after(() => db.close())
  await db.transaction(async (sql) => {
    await schema(sql)
    await milestoneSchema(sql)
    const profiles: Member[] = []
    for (let i = 1; i <= 300; i++) {
      profiles.push(
        await insertMember(sql, 'test', {
          id: memberId(i),
          firstName: 'Sample',
          surname: 'Family ' + i,
          status: 'Active Member',
          registrationType: 'Existing Member',
          registrationDate: '2020-01-01',
        }),
      )
    }
    await cardPrintSchema(sql)
    const { printedAt } = await confirmCards(
      sql,
      { id: 'admin', name: 'Admin', role: 'admin' },
      {
        cards: profiles.map(({ id, qrHash }) => ({ id, qrHash, printedAt: null })),
        previous: true,
      },
    )
    const snapshot = await cardPrintSnapshot(sql, profiles)
    assert.deepEqual(snapshot.memberAddedAt, {})
    assert.deepEqual(snapshot.cardPrints, Object.fromEntries(profiles.map(({ id }) => [id, printedAt])))
  }, true)
})

test('card collection, reprinting and loss check the exact credential and preserve the trail', async (t) => {
  const { owner, ada } = await fixture(t)
  const state = async () => (await owner('bootstrap')).json<Bootstrap>()
  const get = async () => (await state()).members.find((m) => m.id === ada)!
  const qrHash = (await get()).qrHash
  assert.ok(qrHash)
  const entry = { id: ada, qrHash, printedAt: null }
  const path = 'cards/distribution'
  const ready = { ...entry, previous: null, status: 'Ready for collection' }
  await owner(path, ready, 400)
  const printedAt = (await owner('cards/confirm', { cards: [entry] })).json().printedAt
  const printed = { ...ready, printedAt }
  const first = (await owner(path, printed)).json()
  const collected = { ...printed, status: 'Collected', previous: first.at }
  await owner(path, collected)
  await owner(path, collected, 409)
  assert.equal((await state()).cardDistribution?.[ada].status, 'Collected')
  const again = (
    await owner('cards/confirm', { cards: [{ ...entry, printedAt }], reason: 'Damaged paper' })
  ).json().printedAt
  assert.equal((await state()).cardDistribution?.[ada], undefined)
  const lost = { ...printed, status: 'Lost', printedAt: again }
  await owner(path, lost, 400)
  await owner(path, { ...lost, reason: 'Missing card' })
  await owner(path, { ...lost, reason: 'Missing card' }, 409)
  assert.notEqual((await get()).qrHash, qrHash)
  assert.equal((await state()).cardPrints?.[ada], undefined)
  const trail = (await owner('cards/' + ada + '/distribution')).json<
    { status: string; reason?: string }[]
  >()
  assert.equal(trail.find((e) => e.status === 'Lost')?.reason, 'Missing card')
  assert.equal(trail.find((e) => e.status === 'Reprint reason')?.reason, 'Damaged paper')
  assert.ok(trail.some((e) => e.status === 'Collected'))
  assert.ok(trail.some((e) => e.status === 'Replaced'))
  assert.ok(!JSON.stringify(trail).includes(qrHash))
})

test('expectations respect profile versions and bulk assignments roll back on a conflict', async (t) => {
  const { owner, ada, tunde, guest } = await fixture(t)
  const state = async () => (await owner('bootstrap')).json<Bootstrap>()
  const path = 'members/' + ada + '/expectation'
  const input = { mode: 'flexible', until: '2099-01-01' }
  await owner(path, input)
  await owner(path, input, 409)
  const m = (await state()).members.find((m) => m.id === ada)!
  assert.equal(m.attendanceExpectation?.until, '2099-01-01')
  await owner(path, { mode: 'default', profileVersion: m.profileVersion })
  await owner('members/' + guest + '/expectation', input, 409)
  await owner('accounts', {
    id: 'carer',
    role: 'care',
    name: 'Follow-up officer',
    password: randomUUID(),
  })
  const fields = { officer: 'carer', due: '2099-01-01', reason: 'Check in' }
  await owner('tasks/batch', { ...fields, memberIds: [ada, ada] }, 400)
  await owner('tasks/batch', { ...fields, memberIds: [ada] })
  await owner('tasks/batch', { ...fields, memberIds: [tunde, ada] }, 409)
  const roster = await state()
  assert.deepEqual(
    roster.tasks.map((t) => t.memberId),
    [ada],
  )
  assert.equal(roster.members.find((m) => m.id === ada)?.attendanceExpectation, undefined)
  await owner('reports/exports', { report: 'Selected report people', count: 2, format: 'CSV' })
  assert.ok((await state()).audit.some((row) => row.action === 'Export requested'))
})
