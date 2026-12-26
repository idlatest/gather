import { z } from 'zod'
import { defaultOrgSettings, optionalKinds, unitNames } from '../shared/organization'
import type { Member, OrgSettings, OrgUnit, User } from '../shared/types'
import type { Query } from './database'
import { audit, ensure, rows } from './store'

const settingsSchema = z
  .object({
    version: z.number().int().positive(),
    branch: z.boolean(),
    department: z.boolean(),
    fellowship: z.boolean(),
  })
  .strict()

export async function readOrgSettings(sql: Query): Promise<OrgSettings> {
  const [record] = await sql.all<{ value: string }>(
    "SELECT value FROM settings WHERE key_name='orgSettings'",
  )
  return record ? settingsSchema.parse(JSON.parse(record.value)) : defaultOrgSettings
}

export async function updateOrgSettings(sql: Query, user: User, body: unknown) {
  ensure(user.role === 'system', 'Only system administrators can change organization settings', 403)
  const input = settingsSchema.parse(body)
  const current = await readOrgSettings(sql)
  ensure(current.version === input.version, 'Organization settings changed. Refresh and try again.', 409)
  const changes = optionalKinds.filter((kind) => input[kind] !== current[kind])
  if (!changes.length) return current

  const disabling = changes.filter((kind) => !input[kind])
  if (disabling.length) {
    const units = await rows<OrgUnit>(sql, 'SELECT data FROM org_units WHERE archived=0')
    const members = await rows<Member>(sql, 'SELECT data FROM members WHERE retired=0')
    const accounts = await sql.all<{ unit: string }>("SELECT unit FROM accounts WHERE role='leader'")
    const scopes = new Set(accounts.map((a) => a.unit))
    for (const kind of disabling) {
      const title = kind === 'branch' ? 'branches' : kind + 's'
      ensure(
        !members.some((m) => unitNames(m, kind).length),
        'Reassign or remove member links before hiding ' + title + '.',
        409,
      )
      if (kind === 'branch')
        ensure(
          !units.some((u) => u.branchId),
          'Detach units from their branches before hiding branches.',
          409,
        )
      else
        ensure(
          !units.some((u) => u.kind === kind && scopes.has(u.name)),
          'Reassign linked staff accounts before hiding ' + title + '.',
          409,
        )
    }
  }
  const next = { ...input, version: current.version + 1 }
  await sql.run(
    "INSERT INTO settings (key_name,value) VALUES ('orgSettings',?) ON CONFLICT(key_name) DO UPDATE SET value=excluded.value",
    [JSON.stringify(next)],
  )
  await audit(
    sql,
    user,
    'Organization settings updated',
    changes.map((k) => k + (input[k] ? ' enabled' : ' hidden')).join(' · '),
  )
  return next
}
