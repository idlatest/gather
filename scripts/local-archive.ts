import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto'
import { createReadStream } from 'node:fs'
import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  rm,
  rmdir,
  unlink,
  writeFile,
  type FileHandle,
} from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { backup, DatabaseSync } from 'node:sqlite'
import { Writable } from 'node:stream'
import { issuerFile, liveFile } from '../server/config'
import { digest } from '../server/identity'

// Version 1 has a fixed header (magic, salt, IV), ciphertext (43-byte issuer
// followed by an SQLite snapshot), then a 16-byte GCM authentication tag.
const magic = Buffer.from('GATHER01')
const saltSize = 16,
  ivSize = 12,
  issuerSize = 43,
  tagSize = 16
const headerSize = magic.length + saltSize + ivSize
const privateFile = { mode: 0o600, flag: 'wx' } as const

function localOnly(env: NodeJS.ProcessEnv) {
  if (
    env.NODE_ENV === 'production' ||
    env.DATABASE_URL ||
    env.REDIS_URL ||
    (env.GATHER_MODE && env.GATHER_MODE !== 'local')
  ) {
    throw Error('This command is only for the local SQLite workspace.')
  }
}
function checkPassphrase(pass: string) {
  if (pass.length > 1024 || [...pass.trim()].length < 16 || /[\0\r\n]/.test(pass))
    throw Error('Use one long passphrase of at least 16 characters, up to 1024.')
}
async function derive(pass: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(pass, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  )
}

export async function readPassphrase(confirm: boolean) {
  const input = process.stdin
  if (!input.isTTY) {
    input.setEncoding('utf8')
    let text = ''
    for await (const chunk of input) {
      text += chunk
      if (text.length > 1026) throw Error('Passphrase too long.')
    }
    return text.replace(/\r?\n$/, '')
  }
  // In terminal mode readline switches off terminal echo. Discard its rendering
  // as well, including redraws when text is pasted or edited.
  const sink = new Writable({
    write(_chunk, _enc, done) {
      done()
    },
  })
  const reader = createInterface({ input, output: sink, terminal: true, historySize: 0 })
  const signal = new AbortController()
  reader.on('SIGINT', () => signal.abort())
  async function hidden(prompt: string) {
    process.stderr.write(prompt)
    try {
      return await reader.question('', { signal: signal.signal })
    } finally {
      process.stderr.write('\n')
    }
  }
  try {
    const pass = await hidden('Archive passphrase (input hidden)  ')
    checkPassphrase(pass)
    if (confirm && (await hidden('Confirm passphrase (input hidden)  ')) !== pass)
      throw Error('Passphrases do not match.')
    return pass
  } finally {
    reader.close()
    sink.end()
  }
}

async function regularFile(path: string) {
  if (!(await lstat(path)).isFile())
    throw Error('Expected a regular file, not a directory or symbolic link.')
}

function verifySnapshot(path: string, issuer: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(issuer)) throw Error('Invalid QR issuer key.')
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;')
    if (
      db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok' ||
      db.prepare('PRAGMA foreign_key_check').get()
    )
      throw Error('SQLite integrity verification failed.')
    const settings = db.prepare('SELECT value FROM settings WHERE key_name=?')
    const setting = (key: string) => settings.get(key)?.value
    if (
      setting('mode') !== 'local' ||
      !setting('workspaceId') ||
      !setting('churchName') ||
      !db.prepare("SELECT id FROM accounts WHERE role='system' AND disabled=0 LIMIT 1").get()
    )
      throw Error('Expected a configured local church with an active owner.')
    if (setting('issuer') !== digest(issuer)) throw Error('QR issuer key does not match this database.')
  } finally {
    db.close()
  }
}

async function writePrivate(path: string, write: (file: FileHandle) => Promise<void>) {
  const file = await open(path, 'wx', 0o600)
  try {
    try {
      await write(file)
      await file.sync()
    } finally {
      await file.close()
    }
  } catch (error) {
    await unlink(path)
    throw error
  }
}

export async function backupLocal(output: string, pass: string, env = process.env) {
  localOnly(env)
  checkPassphrase(pass)
  const source = liveFile(env),
    keyFile = issuerFile(source)
  await Promise.all([regularFile(source), regularFile(keyFile)])
  const issuer = (await readFile(keyFile, 'utf8')).trim()
  const work = await mkdtemp(join(dirname(source), '.backup-'))
  try {
    const snapshot = join(work, 'snapshot.sqlite')
    // Restrict access before SQLite opens its destination, independent of umask.
    await writeFile(snapshot, '', privateFile)
    const db = new DatabaseSync(source, { readOnly: true })
    try {
      await backup(db, snapshot)
    } finally {
      db.close()
    }
    verifySnapshot(snapshot, issuer)
    const salt = randomBytes(saltSize),
      iv = randomBytes(ivSize)
    const header = Buffer.concat([magic, salt, iv])
    const key = await derive(pass, salt)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    key.fill(0)
    cipher.setAAD(header)
    await writePrivate(resolve(output), async (file) => {
      await file.writeFile(header)
      await file.writeFile(cipher.update(issuer, 'ascii'))
      for await (const chunk of createReadStream(snapshot)) await file.writeFile(cipher.update(chunk))
      await file.writeFile(Buffer.concat([cipher.final(), cipher.getAuthTag()]))
    })
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

// Read an exact span, declining shorter reads if an archive is truncated.
async function span(file: FileHandle, position: number, size: number) {
  const data = Buffer.alloc(size)
  let offset = 0
  while (offset < size) {
    const { bytesRead } = await file.read(data, offset, size - offset, position + offset)
    if (!bytesRead) throw Error('Incomplete archive.')
    offset += bytesRead
  }
  return data
}

async function unpack(file: FileHandle, pass: string, dbPath: string) {
  const { size } = await file.stat()
  const end = size - tagSize
  if (end <= headerSize + issuerSize) throw Error('Incomplete archive.')
  const header = await span(file, 0, headerSize)
  if (!header.subarray(0, magic.length).equals(magic)) throw Error('Not a supported Gather archive.')
  const salt = header.subarray(magic.length, magic.length + saltSize)
  const key = await derive(pass, salt)
  const decrypt = createDecipheriv('aes-256-gcm', key, header.subarray(-ivSize))
  key.fill(0)
  decrypt.setAAD(header)
  decrypt.setAuthTag(await span(file, end, tagSize))
  const issuer = decrypt.update(await span(file, headerSize, issuerSize)).toString('utf8')
  // Stage untrusted bytes privately. Do not open them in SQLite or publish
  // any restored file until the entire archive authenticates.
  await writePrivate(dbPath, async (dest) => {
    for (let offset = headerSize + issuerSize; offset < end; offset += 65536) {
      const bytes = await span(file, offset, Math.min(end - offset, 65536))
      await dest.writeFile(decrypt.update(bytes))
    }
    try {
      decrypt.final()
    } catch {
      throw Error('Incorrect passphrase or damaged archive.')
    }
  })
  verifySnapshot(dbPath, issuer)
  return issuer
}

export async function restoreLocal(input: string, destination: string, pass: string, env = process.env) {
  localOnly(env)
  checkPassphrase(pass)
  if (!destination.trim()) throw Error('Specify a new directory for recovery.')
  await regularFile(input)
  const target = resolve(destination)
  const work = await mkdtemp(join(dirname(target), '.gather-restore-'))
  try {
    const dbPath = liveFile({ GATHER_DATA_DIR: work })
    const archive = await open(input, 'r')
    try {
      const issuer = await unpack(archive, pass, dbPath)
      await writePrivate(issuerFile(dbPath), (file) => file.writeFile(issuer, 'ascii'))
    } finally {
      await archive.close()
    }
    // Exclusive directory creation and hard links never replace existing files.
    // Publish only the two verified files, excluding SQLite sidecars.
    const finalPath = liveFile({ GATHER_DATA_DIR: target })
    await mkdir(target, { mode: 0o700 })
    try {
      await link(dbPath, finalPath)
      try {
        await link(issuerFile(dbPath), issuerFile(finalPath))
      } catch (error) {
        await unlink(finalPath)
        throw error
      }
    } catch (error) {
      await rmdir(target)
      throw error
    }
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

export function reportFailure(error: unknown) {
  const code = (error as NodeJS.ErrnoException)?.code
  const message =
    code === 'EEXIST'
      ? 'The destination already exists. Choose a new path.'
      : code === 'ENOENT'
        ? 'Check the source files and destination parent directory.'
        : error instanceof Error
          ? error.message
          : 'Archive operation failed.'
  console.error(message)
  process.exitCode = 1
}
