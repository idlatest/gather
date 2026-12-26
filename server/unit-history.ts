import { randomUUID } from 'node:crypto'
import { fullName } from '../shared/analytics'
import type { Appointment, Member, UnitHistoryEntry } from '../shared/types'
import type { Query } from './database'
import { ensure, lagosDay, rows } from './store'

export async function unitHistorySchema(sql: Query) {
  await sql.run(
    'CREATE TABLE IF NOT EXISTS unit_history (id TEXT PRIMARY KEY, unit_id TEXT NOT NULL REFERENCES org_units(id), member_id TEXT NOT NULL REFERENCES members(id), recorded_at TEXT NOT NULL, data TEXT NOT NULL)',
  )
  await sql.run('CREATE INDEX IF NOT EXISTS unit_timeline ON unit_history(unit_id, recorded_at)')
}

// Keep a dated snapshot even after a profile is merged or the unit is renamed.
type RecordEntry = UnitHistoryEntry & { appointmentId?: string; through?: string }

export async function recordUnitEvent(
  sql: Query,
  unitId: string,
  member: Member,
  action: UnitHistoryEntry['action'],
  date: string,
  by: string,
  detail: string,
  appointment?: Appointment,
) {
  const entry: RecordEntry = {
    id: randomUUID(),
    memberId: member.id,
    memberName: fullName(member),
    action,
    date,
    by,
    detail,
    appointmentId: appointment?.id,
    through: appointment?.endDate,
  }
  await sql.run('INSERT INTO unit_history (id,unit_id,member_id,recorded_at,data) VALUES (?,?,?,?,?)', [
    entry.id,
    unitId,
    member.id,
    new Date().toISOString(),
    JSON.stringify(entry),
  ])
}

// The end date is inclusive. Derive scheduled expiries from the original durable
// appointment, unless an administrator ended the term early. No background job
// or write during a read transaction is needed for either view.
export async function unitHistory(sql: Query, id: string): Promise<UnitHistoryEntry[]> {
  ensure((await sql.all('SELECT id FROM org_units WHERE id=?', [id])).length, 'Group not found', 404)
  const entries = await rows<RecordEntry>(
    sql,
    'SELECT data FROM unit_history WHERE unit_id=? ORDER BY recorded_at DESC',
    [id],
  )
  const today = lagosDay()
  const closed = new Set(entries.filter((e) => e.action === 'Ended').map((e) => e.appointmentId))
  const history: UnitHistoryEntry[] = []
  for (const { appointmentId, through, ...entry } of entries) {
    if (entry.action === 'Appointed' && through) {
      if (through < today && !closed.has(appointmentId)) {
        history.push({
          ...entry,
          id: 'expired-' + entry.id,
          action: 'Ended',
          date: through,
          by: 'Scheduled expiry',
        })
      }
      entry.detail += ' · through ' + through
    }
    history.push(entry)
  }
  return history.sort((a, b) => b.date.localeCompare(a.date))
}
