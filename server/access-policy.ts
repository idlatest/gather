import type { AccessPolicy, Limitation } from '../shared/governance'
import type { Role } from '../shared/types'
import type { Query } from './database'

export const policyKey = 'accessPolicy'
export async function accessPolicy(sql: Query): Promise<AccessPolicy> {
  const [saved] = await sql.all<{ value: string }>('SELECT value FROM settings WHERE key_name=?', [
    policyKey,
  ])
  return saved
    ? JSON.parse(saved.value)
    : { version: 'initial', restricted: [], reviewDays: 30, auditDays: 365 }
}

// Use the route registered with Fastify. Never authorize on a URL supplied by a browser.
const optionalActions: Partial<Record<Role, Record<string, Limitation>>> = {
  admin: {
    'POST members/:id/merge': 'merging',
    'POST members/:id/departure': 'departure',
    'POST messages': 'messages',
    'POST attendance/import': 'history',
    'GET portal/requests': 'reviews',
    'POST portal/requests/:id/decision': 'reviews',
  },
  pastor: {
    'POST tasks': 'assignments',
    'POST tasks/batch': 'assignments',
    'PATCH tasks/:id': 'assignments',
  },
  member: {
    'PATCH members/:id': 'selfEdit',
    'PATCH members/:id/photo': 'selfEdit',
  },
}
export async function permitted(sql: Query, role: Role, method: string, path: string) {
  const control = optionalActions[role]?.[method + ' ' + path]
  return !control || !(await accessPolicy(sql)).restricted.includes(control)
}
export function recordedAdult(dob: string | undefined, today: string) {
  return !!dob && dob <= String(Number(today.slice(0, 4)) - 18) + today.slice(4)
}
