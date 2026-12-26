import { z } from 'zod'
import type { Desk, DeskStatus, User } from '../shared/types'
import type { Query } from './database'
import { audit, ensure, isAdmin } from './store'

export async function stationSchema(sql: Query) {
  await sql.run(`CREATE TABLE IF NOT EXISTS checkin_stations (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, version INTEGER NOT NULL,
    paused INTEGER NOT NULL CHECK(paused IN (0,1)), last_seen TEXT NOT NULL,
    operator_id TEXT NOT NULL, event_id TEXT, pending INTEGER NOT NULL)`)
  await sql.run('CREATE UNIQUE INDEX IF NOT EXISTS station_label ON checkin_stations(LOWER(name))')
}
type Row = {
  id: string
  name: string
  version: number
  paused: number
  last_seen: string
  operator_id: string
  event_id: string | null
  pending: number
}
export const deskId = z.uuid()
const version = z.number().int().positive()
const label = z
  .string()
  .trim()
  .min(2)
  .max(48)
  .transform((v) => v.replace(/\s+/g, ' '))
function info(row: Row): Desk {
  return { id: row.id, name: row.name, paused: !!row.paused, version: row.version }
}
function defaultName(id: string) {
  return 'Station ' + id.slice(0, 8).toUpperCase()
}

export async function currentDesk(sql: Query, id: string): Promise<Desk> {
  const [row] = await sql.all<Row>('SELECT * FROM checkin_stations WHERE id=?', [id])
  return row ? info(row) : { id, name: defaultName(id), paused: false, version: 0 }
}
async function enroll(sql: Query, user: User, id: string) {
  const desk = await currentDesk(sql, id)
  if (desk.version) return desk
  for (const name of [defaultName(id), 'Station ' + id]) {
    const created = await sql.run(
      'INSERT INTO checkin_stations (id,name,version,paused,last_seen,operator_id,pending) VALUES (?,?,1,0,?,?,0) ON CONFLICT DO NOTHING',
      [id, name, new Date().toISOString(), user.id],
    )
    if (created) {
      await audit(sql, user, 'Station registered', name + ' · ' + id)
      return { ...desk, name, version: 1 }
    }
  }
  throw new Error('Unable to allocate station name')
}

// Station identifiers label a browser profile. Account access is checked separately.
// The queue must remain on the browser if an administrator has paused the station.
export async function acceptingDesk(sql: Query, user: User, id: string) {
  const desk = await enroll(sql, user, id)
  ensure(
    !desk.paused,
    'Station paused. Queued scans are kept on this device until an administrator resumes it.',
    423,
  )
  return desk
}

export async function pulse(sql: Query, user: User, workspaceId: string, input: unknown) {
  const body = z
    .object({
      id: deskId,
      workspaceId: z.string(),
      userId: z.string(),
      eventId: z.string().max(120).optional(),
      pending: z.number().int().min(0).max(1000000),
    })
    .strict()
    .parse(input)
  ensure(isAdmin(user) || user.role === 'attendance', 'Not authorized', 403)
  ensure(
    body.workspaceId === workspaceId && user.id === body.userId,
    'Station session changed. Refresh this device.',
    409,
  )
  if (body.eventId)
    ensure(
      (await sql.all('SELECT id FROM events WHERE id=?', [body.eventId])).length,
      'Service no longer available',
      409,
    )
  const desk = await enroll(sql, user, body.id)
  // A pulse is operational metadata. It must not invalidate every operator's roster.
  await sql.run(
    'UPDATE checkin_stations SET last_seen=?,operator_id=?,event_id=?,pending=? WHERE id=?',
    [new Date().toISOString(), user.id, body.eventId ?? null, body.pending, body.id],
  )
  return desk
}

export async function listDesks(sql: Query, user: User, accounts: Map<string, User>) {
  ensure(isAdmin(user), 'Not authorized', 403)
  const rows = await sql.all<Row>('SELECT * FROM checkin_stations ORDER BY LOWER(name)')
  const stations: DeskStatus[] = rows.map((row) => ({
    ...info(row),
    lastSeen: row.last_seen,
    operator: accounts.get(row.operator_id)?.name ?? row.operator_id,
    ...(row.event_id && { eventId: row.event_id }),
    pending: row.pending,
  }))
  return { stations, asOf: new Date().toISOString() }
}

export async function configureDesk(sql: Query, user: User, id: string, input: unknown) {
  ensure(isAdmin(user), 'Not authorized', 403)
  const update = z
    .object({ version, name: label.optional(), paused: z.boolean().optional() })
    .strict()
    .parse(input)
  const old = await currentDesk(sql, deskId.parse(id))
  ensure(old.version, 'Unknown station', 404)
  ensure(
    old.version === update.version,
    'This station changed. Check its current settings and try again.',
    409,
  )
  const name = update.name ?? old.name
  const paused = update.paused ?? old.paused
  ensure(name !== old.name || paused !== old.paused, 'Choose a change to save')
  const conflicts = await sql.all(
    'SELECT id FROM checkin_stations WHERE id<>? AND LOWER(name)=LOWER(?)',
    [id, name],
  )
  ensure(!conflicts.length, 'Another station uses this name.', 409)
  await sql.run('UPDATE checkin_stations SET name=?,paused=?,version=version+1 WHERE id=?', [
    name,
    Number(paused),
    id,
  ])
  if (name !== old.name) await audit(sql, user, 'Station renamed', [id, old.name, name].join(' · '))
  if (paused !== old.paused)
    await audit(sql, user, paused ? 'Station paused' : 'Station resumed', name + ' · ' + id)
  return { id, name, version: old.version + 1, paused }
}
