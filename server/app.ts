import { memberNotices, publishNotice, withdrawNotice } from './notices'
import { permitted } from './access-policy'
import {
  securityOverview,
  updateAccess,
  recordCheck,
  sessionList,
  revokeSession,
  deviceFamily,
} from './governance'
import { portalRoutes, portalRequests, submitRequest, decideRequest } from './portal'
import { reviewRegister, updateRegister } from './reconciliation'
import {
  logReportExport,
  distribute,
  distributionHistory,
  setExpectation,
  distributionSnapshot,
} from './operations'
import { importHistory } from './history-import'
import {
  messageConfig,
  messageReceipt,
  messageIssues,
  previewMessages,
  listMessages,
  scheduleMessages,
  decideMessage,
  cancelMessages,
} from './messages'
import { startDelivery } from './delivery'
import {
  ensureReports,
  intelligenceReport,
  leadershipRange,
  listReports,
  regenerateReport,
} from './leadership'
import { pulse, currentDesk, configureDesk, deskId, listDesks } from './stations'
import { batchCards, cardPrintSnapshot, confirmCards } from './bulk-cards'
import { createSchedule, cancelSchedule, reschedule } from './schedules'
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import { gzip } from 'node:zlib'
import { promisify } from 'node:util'
import { timingSafeEqual } from 'node:crypto'
import cookie from '@fastify/cookie'
import { z } from 'zod'
import type { Bootstrap, Role, User } from '../shared/types'
import { openDatabase, type Query } from './database'
import { digest, demoIdentities, randomKey, sessions, verifyPassword } from './identity'
import { audit, bootstrap, ensure, isAdmin, lagosDay, RequestError } from './store'
import { card, id, merge, saveMember, text, depart } from './members'
import { correct, createEvent, dismissCorrection, sync } from './attendance'
import { escalateDue } from './care-workflows'
import { membershipMovement } from './movement'
import { task, assignBatch } from './tasks'
import { addMilestone, listMilestones } from './milestones'
import { readOrgSettings, updateOrgSettings } from './org-settings'
import {
  appoint,
  unitHistory,
  listUnits,
  createUnit,
  archiveUnit,
  assignMember,
  assignMembers,
  changeUnit,
} from './organization'
import { mediaSnapshot, readPhoto, updatePhoto, updateBranding } from './media'
import { manageMfa, mfaStatus, verifyLoginMfa, recoverPassword, revokeRecovery } from './mfa'
import { configuration, loopback } from './config'
import { markChanged, migrate, setting, workspaceInfo } from './migrations'
import {
  activeUsers,
  changePassword,
  createAccount,
  getAccount,
  listAccounts,
  renameChurch,
  setupChurch,
  updateAccount,
} from './accounts'

const compress = promisify(gzip)
const lifetime = 8 * 60 * 60
const pathId = (req: FastifyRequest) => z.object({ id }).parse(req.params).id
const accountId = (req: FastifyRequest) => z.object({ id: text }).parse(req.params).id
type Claims = { id: string; expiresAt: number; revision: string; issuedAt?: number; device?: string }
type Principal = { user: User; revision: string }

export async function createApp(
  options: { sqlitePath?: string; env?: NodeJS.ProcessEnv; onSetup?: (code: string) => void } = {},
) {
  const env = options.env ?? process.env
  const config = configuration(env, options.sqlitePath)
  const messages = messageConfig(config, env)
  const { demo, production, origin, secret } = config
  const cookieName = demo ? 'church_session' : production ? '__Host-gather' : 'gather_local'
  const receiptToken = env.GATHER_RECEIPT_TOKEN
  if (
    receiptToken &&
    (!messages.gateway ||
      receiptToken.length < 32 ||
      /\s|replace_with_/.test(receiptToken) ||
      [
        messages.gateway.token,
        secret,
        config.setupCode,
        env.GATHER_DB_PASSWORD,
        env.GATHER_REDIS_PASSWORD,
      ].includes(receiptToken))
  )
    throw Error('Use a separate receipt token with a configured production gateway.')
  const demoAccounts = demo ? await demoIdentities() : null
  const db = await openDatabase(env.DATABASE_URL, config.path)
  const cache = await sessions(env.REDIS_URL).catch(async (error) => {
    await db.close()
    throw error
  })
  const app = Fastify({ bodyLimit: 256 * 1024, requestTimeout: 15000 })
  await app.register(cookie)
  let reportTimer: ReturnType<typeof setInterval> | undefined
  let generating: Promise<unknown> | undefined
  function publishReports() {
    // Each instance checks for due periods. The common write lock and report
    // key prevent duplicate publications across workers and server restarts.
    generating ??= db
      .transaction((sql) => ensureReports(sql), true)
      .catch(() => console.error('Leadership report generation failed. The next check will retry.'))
      .finally(() => {
        generating = undefined
      })
    return generating
  }
  let careTimer: ReturnType<typeof setInterval> | undefined
  let lastCareCheck = ''
  let checkingCare: Promise<void> | undefined
  function checkCare() {
    const today = lagosDay()
    if (lastCareCheck === today) return
    checkingCare ??= db
      .transaction(async (sql) => {
        if ((await escalateDue(sql, await users(sql), today)).length) await markChanged(sql)
      }, true)
      .then(() => {
        lastCareCheck = today
      })
      .catch(() => console.error('Follow-up escalation failed. The next check will retry.'))
      .finally(() => {
        checkingCare = undefined
      })
    return checkingCare
  }
  let stopDelivery: (() => Promise<void>) | undefined
  app.addHook('onReady', async () => {
    await checkCare()
    careTimer = setInterval(checkCare, 60000)
    careTimer.unref()
    await publishReports()
    reportTimer = setInterval(publishReports, 60 * 60 * 1000)
    reportTimer.unref()
    if (messages.gateway) stopDelivery = startDelivery(db, messages)
  })
  app.addHook('onClose', async () => {
    clearInterval(reportTimer)
    clearInterval(careTimer)
    await Promise.all([generating, checkingCare, stopDelivery?.()])
    await Promise.all([db.close(), cache.close()])
  })
  const initial = await db
    .transaction((sql) => migrate(sql, config, env), true)
    .catch(async (error) => {
      await app.close()
      throw error
    })
  if (!initial.configured && config.mode === 'local') options.onSetup?.(config.setupCode!)
  const { workspaceId } = initial
  const namespace = 'gather:' + workspaceId + ':'
  const sessionKey = (value: string) => namespace + 'session:' + digest(value)
  const dummyHash = randomKey() + '.' + digest(randomKey()) + digest(randomKey())
  const users = (sql: Query) => demoAccounts?.users ?? activeUsers(sql)
  const workspace = (sql: Query) => workspaceInfo(sql, config, workspaceId)
  async function principal(sql: Query, username: string): Promise<Principal | undefined> {
    if (demoAccounts) {
      const user = demoAccounts.users.get(username)
      if (user) return { user, revision: demoAccounts.revision(user) }
      return
    }
    const record = await getAccount(sql, username)
    if (!record || record.account.disabled) return
    const { disabled, ...user } = record.account
    return { user, revision: record.revision }
  }
  app.setErrorHandler((error: unknown, _req, reply) => {
    if (error instanceof RequestError) return reply.code(error.code).send({ error: error.message })
    if (error instanceof z.ZodError) {
      const issue = error.issues[0]!
      return reply
        .code(400)
        .send({ error: [issue.path.join('.'), issue.message].filter(Boolean).join(' — ') })
    }
    const code = (error as { statusCode?: number })?.statusCode
    if (code && code >= 400 && code < 500) return reply.code(code).send({ error: 'Invalid request' })
    console.error('API operation failed', (error as Error)?.name)
    return reply.code(500).send({ error: 'Server error. Please retry.' })
  })
  app.addHook('onRequest', async (req, reply) => {
    reply
      .header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'no-referrer')
      .header('X-Frame-Options', 'DENY')
      .header('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()')
    if (!req.url.startsWith('/api/')) return
    reply.header('Cache-Control', 'private, no-store')
    ensure(production || loopback(req.hostname), 'This workspace is local only', 403)
    if (req.method === 'GET' || req.method === 'HEAD') return
    if (req.method === 'POST' && req.url === '/api/messages/receipt' && receiptToken) {
      ensure(
        !req.headers.origin &&
          !req.headers.cookie &&
          req.headers['content-type']?.split(';')[0] === 'application/json' &&
          timingSafeEqual(
            Buffer.from(digest(req.headers.authorization ?? '')),
            Buffer.from(digest('Bearer ' + receiptToken)),
          ),
        'Invalid gateway receipt',
        403,
      )
      return
    }
    const from = req.headers.origin
    const validOrigin = production
      ? from === origin
      : !from || from === 'http://' + req.host || from === 'https://' + req.host
    ensure(validOrigin && req.headers['sec-fetch-site'] !== 'cross-site', 'Unexpected origin', 403)
    ensure(
      req.headers['content-type']?.split(';')[0]?.trim() === 'application/json',
      'JSON body required',
      415,
    )
  })
  const cookieOptions = {
    path: '/',
    sameSite: 'strict' as const,
    secure: production,
    httpOnly: true,
    maxAge: lifetime,
  }
  async function issue(req: FastifyRequest, reply: FastifyReply, person: Principal) {
    const old = req.cookies[cookieName]
    if (old) await cache.del(sessionKey(old))
    const raw = randomKey()
    const claims: Claims = {
      id: person.user.id,
      expiresAt: Date.now() + lifetime * 1000,
      issuedAt: Date.now(),
      device: deviceFamily(req.headers['user-agent']),
      revision: person.revision,
    }
    await cache.set(sessionKey(raw), JSON.stringify(claims), lifetime)
    reply.setCookie(cookieName, raw, cookieOptions)
    return claims
  }
  async function claimsFor(req: FastifyRequest, reply?: FastifyReply): Promise<Claims> {
    const raw = req.cookies[cookieName]
    if (!raw && demoAccounts && reply) {
      const user = demoAccounts.users.get('admin')!
      return issue(req, reply, { user, revision: demoAccounts.revision(user) })
    }
    const stored = raw && (await cache.get(sessionKey(raw)))
    ensure(stored, 'Please sign in', 401)
    return JSON.parse(stored)
  }
  async function authenticate(sql: Query, claims: Claims, allowTemporary = false) {
    const current = await principal(sql, claims.id)
    ensure(
      current && claims.expiresAt > Date.now() && current.revision === claims.revision,
      'Session expired. Sign in again.',
      401,
    )
    ensure(
      allowTemporary || !current.user.mustChangePassword,
      'Change your temporary password first.',
      403,
    )
    return current.user
  }
  app.get('/api/health', async () => ({ ok: true }))
  app.get('/api/ready', async (_req, reply) => {
    try {
      await Promise.all([db.transaction((sql) => sql.all('SELECT 1')), cache.get(namespace + 'ready')])
      return { ok: true }
    } catch {
      return reply.code(503).send({ ok: false })
    }
  })
  app.get('/api/workspace', async () => db.transaction(workspace))
  app.post('/api/setup', async (req, reply) => {
    ensure(!demo && config.setupCode, 'Setup unavailable', 409)
    const { setupCode, ...body } = z
      .object({ setupCode: z.string().trim().min(1).max(512) })
      .passthrough()
      .parse(req.body)
    const limiter = namespace + 'setup:' + digest(req.ip)
    ensure(!(await cache.exceedsLimit(limiter)), 'Please wait before trying again', 429)
    ensure(
      timingSafeEqual(Buffer.from(digest(setupCode)), Buffer.from(digest(config.setupCode))),
      'Incorrect setup code',
      403,
    )
    const entry = await db.transaction(async (sql) => {
      ensure(!(await workspace(sql)).configured, 'The church is already configured', 409)
      const account = await setupChurch(sql, body)
      await markChanged(sql)
      const entry = await principal(sql, account.id)
      ensure(entry, 'Setup failed', 500)
      return entry
    }, true)
    await cache.del(limiter)
    await issue(req, reply, entry)
    return { user: entry.user }
  })
  app.post('/api/login', async (req, reply) => {
    const login = z
      .object({
        username: text,
        password: z.string().min(1).max(256),
        code: z.string().max(100).optional(),
        lostAuthenticator: z.boolean().optional(),
      })
      .strict()
      .parse(req.body)
    const key = namespace + 'login:' + digest(req.ip + '/' + login.username.toLowerCase())
    ensure(!(await cache.exceedsLimit(key)), 'Please wait before trying again', 429)
    let verifiedRevision: string | undefined
    if (demoAccounts) {
      const account = await demoAccounts.verify(login.username, login.password)
      if (account) verifiedRevision = demoAccounts.revision(account)
    } else {
      const record = await db.transaction((sql) => getAccount(sql, login.username))
      const valid = await verifyPassword(login.password, record?.passwordHash ?? dummyHash)
      if (valid && record && !record.account.disabled) verifiedRevision = record.revision
    }
    const entry = await db.transaction(async (sql) => {
      const person = await principal(sql, login.username)
      ensure(person && verifiedRevision === person.revision, 'Incorrect username or password', 401)
      if (!demo)
        person.revision =
          (await verifyLoginMfa(sql, person.user, secret, login.code, login.lostAuthenticator)) ??
          person.revision
      await audit(sql, person.user, 'Signed in', person.user.role)
      await markChanged(sql)
      return person
    }, true)
    await cache.del(key)
    const claims = await issue(req, reply, entry)
    return { user: entry.user, expiresAt: claims.expiresAt }
  })
  app.post('/api/logout', async (req, reply) => {
    const raw = req.cookies[cookieName]
    if (raw) await cache.del(sessionKey(raw))
    if (demo) reply.setCookie(cookieName, 'signed-out', { ...cookieOptions, maxAge: 31536000 })
    else reply.clearCookie(cookieName, cookieOptions)
    return {}
  })
  app.post('/api/password', async (req, reply) => {
    ensure(!demo, 'Demo credentials cannot be changed', 403)
    const claims = await claimsFor(req)
    const limitKey = namespace + 'password:' + digest(claims.id)
    ensure(!(await cache.exceedsLimit(limitKey)), 'Please wait before trying again', 429)
    const updated = await db.transaction(async (sql) => {
      const actor = await authenticate(sql, claims, true)
      await changePassword(sql, actor, req.body)
      await markChanged(sql)
      const newPrincipal = await principal(sql, actor.id)
      ensure(newPrincipal, 'Unable to update account', 409)
      return newPrincipal
    }, true)
    await cache.del(limitKey)
    await issue(req, reply, updated)
    return {}
  })
  app.post('/api/recover', async (req) => {
    ensure(!demo, 'Unavailable in the demo', 403)
    const { username } = z.object({ username: text }).parse(req.body)
    const key = namespace + 'recover:' + digest(username.toLowerCase())
    ensure(!(await cache.exceedsLimit(key)), 'Please wait before trying again', 429)
    const result = await db.transaction(async (sql) => {
      const result = await recoverPassword(sql, req.body, secret)
      await markChanged(sql)
      return result
    }, true)
    await cache.del(key)
    return result
  })
  app.get('/api/mfa', async (req) => {
    ensure(!demo, 'Unavailable in the demo', 403)
    const claims = await claimsFor(req)
    return db.transaction(async (sql) => mfaStatus(sql, await authenticate(sql, claims)))
  })
  app.post('/api/mfa', async (req, reply) => {
    ensure(!demo, 'Unavailable in the demo', 403)
    const claims = await claimsFor(req)
    const key = namespace + 'mfa:' + digest(claims.id)
    ensure(!(await cache.exceedsLimit(key)), 'Please wait before trying again', 429)
    const { result, current } = await db.transaction(async (sql) => {
      const actor = await authenticate(sql, claims)
      const result = await manageMfa(sql, actor, secret, req.body)
      const current = await principal(sql, actor.id)
      ensure(current, 'Account unavailable', 401)
      if (current.revision !== claims.revision) await markChanged(sql)
      return { result, current }
    }, true)
    if (current.revision !== claims.revision) {
      await cache.del(key)
      await issue(req, reply, current)
    }
    return result
  })
  app.get('/api/bootstrap', async (req, reply) => {
    const claims = await claimsFor(req, reply)
    const result = await db.transaction(async (sql) => {
      const user = await authenticate(sql, claims, true)
      const revision = await setting(sql, 'revision')
      const browser = deskId.optional().parse(req.headers['x-gather-station'])
      const desk =
        browser && !user.mustChangePassword && (isAdmin(user) || user.role === 'attendance')
          ? await currentDesk(sql, browser)
          : undefined
      const tag = '"' + digest(JSON.stringify([workspaceId, revision, claims, desk, lagosDay()])) + '"'
      if (req.headers['if-none-match'] === tag) return { tag }
      const info = await workspace(sql)
      const base = { user, expiresAt: claims.expiresAt, demo, workspace: info }
      if (user.mustChangePassword) {
        const data: Bootstrap = {
          ...base,
          members: [],
          events: [],
          attendance: [],
          tasks: [],
          officers: [],
          audit: [],
        }
        return { tag, data }
      }
      if (!demo) await audit(sql, user, 'Records accessed', user.role)
      const data = await bootstrap(sql, user, await users(sql), demo, claims.expiresAt)
      data.notices = await memberNotices(sql, user)
      if (user.role === 'member' && !(await permitted(sql, user.role, 'PATCH', 'members/:id')))
        data.directEditsDisabled = true
      const extra = await mediaSnapshot(sql, user, data.members)
      const printing = isAdmin(user) ? await cardPrintSnapshot(sql, data.members) : undefined
      if (isAdmin(user) && (await permitted(sql, user.role, 'GET', 'portal/requests'))) {
        const [pending] = await sql.all<{ n: number | string }>(
          "SELECT COUNT(*) AS n FROM portal_requests WHERE status='Pending'",
        )
        data.portalPending = Number(pending.n)
      }
      const units = isAdmin(user) ? await listUnits(sql) : undefined
      const orgSettings = await readOrgSettings(sql)
      return {
        tag,
        data: {
          ...data,
          ...extra,
          ...printing,
          ...(isAdmin(user) && {
            cardDistribution: await distributionSnapshot(sql, data.members, printing?.cardPrints ?? {}),
          }),
          units,
          orgSettings,
          desk,
          workspace: info,
        },
      }
    }, !demo)
    reply.header('Vary', 'Accept-Encoding').header('ETag', result.tag)
    if (!result.data) return reply.code(304).send()
    const encodings = String(req.headers['accept-encoding'] ?? '').split(',')
    if (!encodings.some((encoding) => encoding.trim().toLowerCase() === 'gzip')) return result.data
    const payload = await compress(JSON.stringify(result.data), { level: 3 })
    reply.header('Content-Encoding', 'gzip').type('application/json; charset=utf-8')
    return payload
  })
  const operation = (
    method: 'POST' | 'GET' | 'PATCH',
    path: string,
    roles: Role[],
    run: (sql: Query, user: User, req: FastifyRequest) => Promise<unknown>,
    systemOnly = false,
  ) =>
    app.route({
      method,
      url: '/api/' + path,
      async handler(req, reply) {
        const claims = await claimsFor(req)
        const response = await db.transaction(async (sql) => {
          const user = await authenticate(sql, claims)
          ensure(
            systemOnly ? !demo && user.role === 'system' : isAdmin(user) || roles.includes(user.role),
            'Not authorized',
            403,
          )
          ensure(
            await permitted(sql, user.role, method, path),
            'This action is restricted by your church access settings. Ask a system administrator.',
            403,
          )
          const result = await run(sql, user, req)
          if ((method !== 'GET' && !path.endsWith('/preview')) || path.endsWith('/card'))
            await markChanged(sql)
          const renewed =
            path === 'accounts/:id' && user.id.toLowerCase() === accountId(req).toLowerCase()
              ? await principal(sql, user.id)
              : null
          return { result, renewed }
        }, true)
        if (response.renewed) await issue(req, reply, response.renewed)
        return response.result
      },
    })
  if (receiptToken)
    app.post('/api/messages/receipt', async (req) => {
      ensure(req.url === '/api/messages/receipt', 'Unexpected receipt path', 403)
      return db.transaction(async (sql) => {
        const result = await messageReceipt(sql, req.body)
        await markChanged(sql)
        return result
      }, true)
    })
  portalRoutes(app, db, cache, namespace, messages, env, demo)
  operation('GET', 'portal/requests', ['member'], portalRequests)
  operation('POST', 'portal/requests', ['member'], (sql, user, req) =>
    submitRequest(sql, user, req.body),
  )
  operation('POST', 'portal/requests/:id/decision', [], (sql, user, req) =>
    decideRequest(sql, user, secret, pathId(req), req.body),
  )
  operation('GET', 'events/:id/register', [], (sql, user, req) => reviewRegister(sql, user, pathId(req)))
  operation('POST', 'events/:id/register', [], (sql, user, req) =>
    updateRegister(sql, user, pathId(req), req.body),
  )
  operation('POST', 'units/:id/assignments', [], (sql, user, req) =>
    assignMembers(sql, user, pathId(req), req.body),
  )
  operation('POST', 'members/:id/expectation', [], (sql, user, req) =>
    setExpectation(sql, user, pathId(req), req.body),
  )
  operation('POST', 'cards/distribution', [], (sql, user, req) =>
    distribute(sql, user, secret, req.body),
  )
  operation('GET', 'cards/:id/distribution', [], (sql, user, req) =>
    distributionHistory(sql, user, pathId(req)),
  )
  app.post('/api/stations/heartbeat', async (req) => {
    const claims = await claimsFor(req)
    return db.transaction(
      async (sql) => pulse(sql, await authenticate(sql, claims), workspaceId, req.body),
      true,
    )
  })
  app.get('/api/stations', async (req) => {
    const claims = await claimsFor(req)
    return db.transaction(async (sql) => {
      const actor = await authenticate(sql, claims)
      ensure(isAdmin(actor), 'Not authorized', 403)
      return listDesks(sql, actor, await users(sql))
    })
  })
  operation('PATCH', 'stations/:id', [], (sql, user, req) =>
    configureDesk(sql, user, pathId(req), req.body),
  )
  operation('POST', 'attendance/import', [], (sql, user, req) => importHistory(sql, user, req.body))
  operation('POST', 'notices', [], (sql, user, req) => publishNotice(sql, user, req.body))
  operation('POST', 'notices/:id/withdraw', [], (sql, user, req) =>
    withdrawNotice(sql, user, pathId(req), req.body),
  )
  operation('GET', 'messages', [], (sql, user) => listMessages(sql, user, messages))
  operation('GET', 'messages/:id/issues', [], (sql, user, req) => messageIssues(sql, user, pathId(req)))
  operation('POST', 'messages/preview', [], (sql, user, req) =>
    previewMessages(sql, user, messages, req.body),
  )
  operation('POST', 'messages', [], (sql, user, req) => scheduleMessages(sql, user, messages, req.body))
  operation('POST', 'messages/:id/decision', [], (sql, user, req) =>
    decideMessage(sql, user, messages, pathId(req), req.body),
  )
  operation('POST', 'messages/:id/cancel', [], (sql, user, req) =>
    cancelMessages(sql, user, pathId(req)),
  )
  operation('GET', 'reports/movement', ['pastor'], (sql, user, req) =>
    membershipMovement(sql, user, req.query),
  )
  operation('POST', 'reports/exports', ['pastor', 'leader', 'member'], (sql, user, req) =>
    logReportExport(sql, user, req.body),
  )
  operation('GET', 'reports/intelligence', ['pastor'], intelligenceReport)
  operation('GET', 'reports/leadership', ['pastor'], async (sql, user) => {
    await ensureReports(sql)
    return listReports(sql, user)
  })
  operation('GET', 'reports/leadership/range', ['pastor'], (sql, user, req) =>
    leadershipRange(sql, user, req.query),
  )
  operation('POST', 'reports/leadership/regenerate', [], (sql, user, req) =>
    regenerateReport(sql, user, req.body),
  )
  operation('GET', 'security', [], securityOverview, true)
  operation('PATCH', 'security/policy', [], (sql, user, req) => updateAccess(sql, user, req.body), true)
  operation('POST', 'security/checks', [], (sql, user, req) => recordCheck(sql, user, req.body), true)
  async function inspectSessions(req: FastifyRequest, target?: string) {
    const operator = async (sql: Query) => {
      const actor = await authenticate(sql, await claimsFor(req))
      ensure(!demo && actor.role === 'system', 'Not authorized', 403)
      return actor
    }
    // Never hold the workspace write lock during a Redis scan. Recheck the
    // administrator's session and role before returning any data or revoking.
    await db.transaction(operator)
    const current = sessionKey(req.cookies[cookieName]!)
    const records = await cache.sessionRecords(namespace + 'session:')
    return db.transaction(async (sql) => {
      const actor = await operator(sql)
      if (!target) return sessionList(sql, actor, records, current)
      const result = await revokeSession(sql, actor, cache, records, current, target)
      await markChanged(sql)
      return result
    }, true)
  }
  app.get('/api/security/sessions', async (req) => inspectSessions(req))
  app.post('/api/security/sessions/:id/revoke', async (req) => inspectSessions(req, pathId(req)))
  operation('GET', 'accounts', [], (sql) => listAccounts(sql), true)
  operation('POST', 'accounts', [], (sql, user, req) => createAccount(sql, user, req.body), true)
  operation(
    'PATCH',
    'accounts/:id',
    [],
    async (sql, user, req) => {
      const updated = await updateAccount(sql, user, accountId(req), req.body)
      const changes = req.body as { role?: Role; disabled?: boolean; password?: string }
      if (changes.disabled !== undefined || changes.role) await escalateDue(sql, await users(sql))
      if (updated.disabled || changes.password) await revokeRecovery(sql, updated.id, updated.disabled)
      return updated
    },
    true,
  )
  operation('PATCH', 'workspace', [], (sql, user, req) => renameChurch(sql, user, req.body), true)
  operation('PATCH', 'branding', [], (sql, user, req) => updateBranding(sql, user, req.body), true)
  operation('GET', 'members/:id/photo', ['member'], (sql, user, req) =>
    readPhoto(sql, user, pathId(req)),
  )
  operation('PATCH', 'members/:id/photo', ['member'], (sql, user, req) =>
    updatePhoto(sql, user, pathId(req), req.body),
  )
  operation('POST', 'members/:id/departure', [], (sql, user, req) =>
    depart(sql, user, secret, pathId(req), req.body),
  )
  operation('GET', 'members/:id/milestones', ['member'], (sql, user, req) =>
    listMilestones(sql, user, pathId(req)),
  )
  operation('POST', 'members/:id/milestones', [], (sql, user, req) =>
    addMilestone(sql, user, pathId(req), req.body),
  )
  operation(
    'PATCH',
    'organization/settings',
    [],
    (sql, user, req) => updateOrgSettings(sql, user, req.body),
    true,
  )
  operation('GET', 'units/:id/history', [], (sql, _user, req) => unitHistory(sql, pathId(req)))
  operation('POST', 'units/:id/appointments', [], (sql, user, req) =>
    appoint(sql, user, pathId(req), req.body),
  )
  operation('POST', 'units', [], (sql, user, req) => createUnit(sql, user, req.body))
  operation('PATCH', 'units/:id', [], (sql, user, req) =>
    changeUnit(sql, user, pathId(req), req.body, demo),
  )
  operation('POST', 'units/:id/members', [], (sql, user, req) =>
    assignMember(sql, user, pathId(req), req.body),
  )
  operation('POST', 'units/:id/archive', [], (sql, user, req) =>
    archiveUnit(sql, user, pathId(req), req.body, demo),
  )
  operation('POST', 'members', [], (sql, user, req) => saveMember(sql, user, secret, req.body))
  operation('PATCH', 'members/:id', ['member'], (sql, user, req) =>
    saveMember(sql, user, secret, req.body, pathId(req)),
  )
  operation('GET', 'members/:id/card', ['member'], (sql, user, req) =>
    card(sql, user, secret, pathId(req), false),
  )
  operation('POST', 'members/:id/reissue', [], (sql, user, req) =>
    card(sql, user, secret, pathId(req), true),
  )
  operation('POST', 'members/:id/merge', [], async (sql, user, req) =>
    merge(sql, user, pathId(req), req.body, await users(sql)),
  )
  operation('POST', 'cards/batch', [], (sql, user, req) => batchCards(sql, user, secret, req.body))
  operation('POST', 'cards/confirm', [], (sql, user, req) => confirmCards(sql, user, req.body))
  operation('POST', 'schedules', [], (sql, user, req) => createSchedule(sql, user, req.body))
  operation('POST', 'events/:id/cancel', [], (sql, user, req) =>
    cancelSchedule(sql, user, pathId(req), req.body),
  )
  operation('POST', 'events/:id/reschedule', [], (sql, user, req) =>
    reschedule(sql, user, pathId(req), req.body),
  )
  operation('POST', 'events', [], (sql, user, req) => createEvent(sql, user, req.body))
  operation('POST', 'sync', ['attendance'], (sql, user, req) => {
    const payload = z.object({ workspaceId: z.string().optional() }).passthrough().parse(req.body)
    if (!demo)
      ensure(
        payload.workspaceId === workspaceId,
        'These scans belong to a different church workspace. Check the original station.',
        409,
      )
    const { workspaceId: scope, ...body } = payload
    return sync(sql, user, body)
  })
  operation('POST', 'corrections', ['attendance', 'member'], (sql, user, req) =>
    correct(sql, user, req.body),
  )
  operation('POST', 'corrections/:id/dismiss', [], (sql, user, req) =>
    dismissCorrection(sql, user, pathId(req), req.body),
  )
  async function saveTask(sql: Query, user: User, req: FastifyRequest, target?: string) {
    const accounts = await users(sql)
    const saved = await task(sql, user, accounts, req.body, target)
    await escalateDue(sql, accounts, lagosDay(), [saved])
    return saved
  }
  operation('POST', 'tasks', ['pastor'], saveTask)
  operation('POST', 'tasks/batch', ['pastor'], async (sql, user, req) => {
    const accounts = await users(sql)
    const tasks = await assignBatch(sql, user, accounts, req.body)
    await escalateDue(sql, accounts, lagosDay(), tasks)
    return { count: tasks.length }
  })
  operation('PATCH', 'tasks/:id', ['pastor', 'care'], (sql, user, req) =>
    saveTask(sql, user, req, pathId(req)),
  )
  return app
}
