import { dayOffset } from '../shared/analytics'
import { escalationDays } from '../shared/care'
import type { Task, User } from '../shared/types'
import type { Query } from './database'
import { audit, lagosDay, rows } from './store'

const scheduler: User = { id: 'system:care', name: 'Gather scheduler', role: 'system' }

// Run under the common write lock. A new escalation is recorded only on a
// transition, so a second instance or restart cannot duplicate a notification.
export async function escalateDue(
  sql: Query,
  users: Map<string, User>,
  today = lagosDay(),
  candidates?: Task[],
) {
  const threshold = dayOffset(today, -escalationDays)
  const changed: Task[] = []
  for (const task of candidates ?? (await rows<Task>(sql, 'SELECT data FROM tasks'))) {
    if (task.status === 'Completed') continue
    const unavailable = users.get(task.officer)?.role !== 'care'
    const restored = !unavailable && task.escalation?.cause === 'Officer unavailable'
    const cause = unavailable ? 'Officer unavailable' : task.due <= threshold ? 'Overdue' : undefined
    const newlyUnavailable = unavailable && task.escalation?.cause !== 'Officer unavailable'
    const newlyOverdue = !task.escalation && task.due <= threshold
    if (!restored && !newlyUnavailable && !newlyOverdue) continue

    const at = new Date().toISOString()
    task.version = (task.version ?? 0) + 1
    if (restored) {
      delete task.escalation
      task.history.push({
        by: scheduler.name,
        at,
        event: 'update',
        outcome: 'Assigned officer available again.',
      })
      await audit(sql, scheduler, 'Follow-up officer restored', task.id)
    }
    if (cause) {
      task.escalation = { at, cause }
      task.history.push({
        by: scheduler.name,
        at,
        event: 'escalation',
        outcome: unavailable
          ? 'Officer unavailable. Review the assignment.'
          : 'Escalated after ' + escalationDays + ' days overdue.',
      })
      await audit(sql, scheduler, 'Follow-up escalated', task.id + ' · ' + cause)
    }
    await sql.run('UPDATE tasks SET data=? WHERE id=?', [JSON.stringify(task), task.id])
    changed.push(task)
  }
  return changed
}
