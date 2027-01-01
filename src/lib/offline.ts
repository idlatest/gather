import { departed } from '../../shared/types'
import { serviceForDesk } from '../../shared/schedules'
import { openDB, type DBSchema } from 'idb'
import type { Bootstrap, CheckIn, SyncResult } from '../../shared/types'

type Sealed = { iv: Uint8Array<ArrayBuffer>; ciphertext: ArrayBuffer }
type Snapshot = Sealed & { owner: string; expiresAt: number; revision: string }
type Entry = Sealed & { owner: string; slot: string; id: string }
interface StationDB extends DBSchema {
  keys: { key: string; value: CryptoKey }
  station: { key: string; value: Snapshot }
  queue: { key: string; value: Entry; indexes: { owner: string } }
}

function connect() {
  return openDB<StationDB>('church-checkin', 1, {
    upgrade(db) {
      db.createObjectStore('keys')
      db.createObjectStore('station')
      db.createObjectStore('queue', { keyPath: 'slot' }).createIndex('owner', 'owner')
    },
  })
}

let connection: ReturnType<typeof connect> | undefined
function database() {
  if (typeof indexedDB === 'undefined' || !globalThis.crypto?.subtle) {
    throw new Error('Check-in requires a secure browser with local storage enabled.')
  }
  return (connection ??= connect().catch((error) => {
    connection = undefined
    throw error
  }))
}

// Keep a non-exportable key in the browser. Associated data binds encrypted
// payloads to their operator and purpose, including the offline expiry.
async function deviceKey() {
  const db = await database()
  const existing = await db.get('keys', 'device')
  if (existing) return existing
  const candidate = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ])
  const tx = db.transaction('keys', 'readwrite')
  const key = await tx.store.get('device')
  if (!key) await tx.store.add(candidate, 'device')
  await tx.done
  return key ?? candidate
}

const encoder = new TextEncoder()
async function digest(value: string) {
  const bytes = await crypto.subtle.digest('SHA-256', encoder.encode(value))
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function seal(key: CryptoKey, context: string, value: unknown): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(context) },
    key,
    encoder.encode(JSON.stringify(value)),
  )
  return { iv, ciphertext }
}

async function unseal<T>(key: CryptoKey, context: string, value: Sealed): Promise<T> {
  const decoded = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: value.iv, additionalData: encoder.encode(context) },
    key,
    value.ciphertext,
  )
  return JSON.parse(new TextDecoder().decode(decoded)) as T
}

let browserId: string | undefined
// Stable across reloads, account changes and tabs on this browser. This is not an access credential.
export function stationId() {
  if (browserId) return browserId
  if (!globalThis.crypto?.randomUUID) return
  const key = 'gather-station-id'
  try {
    const previous = window.localStorage.getItem(key)
    if (
      previous &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(previous)
    )
      return (browserId = previous)
    browserId = crypto.randomUUID()
    window.localStorage.setItem(key, browserId)
  } catch {
    browserId ??= crypto.randomUUID()
  }
  return browserId
}

let station: string | undefined
export function stationName(): string {
  if (station) return station
  const generated = 'Station ' + (stationId()?.slice(0, 8).toUpperCase() ?? 'offline')
  try {
    station = window.localStorage.getItem('church-station') || generated
    window.localStorage.setItem('church-station', station)
  } catch {
    station = generated
  }
  return station
}

function publicRecord({ id, eventId, memberId, at, station, stationId, method }: CheckIn): CheckIn {
  return { id, eventId, memberId, at, station, ...(stationId && { stationId }), method }
}

const lagosDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Lagos' })
const expired = () => new Error('Sign in again to use this check-in station.')
const duplicate = () => new Error('Already checked in for this service.')

// Never reuse queued records across installations, even if usernames match.
// Earlier demo profiles retain their original local queue identifiers.
export const stationOwner = (data: Bootstrap) =>
  data.workspace && !data.demo
    ? JSON.stringify([data.workspace.workspaceId, data.user.id])
    : data.user.id

function roster(data: Bootstrap): Bootstrap {
  const today = lagosDay.format()
  const todayIds = new Set(data.events.filter((e) => e.date === today).map((e) => e.id))
  return {
    user: { id: data.user.id, name: data.user.name, role: 'attendance' },
    demo: data.demo,
    workspace: data.workspace,
    desk: data.desk,
    expiresAt: data.expiresAt,
    members: data.members.map((m) => ({
      id: m.id,
      publicId: m.publicId,
      firstName: m.firstName,
      surname: m.surname,
      qrHash: m.qrHash,
      registrationType: m.registrationType,
      registrationDate: m.registrationDate,
      status: m.status,
      department: m.department,
    })),
    events: data.events.map(serviceForDesk),
    attendance: data.attendance.filter((row) => todayIds.has(row.eventId)).map(publicRecord),
    tasks: [],
    officers: [],
    audit: [],
  }
}

async function snapshot(data: Bootstrap): Promise<Snapshot> {
  const owner = stationOwner(data)
  const expiresAt = data.expiresAt
  const revision = crypto.randomUUID()
  const encrypted = await seal(await deviceKey(), JSON.stringify([owner, expiresAt, revision]), data)
  return { owner, expiresAt, revision, ...encrypted }
}

let latestSave = 0

export async function saveStation(data: Bootstrap): Promise<void> {
  if (
    data.user.mustChangePassword ||
    !['system', 'admin', 'attendance'].includes(data.user.role) ||
    !(data.expiresAt > Date.now())
  ) {
    return clearStation()
  }
  const generation = ++latestSave
  const db = await database()
  const previous = await db.get('station', 'active')
  const next = await snapshot(roster(data))
  const tx = db.transaction('station', 'readwrite')
  const current = await tx.store.get('active')
  // Logout or a new account may supersede a slow roster encryption, including
  // changes made by another tab sharing this browser profile.
  if (generation === latestSave && previous?.owner === current?.owner) {
    await tx.store.put(next, 'active')
  }
  await tx.done
}

// Pending operations survive logout or session expiry. Only a subsequent
// authorized login for the same operator can submit them to the server.
export async function clearStation(): Promise<void> {
  latestSave++
  await (await database()).delete('station', 'active')
}

async function active(owner?: string) {
  const db = await database()
  const saved = await db.get('station', 'active')
  if (!saved || (owner && saved.owner !== owner)) return null
  if (!(saved.expiresAt > Date.now())) {
    const tx = db.transaction('station', 'readwrite')
    if ((await tx.store.get('active'))?.revision === saved.revision) await tx.store.delete('active')
    await tx.done
    return null
  }
  return saved
}

async function decode(saved: Snapshot) {
  const context = JSON.stringify([saved.owner, saved.expiresAt, saved.revision])
  return unseal<Bootstrap>(await deviceKey(), context, saved)
}

export async function restoreStation(): Promise<Bootstrap | null> {
  // An in-flight refresh may replace the roster as the network disconnects.
  // Retry a newer snapshot only for the same owner. Never cross a sign-out.
  let saved = await active()
  while (saved) {
    const data = await decode(saved)
    const latest = await active(saved.owner)
    if (latest?.revision === saved.revision) return data
    saved = latest
  }
  return null
}

async function queued(owner: string) {
  if (!(await active(owner))) return []
  const db = await database()
  const [entries, key] = await Promise.all([db.getAllFromIndex('queue', 'owner', owner), deviceKey()])
  const rows = await Promise.all(
    entries.map(async (entry) => ({
      entry,
      record: await unseal<CheckIn>(key, JSON.stringify([owner, entry.slot, entry.id]), entry),
    })),
  )
  if (!(await active(owner))) return []
  return rows.sort((a, b) => a.record.at.localeCompare(b.record.at))
}

export async function pendingCheckIns(userId: string): Promise<CheckIn[]> {
  return (await queued(userId)).map(({ record }) => publicRecord(record))
}

export async function recordCheckIn(
  userId: string,
  eventId: string,
  input: { memberId: string } | { token: string },
): Promise<CheckIn> {
  const db = await database()
  const token = 'token' in input ? input.token.trim() : undefined
  const hash = token ? await digest(token) : undefined
  for (;;) {
    const saved = await active(userId)
    if (!saved) throw expired()
    const data = await decode(saved)
    if (data.desk?.paused) throw new Error('Station paused. Contact an administrator.')
    const event = data.events.find((item) => item.id === eventId)
    if (!event) throw new Error('Choose an available service.')
    if (event.register?.status === 'closed') throw new Error('Register closed. Request a correction.')
    const now = new Date()
    if (event.date !== lagosDay.format(now))
      throw new Error('Only today’s services are open for check-in.')
    const person = data.members.find((member) =>
      'memberId' in input ? member.id === input.memberId : hash && member.qrHash === hash,
    )
    if (!person || departed(person)) {
      throw new Error('No eligible member found. Check the card or use manual search.')
    }
    const memberId = person.id
    if (data.attendance.some((r) => r.eventId === eventId && r.memberId === memberId)) throw duplicate()
    const record: CheckIn = {
      id: crypto.randomUUID(),
      eventId,
      memberId,
      at: now.toISOString(),
      station: data.desk?.name ?? stationName(),
      ...(data.desk && { stationId: data.desk.id }),
      method: token ? 'QR' : 'Manual',
      ...(token && { token }),
    }
    const slot = await digest(JSON.stringify([userId, eventId, memberId]))
    const encrypted = await seal(await deviceKey(), JSON.stringify([userId, slot, record.id]), record)

    // WebCrypto must finish outside IndexedDB's short-lived transaction.
    // Recheck the snapshot under the write lock in case another tab synced.
    const tx = db.transaction(['station', 'queue'], 'readwrite', { durability: 'strict' })
    const current = await tx.objectStore('station').get('active')
    if (current?.revision !== saved.revision) continue
    if (current.expiresAt <= Date.now()) throw expired()
    const queue = tx.objectStore('queue')
    if (await queue.getKey(slot)) throw duplicate()
    await queue.add({ slot, owner: userId, id: record.id, ...encrypted })
    await tx.done
    return publicRecord(record)
  }
}

type Batch = Awaited<ReturnType<typeof queued>>

async function reconcile(owner: string, batch: Batch, results: SyncResult[]) {
  const byId = new Map(results.map((result) => [result.id, result]))
  const canonical: CheckIn[] = []
  for (const { record } of batch) {
    const result = byId.get(record.id)
    if (result?.status === 'rejected') continue
    if (
      !result ||
      !['accepted', 'duplicate'].includes(result.status) ||
      !result.record ||
      result.record.memberId !== record.memberId ||
      result.record.eventId !== record.eventId
    ) {
      throw new Error('Incomplete sync reply. Check-ins retained for retry.')
    }
    canonical.push(publicRecord(result.record))
  }

  const db = await database()
  for (;;) {
    const saved = await active(owner)
    if (!saved) throw expired()
    const data = await decode(saved)
    for (const row of canonical) {
      if (!data.attendance.some((r) => r.eventId === row.eventId && r.memberId === row.memberId)) {
        data.attendance.push(row)
      }
    }
    const next = await snapshot(data)
    // Store server confirmations and remove acknowledged operations together.
    // A crash before commit safely replays the same operation IDs.
    const tx = db.transaction(['station', 'queue'], 'readwrite', { durability: 'strict' })
    const snapshots = tx.objectStore('station')
    if ((await snapshots.get('active'))?.revision !== saved.revision) continue
    const queue = tx.objectStore('queue')
    for (const { entry } of batch) {
      if ((await queue.get(entry.slot))?.id === entry.id) await queue.delete(entry.slot)
    }
    await snapshots.put(next, 'active')
    await tx.done
    return
  }
}

async function flush(userId: string): Promise<SyncResult[]> {
  const rows = await queued(userId)
  const outcomes: SyncResult[] = []
  for (let start = 0; start < rows.length; start += 50) {
    const batch = rows.slice(start, start + 50)
    const saved = await active(userId)
    if (!saved) throw expired()
    const station = await decode(saved)
    const response = await fetch('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: station.user.id,
        workspaceId: station.workspace?.workspaceId,
        records: batch.map(({ record }) => record),
      }),
      signal: AbortSignal.timeout(15000),
    })
    if (!response.ok) {
      const body = await response.json().catch(() => null)
      throw Object.assign(new Error(body?.error || 'Sync failed. Check-ins retained for retry.'), {
        status: response.status,
      })
    }
    const { results } = (await response.json()) as { results: SyncResult[] }
    if (!Array.isArray(results) || results.length !== batch.length) {
      throw new Error('Incomplete sync reply. Check-ins retained for retry.')
    }
    await reconcile(userId, batch, results)
    // Show the original member and service on a rejection without ever putting
    // a pending credential into React state or counting it as a confirmed visit.
    const submitted = new Map(batch.map(({ record }) => [record.id, record]))
    for (const result of results) {
      const row = submitted.get(result.id)
      outcomes.push(
        result.status === 'rejected' && row ? { ...result, record: publicRecord(row) } : result,
      )
    }
  }
  return outcomes
}

const syncing = new Map<string, Promise<SyncResult[]>>()
export function syncStation(userId: string): Promise<SyncResult[]> {
  const inflight = syncing.get(userId)
  if (inflight) return inflight
  const request = flush(userId).finally(() => syncing.delete(userId))
  syncing.set(userId, request)
  return request
}
