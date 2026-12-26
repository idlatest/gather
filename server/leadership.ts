import { buildIntelligence } from './intelligence'
import { z } from 'zod'
import {
  buildLeadershipReport,
  completedPeriods,
  type LeadershipReport,
  type ReportPeriod,
  type SavedReport,
} from '../shared/leadership'
import type { User } from '../shared/types'
import type { Query } from './database'
import { audit, bootstrap, ensure, isAdmin, lagosDay } from './store'

const scheduler: User = { id: 'system:leadership', name: 'Gather scheduler', role: 'system' }
const reportId = ({ kind, end }: ReportPeriod) => kind + '-' + end
const refresh = z
  .object({
    id: z.string().regex(/^(weekly|monthly)-\d{4}-\d{2}-\d{2}$/),
    version: z.number().int().positive(),
  })
  .strict()
const changed = 'This report changed. Refresh and review the latest version.'

export async function leadershipSchema(sql: Query) {
  await sql.run(`CREATE TABLE IF NOT EXISTS leadership_reports (
    id TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0),
    kind TEXT NOT NULL CHECK(kind IN ('weekly','monthly')),
    starts_on TEXT NOT NULL, ends_on TEXT NOT NULL, generated_at TEXT NOT NULL,
    data TEXT NOT NULL, PRIMARY KEY (id,version),
    CHECK (starts_on<=ends_on AND id=kind || '-' || ends_on)
  )`)
}

// Callers hold the database write transaction for the entire calculation.
// The input snapshot stays in memory. Only the resulting aggregates are archived.
const source = (sql: Query) => bootstrap(sql, scheduler, new Map(), false, 0)

export async function intelligenceReport(sql: Query, user: User) {
  ensure(isAdmin(user) || user.role === 'pastor', 'Not authorized', 403)
  const report = buildIntelligence(await source(sql), lagosDay())
  await audit(sql, user, 'Intelligence report viewed', report.through)
  return report
}

async function save(
  sql: Query,
  user: User,
  period: ReportPeriod,
  version: number,
  report: LeadershipReport,
): Promise<SavedReport> {
  const id = reportId(period)
  const generatedAt = new Date().toISOString()
  const inserted = await sql.run(
    `INSERT INTO leadership_reports (id,version,kind,starts_on,ends_on,generated_at,data)
     VALUES (?,?,?,?,?,?,?) ON CONFLICT (id,version) DO NOTHING`,
    [id, version, period.kind, period.start, period.end, generatedAt, JSON.stringify(report)],
  )
  ensure(inserted === 1, changed, 409)
  await audit(
    sql,
    user,
    version === 1 ? 'Leadership report generated' : 'Leadership report refreshed',
    id + ' · v' + version,
  )
  return { id, generatedAt, version, report }
}

export async function ensureReports(sql: Query, today = lagosDay()) {
  // Start at the latest closed week and month on first use. After an outage,
  // cover gaps since that first publication, most recent first. A small batch
  // bounds work under the write lock and later checks resume where we left off.
  const history = await sql.all<{ id: string; kind: ReportPeriod['kind']; ends_on: string }>(
    'SELECT id,kind,ends_on FROM leadership_reports WHERE version=1 ORDER BY ends_on ASC',
  )
  const published = new Set(history.map((row) => row.id))
  const missing: ReportPeriod[] = []
  for (const latest of completedPeriods(today)) {
    const first = history.find((row) => row.kind === latest.kind)?.ends_on ?? latest.end
    let period = latest
    let added = 0
    while (period.end >= first && added < 3) {
      if (!published.has(reportId(period))) {
        missing.push(period)
        added++
      }
      period = completedPeriods(period.start).find((row) => row.kind === latest.kind)!
    }
  }
  if (!missing.length) return
  const [configured] = await sql.all(
    `SELECT 1 FROM settings WHERE (key_name='mode' AND value='demo')
     OR (key_name='churchName' AND value<>'') LIMIT 1`,
  )
  if (!configured) return
  const data = await source(sql)
  for (const period of missing)
    await save(sql, scheduler, period, 1, buildLeadershipReport(data, period, today))
}

export async function listReports(sql: Query, user: User) {
  ensure(isAdmin(user) || user.role === 'pastor', 'Not authorized', 403)
  const rows = await sql.all<{ id: string; version: number; generated_at: string; data: string }>(
    `SELECT id,version,generated_at,data FROM leadership_reports r
     WHERE version=(SELECT MAX(version) FROM leadership_reports WHERE id=r.id)
     ORDER BY ends_on DESC,kind DESC`,
  )
  const reports: SavedReport[] = rows.map(({ id, version, generated_at, data }) => ({
    id,
    version,
    generatedAt: generated_at,
    report: JSON.parse(data),
  }))
  await audit(sql, user, 'Leadership reports viewed', reports.length + ' reports')
  return { reports }
}

export async function regenerateReport(sql: Query, user: User, body: unknown) {
  ensure(isAdmin(user), 'Not authorized', 403)
  const { id, version } = refresh.parse(body)
  const [latest] = await sql.all<{
    kind: ReportPeriod['kind']
    starts_on: string
    ends_on: string
    version: number
  }>(
    'SELECT kind,starts_on,ends_on,version FROM leadership_reports WHERE id=? ORDER BY version DESC LIMIT 1',
    [id],
  )
  ensure(latest, 'Report not found.', 404)
  ensure(latest.version === version, changed, 409)
  const period = { kind: latest.kind, start: latest.starts_on, end: latest.ends_on }
  const today = lagosDay()
  ensure(period.end < today, 'Only completed periods can be refreshed.', 409)
  return save(sql, user, period, version + 1, buildLeadershipReport(await source(sql), period, today))
}
