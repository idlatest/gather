import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { createApp } from '../server/app'
import type { Bootstrap, Member } from '../shared/types'

test('batch cards preserve selection order and QR identity, enforce permissions and only include enabled portraits', async (t) => {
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
  const ids = [tunde, ada]
  const batch = { ids }
  await session()('cards/batch', batch, 401)
  const password = randomUUID()
  await owner('accounts', { id: 'linked', memberId: ada, name: 'Ada Example', role: 'member', password })
  const linked = session()
  await linked('login', { username: 'linked', password })
  await linked('password', { currentPassword: password, password: randomUUID() })
  await linked('cards/batch', { ids: [ada] }, 403)
  const token = (await linked('members/' + ada + '/card')).json().token
  const { publicId } = (await linked('bootstrap')).json<Bootstrap>().members[0]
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
