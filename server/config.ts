import { dirname, resolve } from 'node:path'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { Workspace } from '../shared/types'
import { randomKey } from './identity'

export const loopback = (host: string) => ['localhost', '127.0.0.1', '[::1]', '::1'].includes(host)
export const liveDirectory = (env: NodeJS.ProcessEnv) => resolve(env.GATHER_DATA_DIR || '.data/live')
export const liveFile = (env: NodeJS.ProcessEnv) => resolve(liveDirectory(env), 'gather.sqlite')
export const issuerFile = (path: string) => path + '.key'

function localIssuer(path: string) {
  if (path === ':memory:') return randomKey()
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const file = issuerFile(path)
  if (!existsSync(file)) {
    if (existsSync(path))
      throw Error('Missing local QR issuer key. Restore the matching .key file before starting.')
    writeFileSync(file, randomKey(), { flag: 'wx', mode: 0o600 })
  }
  const secret = readFileSync(file, 'utf8').trim()
  if (!/^[A-Za-z0-9_-]{43}$/.test(secret))
    throw Error('Invalid local QR issuer key. Restore the matching .key file.')
  return secret
}

export function runtimeMode(env: NodeJS.ProcessEnv): Workspace['mode'] {
  const deployed = env.NODE_ENV === 'production' || !!env.DATABASE_URL || !!env.REDIS_URL
  const mode = env.GATHER_MODE ?? (deployed ? 'production' : 'local')
  if (mode !== 'demo' && mode !== 'local' && mode !== 'production')
    throw Error('GATHER_MODE must be local, production or demo')
  if (deployed && mode !== 'production')
    throw Error('A production environment or database URL requires GATHER_MODE=production.')
  return mode
}
export function configuration(env: NodeJS.ProcessEnv, sqlitePath?: string) {
  const mode = runtimeMode(env)
  const demo = mode === 'demo',
    production = mode === 'production'
  if (!production && env.API_HOST && !loopback(env.API_HOST))
    throw Error('Local and demo workspaces are restricted to loopback')
  if (!production && (env.QR_SECRET || env.USERS_JSON || env.APP_ORIGIN))
    throw Error('Production settings are not accepted by the local or demo workspace.')
  if (production) {
    if (
      !env.DATABASE_URL ||
      !env.REDIS_URL ||
      !env.APP_ORIGIN ||
      !env.QR_SECRET ||
      env.QR_SECRET.length < 32 ||
      env.QR_SECRET.includes('replace_with_')
    )
      throw Error(
        'Set DATABASE_URL, REDIS_URL, HTTPS APP_ORIGIN and a unique QR_SECRET of at least 32 characters',
      )
    const url = new URL(env.APP_ORIGIN)
    if (url.protocol !== 'https:' || url.origin !== env.APP_ORIGIN.replace(/\/$/, ''))
      throw Error('APP_ORIGIN must be an HTTPS origin, without a path or credentials.')
  }
  if (env.SETUP_CODE && (env.SETUP_CODE.trim().length < 32 || env.SETUP_CODE.includes('replace_with_')))
    throw Error('SETUP_CODE must contain at least 32 random characters.')
  const path = sqlitePath ?? (demo ? '.data/church.db' : liveFile(env))
  if (!production && !demo && resolve(path) === resolve('.data/church.db'))
    throw Error('The demo database cannot be opened as a local church.')
  return {
    mode,
    demo,
    production,
    path,
    secret: production ? env.QR_SECRET! : demo ? 'local-demo-only' : localIssuer(path),
    setupCode: production ? env.SETUP_CODE : demo ? undefined : env.SETUP_CODE || randomKey(),
    origin: production ? new URL(env.APP_ORIGIN!).origin : null,
  }
}
export type Config = ReturnType<typeof configuration>
