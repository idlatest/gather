import { randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { normalizePhone } from '../shared/dedup'
import type { Member } from '../shared/types'
import type { Database, Query } from './database'
import { digest, randomKey, type Sessions } from './identity'
import { activateMember } from './accounts'
import { destination, sharedDestinations, sign, type MessageConfig } from './messages'
import { ensure, lagosDay, rows } from './store'
import { requestRegistration } from './portal-requests'

import { markChanged } from './migrations'
export { submitRequest, portalRequests, decideRequest } from './portal-requests'

const start = z.strictObject({
  number: z
    .string()
    .trim()
    .max(24)
    .transform((value) => value.toUpperCase())
    .pipe(z.string().regex(/^COC-[2-9]{4}-[A-HJ-NP-Z]{2}$/, 'Enter your full membership number.')),
  phone: z
    .string()
    .trim()
    .max(40)
    .regex(/^\+?[0-9 ()-]+$/)
    .transform(normalizePhone)
    .pipe(z.string().regex(/^\d{7,15}$/, 'Check your registered phone number.')),
})
const finish = z.strictObject({
  token: z.string().regex(/^[\w-]{43}$/),
  code: z.string().regex(/^\d{6}$/),
  password: z.string().min(12).max(256).regex(/\S/u),
})

type Challenge = {
  number: string
  memberId: string
  target: string
  proof: string
  expires: number
  attempts: number
}

// A disabled account must be restored by staff. Do not offer self-activation
// as a way to bypass revocation, two-step verification or account recovery.
async function candidate(sql: Query, number: string, config: MessageConfig) {
  const members = await rows<Member>(sql, 'SELECT data FROM members WHERE retired=0')
  const member = members.find((m) => m.publicId === number)
  const shared = sharedDestinations(members)
  const account = await sql.all('SELECT id FROM accounts WHERE member_id=? OR LOWER(id)=? LIMIT 1', [
    member?.id ?? '',
    number.toLowerCase(),
  ])
  if (!member || account.length) return
  const dest = destination(member, lagosDay())
  if (typeof dest === 'string' || dest.channel === 'Email' || shared.has(dest.key)) return
  const target = sign(config, [
    'portal-target',
    member.id,
    member.profileVersion ?? 0,
    dest.key,
    dest.channel,
    config.gateway!.url,
  ])
  return { member, dest, target }
}

export function portalRoutes(
  app: FastifyInstance,
  db: Database,
  cache: Sessions,
  namespace: string,
  config: MessageConfig,
  env: NodeJS.ProcessEnv,
  demo: boolean,
  transport: typeof fetch = fetch,
) {
  const activation = !demo && env.GATHER_PORTAL_ACTIVATION === 'true' && !!config.gateway
  const registration = !demo && env.GATHER_PORTAL_REGISTRATION === 'true'
  const key = (kind: string, value: string) => namespace + 'portal:' + kind + ':' + digest(value)
  const unavailable = 'Please contact the church office for assistance.'
  const blocked = 'Please wait before trying again.'
  const invalid = 'Invalid or expired code. Try again or ask the church office for help.'
  app.get('/member', async (_req, reply) => reply.redirect('/#member'))
  app.get('/api/portal/options', async () => ({ activation, registration }))
  app.post('/api/portal/register', { bodyLimit: 4096 }, async (req) => {
    ensure(registration, unavailable, 403)
    ensure(!(await cache.exceedsLimit(key('registration', req.ip))), blocked, 429)
    return db.transaction(async (sql) => {
      const result = await requestRegistration(sql, req.body)
      await markChanged(sql)
      return result
    }, true)
  })
  app.post('/api/portal/code', { bodyLimit: 2048 }, async (req) => {
    const gateway = config.gateway
    ensure(activation && gateway, unavailable, 403)
    ensure(!(await cache.exceedsLimit(key('start', req.ip))), blocked, 429)
    const { number, phone } = start.parse(req.body)
    const token = randomKey()
    const code = String(randomInt(0, 1000000)).padStart(6, '0')
    const outgoing = await db.transaction(async (sql) => {
      const match = await candidate(sql, number, config)
      const cooldown = key('wait', number)
      if (!match || match.dest.key !== phone || (await cache.get(cooldown))) return
      if (await cache.exceedsLimit(key('destination', phone))) return
      const challenge: Challenge = {
        number,
        memberId: match.member.id,
        target: match.target,
        proof: sign(config, ['portal-code', token, code]),
        expires: Date.now() + 300000,
        attempts: 0,
      }
      await cache.set(key('challenge', token), JSON.stringify(challenge), 300)
      // One active code per account. Retrying after cooldown replaces the old code.
      await cache.set(key('current', number), digest(token), 300)
      await cache.set(cooldown, '1', 90)
      return {
        id: randomUUID(),
        channel: match.dest.channel,
        to: match.dest.to,
        text:
          'Your Gather activation code is ' +
          code +
          '. It expires in 5 minutes. Do not share this code.',
      }
    }, true)
    // Keep the public response independent of the matching profile and gateway result.
    if (outgoing) {
      void transport(gateway.url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + gateway.token,
          'Idempotency-Key': outgoing.id,
        },
        body: JSON.stringify(outgoing),
      })
        .then((response) => {
          if (!response.ok) console.warn('Activation delivery not accepted.')
          return response.body?.cancel()
        })
        .catch(() => console.warn('Activation delivery was interrupted.'))
    }
    return { token }
  })
  app.post('/api/portal/activate', { bodyLimit: 4096 }, async (req) => {
    ensure(activation, unavailable, 403)
    ensure(!(await cache.exceedsLimit(key('finish', req.ip))), blocked, 429)
    const { token, code, password } = finish.parse(req.body)
    const ticket = key('challenge', token)
    return db.transaction(async (sql) => {
      const saved = await cache.get(ticket)
      ensure(saved, invalid, 400)
      const challenge: Challenge = JSON.parse(saved)
      const { number, expires, proof } = challenge
      const current = key('current', number)
      ensure(expires > Date.now() && (await cache.get(current)) === digest(token), invalid)
      if (
        !timingSafeEqual(Buffer.from(proof), Buffer.from(sign(config, ['portal-code', token, code])))
      ) {
        if (++challenge.attempts >= 5) await cache.del(ticket)
        else
          await cache.set(
            ticket,
            JSON.stringify(challenge),
            Math.max(1, Math.ceil((expires - Date.now()) / 1000)),
          )
        ensure(false, invalid)
      }
      await cache.del(ticket)
      await cache.del(current)
      const match = await candidate(sql, number, config)
      ensure(
        match && match.member.id === challenge.memberId && match.target === challenge.target,
        invalid,
      )
      await activateMember(sql, match.member, password)
      await markChanged(sql)
      return { activated: true }
    }, true)
  })
}
