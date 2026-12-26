// Generate bootstrap credentials locally without printing them or replacing an existing configuration.
import { randomBytes } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const arg = process.argv[2]
if (!arg || !URL.canParse(arg) || new URL(arg).protocol !== 'https:' || new URL(arg).origin !== arg) {
  throw Error('Supply an exact HTTPS origin, for example https://members.example.org')
}
const secret = () => randomBytes(32).toString('hex')
const [flag, source] = process.argv.slice(3)
if (process.argv.length !== 3 && (process.argv.length !== 5 || flag !== '--from-local' || !source)) {
  throw Error('Expected an HTTPS origin with an optional --from-local directory')
}
let issuer
if (source) {
  issuer = (await readFile(join(source, 'gather.sqlite.key'), 'utf8')).trim()
  if (!/^[A-Za-z0-9_-]{43}$/.test(issuer)) throw Error('Invalid local issuer key')
}
const settings = {
  APP_ORIGIN: arg,
  GATHER_HTTP_PORT: '3200',
  GATHER_POSTGRES_PASSWORD: secret(),
  GATHER_DB_PASSWORD: secret(),
  GATHER_REDIS_PASSWORD: secret(),
  QR_SECRET: issuer ?? secret(),
  ...(!source && { SETUP_CODE: secret() }),
}
const contents = Object.entries(settings)
  .map(([key, value]) => key + '=' + value)
  .join('\n')
await writeFile('.env.compose', contents + '\n', { flag: 'wx', mode: 0o600 })
console.log(
  'Created private .env.compose. Back up the credentials and follow ' +
    (source ? 'docs/compose-migration.md' : 'docs/deployment.md') +
    '.',
)
