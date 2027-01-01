import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Bootstrap, User } from '../shared/types'
import { noticeLimit } from '../shared/notices'
import { createApp } from '../server/app'
import { openDatabase } from '../server/database'
import { lagosDay, schema } from '../server/store'
import { memberNotices, publishNotice, withdrawNotice } from '../server/notices'

test('notices reach signed-in members only, never schedule delivery and are withdrawn with an audit trail', async (t) => {
  const app = await createApp({ sqlitePath: ':memory:', env: { NODE_ENV: 'test', GATHER_MODE: 'demo' } })
  t.after(() => app.close())
  const login = async (username: string) => {
    const result = await app.inject({
      method: 'POST',
      url: '/api/login',
      payload: { username, password: 'demo-church' },
    })
    assert.equal(result.statusCode, 200)
    return { church_session: result.cookies[0].value }
  }
  const admin = await login('admin'),
    member = await login('member'),
    leader = await login('leader')
  const read = async (cookies: typeof admin) =>
    (await app.inject({ url: '/api/bootstrap', cookies })).json<Bootstrap>()
  const post = (cookies: typeof admin, payload: object, url = '/api/notices') =>
    app.inject({ method: 'POST', url, cookies, payload })
  const data = {
    title: 'Sunday announcement',
    body: 'Please use the west entrance.',
    through: lagosDay(),
    confirmed: true,
  }
  assert.deepEqual((await read(member)).notices, [])
  assert.equal((await post(member, data)).statusCode, 403)
  assert.equal((await post(leader, data)).statusCode, 403)
  assert.equal((await post(admin, { ...data, confirmed: false })).statusCode, 400)
  assert.equal((await post(admin, { ...data, through: '2020-02-30' })).statusCode, 400)
  assert.equal((await post(admin, { ...data, body: ' ' })).statusCode, 400)
  const publication = await post(admin, data)
  assert.equal(publication.statusCode, 200)
  const { id } = publication.json()
  assert.equal((await post(admin, data)).statusCode, 409)
  const visible = await read(member)
  assert.deepEqual(visible.notices, [
    { id, title: data.title, body: data.body, through: data.through, published: lagosDay() },
  ])
  assert.equal((await read(leader)).notices, undefined)
  assert.deepEqual((await read(admin)).notices, visible.notices)
  const external = await app.inject({ url: '/api/messages', cookies: admin })
  assert.equal(external.statusCode, 200)
  assert.equal(external.json().batches.length, 0)
  const path = '/api/notices/' + id + '/withdraw'
  assert.equal((await post(member, { confirmed: true }, path)).statusCode, 403)
  assert.equal((await post(admin, { confirmed: true }, path)).statusCode, 200)
  assert.equal((await post(admin, { confirmed: true }, path)).statusCode, 409)
  assert.deepEqual((await read(member)).notices, [])
  const logs = (await read(admin)).audit.filter((entry) => entry.detail === id)
  assert.deepEqual(logs.map((entry) => entry.action).sort(), [
    'Member notice published',
    'Member notice withdrawn',
  ])
  assert.doesNotMatch(JSON.stringify(logs), /west entrance|Sunday announcement/)
})

test('publication respects Lagos expiry, bounded storage and messaging restrictions', async (t) => {
  const admin: User = { role: 'admin', id: 'admin', name: 'Admin' }
  const system: User = { role: 'system', id: 'system', name: 'System' }
  const member: User = { role: 'member', id: 'member', name: 'Member', memberId: 'CH-000001' }
  const db = await openDatabase(undefined, ':memory:')
  t.after(() => db.close())
  const now = Date.parse('2030-10-01T22:59:59Z')
  const data = { title: 'Service', body: 'An announcement', through: '2030-10-01', confirmed: true }
  await db.transaction(async (sql) => {
    await schema(sql)
    await assert.rejects(publishNotice(sql, admin, { ...data, through: '2030-12-30' }, now), /expiry/)
    await assert.rejects(publishNotice(sql, admin, { ...data, through: '2030-09-30' }, now), /expiry/)
    for (let n = 0; n < noticeLimit; n++)
      await publishNotice(sql, admin, { ...data, title: 'Notice ' + n }, now)
    await assert.rejects(publishNotice(sql, admin, data, now), /make space/)
    assert.equal((await memberNotices(sql, member, now))?.length, noticeLimit)
    assert.deepEqual(await memberNotices(sql, member, now + 1000), [])
    const tomorrow = { ...data, through: '2030-10-02' }
    const { id } = await publishNotice(sql, system, tomorrow, now + 1000)
    assert.equal((await memberNotices(sql, admin, now + 1000))?.length, 1)
    await sql.run('INSERT INTO settings (key_name,value) VALUES (?,?)', [
      'accessPolicy',
      JSON.stringify({ restricted: ['messages'] }),
    ])
    assert.equal(await memberNotices(sql, admin, now + 1000), undefined)
    assert.equal((await memberNotices(sql, member, now + 1000))?.length, 1)
    await assert.rejects(publishNotice(sql, admin, tomorrow, now + 1000), /authorized administrators/)
    await assert.rejects(
      withdrawNotice(sql, admin, id, { confirmed: true }),
      /authorized administrators/,
    )
  }, true)
})
