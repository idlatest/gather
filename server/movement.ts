import { z } from 'zod'
import type { Departures } from '../shared/comparison'
import { comparisonError } from '../shared/comparison'
import type { Milestone, User } from '../shared/types'
import type { Query } from './database'
import { ensure, isAdmin, lagosDay, rows } from './store'

// Read only the departure events. Do not send names, reasons, actor or even
// member IDs to the browser for this aggregate.
export async function membershipMovement(sql: Query, user: User, query: unknown): Promise<Departures> {
  ensure(isAdmin(user) || user.role === 'pastor', 'Not authorized', 403)
  const { start, end, prior } = z
    .object({ start: z.iso.date(), end: z.iso.date(), prior: z.iso.date() })
    .strict()
    .parse(query)
  ensure(
    !comparisonError({ start, end }, lagosDay()) &&
      prior < start &&
      Date.parse(start) - Date.parse(prior) <= 366 * 86400000,
    'Choose consecutive periods of up to 366 days.',
  )
  const result: Departures = { current: { transfers: 0, exits: 0 }, prior: { transfers: 0, exits: 0 } }
  const milestones = await rows<Milestone>(
    sql,
    `SELECT data FROM milestones WHERE data LIKE '%"Transfer"%' OR data LIKE '%"Exit"%'`,
  )
  const counted = new Set<string>()
  for (const item of milestones) {
    if ((item.kind !== 'Transfer' && item.kind !== 'Exit') || item.date < prior || item.date > end)
      continue
    const period = item.date >= start ? 'current' : 'prior'
    const key = JSON.stringify([period, item.memberId, item.kind])
    if (counted.has(key)) continue
    counted.add(key)
    result[period][item.kind === 'Exit' ? 'exits' : 'transfers']++
  }
  return result
}
