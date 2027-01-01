import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import type { User } from '../shared/types'

export const randomKey = () => randomBytes(32).toString('base64url')
export const digest = (value: string) => createHash('sha256').update(value).digest('hex')
export const qrToken = (secret: string, nonce: string) =>
  createHmac('sha256', secret).update(nonce).digest('base64url')

async function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key),
    )
  })
}

export async function passwordHash(password: string) {
  const salt = randomKey()
  return salt + '.' + (await derive(password, salt)).toString('hex')
}

export async function verifyPassword(password: string, encoded: string) {
  const [salt, expected] = encoded.split('.')
  if (!salt || !/^[a-f0-9]{128}$/.test(expected || '')) return false
  const key = await derive(password, salt)
  return timingSafeEqual(key, Buffer.from(expected, 'hex'))
}

export const accountsSchema = z
  .array(
    z
      .object({
        id: z.string().regex(/^[\w.@-]{1,120}$/),
        name: z.string().trim().min(1).max(120),
        role: z.enum(['system', 'admin', 'pastor', 'leader', 'care', 'attendance', 'member']),
        memberId: z.string().min(1).optional(),
        unit: z.string().trim().min(1).optional(),
        passwordHash: z.string().regex(/^[\w-]{43}\.[a-f0-9]{128}$/),
      })
      .strict(),
  )
  .min(1)

const demoUsers: User[] = [
  { id: 'admin', name: 'Ada Okafor', role: 'admin' },
  { id: 'system', name: 'Tobi Adebayo', role: 'system' },
  { id: 'pastor', name: 'David Eze', role: 'pastor' },
  { id: 'leader', name: 'Chidinma Obi', role: 'leader', unit: 'Choir' },
  { id: 'attendance', name: 'Michael Lawal', role: 'attendance' },
  { id: 'care', name: 'Grace Bello', role: 'care' },
  { id: 'care2', name: 'Daniel Okeke', role: 'care' },
  { id: 'care3', name: 'Ruth Ibrahim', role: 'care' },
  { id: 'member', name: 'Emmanuel Sunday', role: 'member', memberId: 'CH-000001' },
]

export async function demoIdentities() {
  const hash = await passwordHash('demo-church')
  const users = new Map(demoUsers.map((u) => [u.id, u]))
  return {
    users,
    revision: (user: User) => digest(JSON.stringify([user, hash])),
    async verify(username: string, password: string) {
      if (await verifyPassword(password, hash)) return users.get(username)
    },
  }
}

export type Sessions = Awaited<ReturnType<typeof sessions>>
export async function sessions(url?: string) {
  if (url) {
    const { createClient } = await import('redis')
    const redis = createClient({
      url,
      disableOfflineQueue: true,
      socket: {
        connectTimeout: 5000,
        reconnectStrategy: (retries) => (retries < 4 ? 300 * (retries + 1) : false),
      },
    })
    redis.on('error', () => console.error('Redis unavailable'))
    await redis.connect()
    return {
      set: (key: string, value: string, ttl: number) =>
        redis.set(key, value, { expiration: { type: 'EX', value: ttl } }),
      get: (key: string) => redis.get(key),
      del: (key: string) => redis.del(key),
      async sessionRecords(prefix: string) {
        const records = new Map<string, string>()
        for await (const keys of redis.scanIterator({ MATCH: prefix + '*', COUNT: 200 })) {
          if (!keys.length) continue
          const values = await redis.mGet(keys)
          keys.forEach((key, i) => {
            if (values[i]) records.set(key, values[i])
          })
        }
        return records
      },
      async exceedsLimit(key: string) {
        const count = await redis.eval(
          "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],900) end; return n",
          { keys: [key], arguments: [] },
        )
        return Number(count) > 15
      },
      close: () => redis.close(),
    }
  }
  const cache = new Map<string, { value: string; expiry: number }>()
  function read(key: string) {
    const entry = cache.get(key)
    if (entry && entry.expiry > Date.now()) return entry
    cache.delete(key)
  }
  return {
    async set(key: string, value: string, ttl: number) {
      for (const id of cache.keys()) read(id)
      cache.set(key, { value, expiry: Date.now() + ttl * 1000 })
    },
    async get(key: string) {
      return read(key)?.value
    },
    async del(key: string) {
      cache.delete(key)
    },
    async sessionRecords(prefix: string) {
      const records = new Map<string, string>()
      for (const key of cache.keys()) {
        const value = read(key)?.value
        if (value && key.startsWith(prefix)) records.set(key, value)
      }
      return records
    },
    async exceedsLimit(key: string) {
      const existing = read(key)
      const count = Number(existing?.value ?? 0) + 1
      cache.set(key, { value: String(count), expiry: existing?.expiry ?? Date.now() + 900000 })
      return count > 15
    },
    async close() {
      cache.clear()
    },
  }
}
