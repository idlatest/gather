// Exercise the deployed service worker against the real static asset routes without a network socket.
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { resolve } from 'node:path'
import fastifyStatic from '@fastify/static'
import { createApp } from '../server/app.ts'

const app = await createApp({ sqlitePath: ':memory:', env: { NODE_ENV: 'test', GATHER_MODE: 'demo' } })
try {
  await app.register(fastifyStatic, { root: resolve('dist/client'), wildcard: false })
  const worker = await app.inject({ url: '/sw.js' })
  assert.equal(worker.statusCode, 200)
  const origin = 'http://localhost'
  const listeners = {},
    responses = new Map()
  class WorkerRequest extends Request {
    constructor(path, opts) {
      super(new URL(path, origin), opts)
    }
  }
  const cache = {
    async addAll(requests) {
      for (const request of requests) {
        assert.equal(request.credentials, 'omit')
        const path = new URL(request.url).pathname
        assert(!path.startsWith('/api/'))
        const result = await app.inject({ url: path })
        assert.equal(result.statusCode, 200, 'Cannot cache ' + path)
        assert(result.rawPayload.length > 0)
        responses.set(path, result)
      }
    },
    match: (path) => responses.get(path),
  }
  const self = {
    location: { origin },
    clients: { claim() {} },
    addEventListener: (name, fn) => {
      listeners[name] = fn
    },
  }
  runInNewContext(worker.body, {
    URL,
    Request: WorkerRequest,
    self,
    caches: { open: async () => cache, keys: async () => [] },
  })
  for (const type of ['install', 'activate']) {
    let done
    listeners[type]({
      waitUntil(p) {
        done = p
      },
    })
    await done
  }
  function offline(path, mode = 'cors') {
    let response
    listeners.fetch({
      request: { method: 'GET', url: origin + path, mode },
      respondWith(value) {
        response = value
      },
    })
    return response
  }
  const shell = await offline('/', 'navigate')
  assert(shell?.body.includes('Opening your workspace'))
  assert(!shell.body.includes('CH-000001'))
  for (const [, file] of shell.body.matchAll(/(?:href|src)="(\/[^"]+)"/g))
    assert(await offline(file), 'Missing offline asset ' + file)
  assert(
    [...responses.keys()].some((file) => file.toLowerCase().includes('jsqr')),
    'Camera decoder missing',
  )
  assert(
    [...responses.keys()].some((file) => file.endsWith('.woff2')),
    'Local font missing',
  )
  for (const icon of JSON.parse((await app.inject({ url: '/manifest.webmanifest' })).body).icons)
    assert.ok(responses.has(icon.src), 'Missing offline app icon ' + icon.src)
  for (const path of ['/api/bootstrap', '/api/members/CH-000001/card', '/api/sync'])
    assert.equal(offline(path), undefined)
  console.log('Verified the generic shell, offline assets, QR decoder, and API cache exclusions.')
} finally {
  await app.close()
}
