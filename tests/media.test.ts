import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { crc32, inflateSync } from 'node:zlib'
import { createApp } from '../server/app'
import { restoreStation, saveStation } from '../src/lib/offline'
import type { Bootstrap, Member } from '../shared/types'

type App = Awaited<ReturnType<typeof createApp>>
function client(app: App) {
  const cookies: Record<string, string> = {}
  return async (
    path: string,
    method: 'GET' | 'PATCH' | 'POST' = 'GET',
    payload?: object,
    expected = 200,
  ) => {
    const reply = await app.inject({ url: '/api/' + path, method, cookies, payload })
    for (const cookie of reply.cookies) cookies[cookie.name] = cookie.value
    assert.equal(reply.statusCode, expected, method + ' ' + path + ' replied ' + reply.statusCode)
    assert.match(reply.headers['cache-control'] ?? '', /no-store/)
    return reply
  }
}

const rgba = Buffer.alloc(192 * 192 * 4, 255)
const pixels = rgba.toString('base64')
function verifyImage(image: string) {
  assert.match(image, /^data:image\/png;base64,/)
  const png = Buffer.from(image.split(',')[1]!, 'base64')
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  let offset = 8
  for (const chunk of ['IHDR', 'IDAT', 'IEND']) {
    const length = png.readUInt32BE(offset)
    const end = offset + length + 8
    assert.equal(png.subarray(offset + 4, offset + 8).toString('ascii'), chunk)
    assert.equal(png.readUInt32BE(end), crc32(png.subarray(offset + 4, end)))
    const data = png.subarray(offset + 8, end)
    if (chunk === 'IHDR') {
      assert.equal(data.readUInt32BE(0), 192)
      assert.equal(data.readUInt32BE(4), 192)
    }
    if (chunk === 'IDAT') {
      const raw = inflateSync(data)
      assert.equal(raw.length, 192 * 769)
      assert.equal(raw[0], 0)
      assert.deepEqual(raw.subarray(1, 769), rgba.subarray(0, 768))
    }
    offset = end + 4
  }
  assert.equal(offset, png.length)
}

test('only an administrator or the linked member can manage a portrait and stale saves never overwrite it', async (t) => {
  const setupCode = randomUUID()
  const app = await createApp({
    env: { GATHER_MODE: 'local', SETUP_CODE: setupCode },
    sqlitePath: ':memory:',
  })
  t.after(() => app.close())
  const system = client(app)
  await system('setup', 'POST', {
    setupCode,
    churchName: 'Example',
    name: 'Owner',
    id: 'owner',
    password: randomUUID(),
  })
  async function register(firstName: string) {
    return (
      await system('members', 'POST', {
        firstName,
        surname: 'Member',
        registrationType: 'Existing Member',
        registrationDate: '2024-01-01',
        status: 'Active Member',
        signature: firstName + ' Member',
        signedDate: '2024-01-01',
        consent: true,
      })
    ).json<Member>().id
  }
  const member = await register('Ada')
  const other = await register('Jude')
  const path = 'members/' + member + '/photo'
  const second = 'members/' + other + '/photo'
  const create = { pixels, revision: null }
  await client(app)(path, 'GET', undefined, 401)
  await system(path, 'PATCH', { pixels: 'data:image/svg+xml;base64,AAA', revision: null }, 400)
  await system(path, 'PATCH', { ...create, filename: 'original.png' }, 400)
  await system(path, 'GET', undefined, 404)
  const { revision } = (await system(path, 'PATCH', create)).json<{ revision: string }>()
  await system(second, 'PATCH', create)
  await system(path, 'PATCH', create, 409)
  const image = (await system(path)).json<{ image: string }>().image
  verifyImage(image)
  const snapshot = (await system('bootstrap')).json<Bootstrap>()
  assert.equal(snapshot.photoVersions?.[member], revision)
  assert(!JSON.stringify(snapshot).includes(image))

  async function operator(id: 'member' | 'attendance' | 'admin') {
    const session = client(app)
    const password = randomUUID()
    await system('accounts', 'POST', {
      id,
      name: 'Example ' + id,
      role: id,
      password,
      ...(id === 'member' && { memberId: member }),
    })
    await session('login', 'POST', { username: id, password })
    await session(path, 'GET', undefined, 403)
    await session('password', 'POST', { currentPassword: password, password: randomUUID() })
    return session
  }
  const self = await operator('member')
  assert.deepEqual((await self('bootstrap')).json<Bootstrap>().photoVersions, { [member]: revision })
  await self(second, 'GET', undefined, 403)
  await self(second, 'PATCH', create, 403)
  assert.equal((await self(path)).json().image, image)
  const changed = await self(path, 'PATCH', {
    revision,
    pixels: Buffer.alloc(rgba.length, 112).toString('base64'),
  })
  assert.notEqual((await system(path)).json().image, image)
  await self(path, 'PATCH', { revision, pixels: null }, 409)
  await self(path, 'PATCH', { revision: changed.json().revision, pixels: null })
  await system(path, 'GET', undefined, 404)
  const checker = await operator('attendance')
  assert.equal((await checker('bootstrap')).json<Bootstrap>().photoVersions, undefined)
  await checker(second, 'GET', undefined, 403)
  await checker(second, 'PATCH', create, 403)

  const branding = { ...create, accent: '#126076', cardPhoto: true, cardNote: 'Church membership' }
  const admin = await operator('admin')
  await admin('branding', 'PATCH', branding, 403)
  await system('branding', 'PATCH', { ...branding, accent: 'url(example)' }, 400)
  const saved = (await system('branding', 'PATCH', branding)).json()
  await system('branding', 'PATCH', branding, 409)
  const after = (await admin('bootstrap')).json<Bootstrap>()
  assert.equal(after.branding?.logo, image)
  assert.equal(after.branding?.cardPhoto, true)
  assert(after.audit.some((row) => row.action === 'Profile photo removed'))
  assert(!JSON.stringify(after.audit).includes(image))
  await saveStation(after)
  const offline = await restoreStation()
  assert.ok(offline)
  assert.equal(offline.photoVersions, undefined)
  assert.equal(offline.branding, undefined)
  await system('branding', 'PATCH', { ...branding, revision: saved.revision, pixels: null })
  assert.equal((await system('bootstrap')).json<Bootstrap>().branding?.logo, undefined)
})
