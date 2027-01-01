// Validate the generated Compose file without sourcing it, expanding secrets,
// or printing URLs, paths, credentials or response bodies.
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { parseArgs } from 'node:util'

const usage = `npm run preflight -- [--setup] [--file .env.compose] [--issuer-file path]
                      [--rehearsal | --live https://your-host]

Without --setup, expect an existing church and no setup code.
--setup         Expect a new installation awaiting its first administrator.
--issuer-file   Compare QR_SECRET with the original private issuer key.
--rehearsal     Permit a .invalid origin in a local configuration rehearsal.
--live          Check the configured HTTPS origin using anonymous GET requests.
No network requests are sent unless --live is supplied.`

const options = {
  setup: { type: 'boolean' },
  file: { type: 'string', default: '.env.compose' },
  'issuer-file': { type: 'string' },
  rehearsal: { type: 'boolean' },
  live: { type: 'string' },
  help: { type: 'boolean' },
}

const credentials = ['GATHER_DB_PASSWORD', 'GATHER_POSTGRES_PASSWORD', 'GATHER_REDIS_PASSWORD']
const known = new Set([
  'APP_ORIGIN',
  'GATHER_HTTP_PORT',
  ...credentials,
  'QR_SECRET',
  'SETUP_CODE',
  'GATHER_MESSAGE_URL',
  'GATHER_MESSAGE_TOKEN',
  'GATHER_MESSAGE_RATES',
  'GATHER_MESSAGE_LIMIT',
  'GATHER_RECEIPT_TOKEN',
  'GATHER_PORTAL_ACTIVATION',
  'GATHER_PORTAL_REGISTRATION',
])

class CheckFailed extends Error {}
function check(ok, message) {
  if (!ok) throw new CheckFailed(message)
}

async function privateFile(path, label) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(
    () => {
      throw new CheckFailed('Cannot open ' + label + '. Check the path and avoid symbolic links.')
    },
  )
  try {
    const stat = await file.stat()
    check(stat.isFile() && stat.size <= 65536, 'Expected a regular ' + label + ' up to 64 KiB.')
    check(!(stat.mode & 0o077), 'Restrict ' + label + ' to the owner with chmod 600.')
    return await file.readFile('utf8')
  } finally {
    await file.close()
  }
}

function readSettings(text) {
  // Restrict the input to literal assignments so our interpretation cannot
  // silently diverge from Compose variable interpolation.
  const settings = Object.create(null)
  for (const [i, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const match = /^([A-Z][A-Z0-9_]*)=(?:'([^']*)'|([^\s'"$`\\]*))$/.exec(line)
    check(
      match && known.has(match[1]),
      'Check line ' + (i + 1) + '. Use the generated Compose keys and literal values.',
    )
    const [, key, quoted, plain] = match
    check(!(key in settings), 'Remove the duplicate entry for ' + key + '.')
    settings[key] = quoted ?? plain
  }
  for (const key of known) {
    check(
      process.env[key] === undefined || process.env[key] === (settings[key] ?? ''),
      'Unset the shell override for ' + key + ' before using the Compose file.',
    )
  }
  return settings
}

function validHost(value, rehearsal) {
  if (!value || !URL.canParse(value) || !value.startsWith('https://') || /[\s?#\\]/.test(value))
    return false
  const url = new URL(value)
  const host = url.hostname.replace(/\.$/, '')
  const authority = value.split('/')[2]
  if (!host || !authority || url.username || url.password || authority.includes('@')) return false
  if (rehearsal && host.endsWith('.invalid')) return true
  return (
    !/(^|\.)(localhost|invalid|example|test|example\.(com|net|org))$/.test(host) &&
    !/^(127\.|0\.0\.0\.0$|\[::1?\]$)/.test(host)
  )
}

function validate(settings, flags) {
  const {
    APP_ORIGIN: origin,
    GATHER_HTTP_PORT: port,
    SETUP_CODE: setup,
    GATHER_MESSAGE_URL: endpoint,
    GATHER_MESSAGE_TOKEN: token,
  } = settings
  check(
    validHost(origin, flags.rehearsal) && new URL(origin).origin === origin,
    'Set APP_ORIGIN to the exact HTTPS origin without a path, credentials or placeholder domain.',
  )
  check(
    !port || (/^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535),
    'Choose a GATHER_HTTP_PORT between 1 and 65535.',
  )
  check(
    !!setup === !!flags.setup,
    flags.setup
      ? 'A new installation needs SETUP_CODE. For a migrated church omit --setup.'
      : 'Remove SETUP_CODE after account creation or use --setup for first installation.',
  )
  check(!setup || setup.length <= 512, 'Shorten SETUP_CODE to at most 512 characters.')
  check(
    !!endpoint === !!token,
    'Provide GATHER_MESSAGE_URL and GATHER_MESSAGE_TOKEN together or leave both empty.',
  )
  check(
    !endpoint || validHost(endpoint, flags.rehearsal),
    'Use an HTTPS GATHER_MESSAGE_URL without credentials, a query, a fragment or a placeholder host.',
  )
  const {
    GATHER_MESSAGE_RATES: rates,
    GATHER_MESSAGE_LIMIT: limit,
    GATHER_RECEIPT_TOKEN: receipt,
  } = settings
  for (const key of ['GATHER_PORTAL_ACTIVATION', 'GATHER_PORTAL_REGISTRATION'])
    check(
      !settings[key] || ['true', 'false'].includes(settings[key]),
      'Choose true or false for ' + key + '.',
    )
  check(
    !(settings.GATHER_PORTAL_ACTIVATION === 'true' || receipt) || token,
    'Activation and provider receipts require a messaging gateway.',
  )
  check(
    !limit || (rates && Number.isFinite(Number(limit)) && Number(limit) > 0),
    'Provide rates and a positive GATHER_MESSAGE_LIMIT.',
  )
  if (rates) {
    let value
    try {
      value = JSON.parse(rates)
    } catch {}
    check(
      value &&
        Object.keys(value).length === 3 &&
        ['SMS', 'WhatsApp', 'Email'].every((c) => Number.isFinite(value[c]) && value[c] >= 0),
      'Check GATHER_MESSAGE_RATES. Provide nonnegative SMS, WhatsApp and Email prices.',
    )
  }
  const seen = new Set()
  for (const key of [
    ...credentials,
    'QR_SECRET',
    ...(setup ? ['SETUP_CODE'] : []),
    ...(token ? ['GATHER_MESSAGE_TOKEN'] : []),
    ...(receipt ? ['GATHER_RECEIPT_TOKEN'] : []),
  ]) {
    const value = settings[key]
    check(
      value &&
        value.length >= 32 &&
        !/\s|replace[_-]?with|change[_-]?me|placeholder|^(.{1,8})\1+$/i.test(value),
      'Check ' +
        key +
        '. Use a private random value of at least 32 characters without spaces. Preserve any existing issuer.',
    )
    check(
      !credentials.includes(key) || /^[a-f0-9]+$/i.test(value),
      'Use hexadecimal characters in ' + key + '.',
    )
    check(!seen.has(value), 'Use independent credentials. ' + key + ' repeats another secret.')
    seen.add(value)
  }
}

async function probe(origin, setup) {
  check(
    process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0',
    'Enable TLS certificate verification before live checks.',
  )
  for (const path of ['health', 'ready', 'workspace', 'bootstrap']) {
    let passed = false
    try {
      const response = await fetch(origin + '/api/' + path, {
        method: 'GET',
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      })
      if (
        response.status === (path === 'bootstrap' ? 401 : 200) &&
        /^application\/json\b/i.test(response.headers.get('content-type') || '') &&
        /\bno-store\b/i.test(response.headers.get('cache-control') || '')
      ) {
        if (path === 'bootstrap') passed = true
        else {
          const body = await response.json()
          passed =
            path === 'workspace'
              ? body.mode === 'production' && body.configured === !setup
              : body.ok === true
        }
      }
      if (!response.bodyUsed) await response.body?.cancel()
    } catch {
      // Fetch and JSON errors can embed remote data. Report only the failed check.
    }
    check(
      passed,
      'Check /api/' +
        path +
        ' over HTTPS. Verify the proxy, expected workspace state and server readiness.',
    )
    console.log('Passed /api/' + path)
  }
}

async function main() {
  const { values: flags } = parseArgs({ options, allowPositionals: false })
  if (flags.help) return console.log(usage)
  check(!(flags.rehearsal && flags.live !== undefined), 'Rehearsals cannot run live checks.')
  check(
    !(flags.setup && flags['issuer-file'] !== undefined),
    'Compare the original issuer only for an existing church.',
  )
  const settings = readSettings(await privateFile(flags.file, 'Compose file'))
  validate(settings, flags)
  if (flags['issuer-file'] !== undefined) {
    const issuer = (await privateFile(flags['issuer-file'], 'issuer key')).trim()
    check(
      issuer === settings.QR_SECRET,
      'QR_SECRET does not match the original issuer. Restore the correct key before proceeding.',
    )
    console.log('Issuer key matches.')
  }
  console.log('Configuration passed for ' + (flags.setup ? 'first setup.' : 'an existing church.'))
  console.log(
    settings.GATHER_MESSAGE_URL
      ? 'Message provider configured. Delivery was not tested.'
      : 'External messaging disabled.',
  )
  if (flags.live !== undefined) {
    check(flags.live === settings.APP_ORIGIN, 'The --live origin must exactly match APP_ORIGIN.')
    await probe(flags.live, !!flags.setup)
    console.log('Live HTTPS checks passed.')
  } else console.log('Local checks only. No network requests were sent.')
}

main().catch((error) => {
  console.error(
    error instanceof CheckFailed
      ? error.message
      : 'Preflight failed. Check the files and run npm run preflight -- --help.',
  )
  process.exitCode = 1
})
