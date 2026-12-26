import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  departed,
  orgKinds,
  type Member,
  type OrgKind,
  type OrgUnit,
  type Service,
  type User,
} from '../shared/types'
import type { Query } from './database'
import { audit, ensure, lookupMember, rows } from './store'
import { recordChanges } from './milestones'

const name = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .transform((v) => v.replace(/\s+/g, ' '))
const nextVersion = z.number().int().positive()
const scoped = (kind: OrgKind) => kind === 'department' || kind === 'fellowship'
const active = (m: Member) => !departed(m) && m.status !== 'Visitor'
const label = (s: string) => s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')
const profiles = (sql: Query) => rows<Member>(sql, 'SELECT data FROM members WHERE retired=0')
export const listUnits = (sql: Query) =>
  rows<OrgUnit>(sql, 'SELECT data FROM org_units WHERE archived=0 ORDER BY name,id')

export async function organizationSchema(sql: Query) {
  await sql.run(
    'CREATE TABLE IF NOT EXISTS org_units (id TEXT PRIMARY KEY,kind TEXT NOT NULL,name TEXT NOT NULL,data TEXT NOT NULL,archived INTEGER NOT NULL DEFAULT 0)',
  )
  await sql.run(
    'CREATE UNIQUE INDEX IF NOT EXISTS active_unit_name ON org_units(kind,name) WHERE archived=0',
  )
}

async function insert(sql: Query, kind: OrgKind, value: string, branchId?: string) {
  const item: OrgUnit = {
    id: randomUUID(),
    kind,
    name: value,
    version: 1,
    ...(branchId && { branchId }),
  }
  await sql.run('INSERT INTO org_units (id,kind,name,data) VALUES (?,?,?,?)', [
    item.id,
    kind,
    value,
    JSON.stringify(item),
  ])
  return item
}

// Preserve exact historical names. Never merge two existing households on a fuzzy match.
export async function indexExisting(sql: Query) {
  const known = new Set<string>()
  for (const member of await profiles(sql))
    for (const kind of orgKinds) {
      const value = member[kind]
      if (!value || known.has(kind + ':' + value)) continue
      await insert(sql, kind, value)
      known.add(kind + ':' + value)
    }
}
async function save(sql: Query, unit: OrgUnit) {
  const next = { ...unit, version: unit.version + 1 }
  await sql.run('UPDATE org_units SET name=?,data=? WHERE id=?', [
    next.name,
    JSON.stringify(next),
    next.id,
  ])
  return next
}
function available(units: OrgUnit[], kind: OrgKind, value: string, except?: string) {
  const match = units.find(
    (u) =>
      u.id !== except &&
      (u.kind === kind || (scoped(kind) && scoped(u.kind))) &&
      label(value) === label(u.name),
  )
  ensure(!match, 'A group already uses this name. Check the directory for matching names.', 409)
}
function parent(units: OrgUnit[], kind: OrgKind, id?: string) {
  if (!id) return
  ensure(kind !== 'branch' && kind !== 'household', 'This group cannot have a parent branch.')
  const found = units.find((u) => u.id === id && u.kind === 'branch')
  ensure(found, 'Select an existing branch.', 409)
  return found
}
export async function createUnit(sql: Query, user: User, body: unknown) {
  const input = z
    .object({ kind: z.enum(orgKinds), name, branchId: z.uuid().optional() })
    .strict()
    .parse(body)
  const units = await listUnits(sql)
  available(units, input.kind, input.name)
  parent(units, input.kind, input.branchId)
  const item = await insert(sql, input.kind, input.name, input.branchId)
  await audit(sql, user, 'Group created', item.kind + ' · ' + item.name)
  return item
}
function selected(units: OrgUnit[], id: string, version?: number) {
  const unit = units.find((u) => u.id === id)
  ensure(unit, 'Group not found', 404)
  ensure(
    version === undefined || version === unit.version,
    'This group changed. Refresh and review it again.',
    409,
  )
  return unit
}
async function writeProfile(sql: Query, profile: Member) {
  const updated = { ...profile, profileVersion: (profile.profileVersion ?? 0) + 1 }
  await sql.run('UPDATE members SET data=? WHERE id=?', [JSON.stringify(updated), profile.id])
  return updated
}

// Called by registration, CSV imports, profile edits and directory actions in the same transaction.
export async function reconcileGroups(sql: Query, user: User, member: Member, known?: OrgUnit[]) {
  const units = known ?? (await listUnits(sql))
  for (const kind of orgKinds) {
    const value = member[kind]
    if (!value) continue
    let unit = units.find((u) => u.kind === kind && u.name === value)
    if (!unit) {
      available(units, kind, value)
      unit = await insert(sql, kind, value)
      units.push(unit)
      await audit(sql, user, 'Group created', kind + ' · ' + value)
    }
    const branch = parent(units, kind, unit.branchId)
    ensure(
      !branch || branch.name === member.branch,
      'Select the ' + (branch?.name ?? '') + ' branch or remove the ' + value + ' assignment.',
      409,
    )
  }
  for (const unit of units) {
    if (unit.leaderId === member.id && (!active(member) || member[unit.kind] !== unit.name)) {
      await save(sql, { ...unit, leaderId: undefined })
      await audit(sql, user, 'Leadership ended', unit.kind + ' · ' + unit.name + ' · ' + member.id)
    }
  }
}

export async function changeUnit(sql: Query, user: User, id: string, body: unknown, demo = false) {
  const edit = z
    .object({
      version: nextVersion,
      name: name.optional(),
      branchId: z.uuid().nullable().optional(),
      leaderId: z.string().min(1).max(120).nullable().optional(),
    })
    .strict()
    .parse(body)
  const units = await listUnits(sql)
  const old = selected(units, id, edit.version)
  const roster = (await profiles(sql)).filter((m) => m[old.kind] === old.name)
  const next = {
    ...old,
    name: edit.name ?? old.name,
    branchId: edit.branchId === undefined ? old.branchId : (edit.branchId ?? undefined),
    leaderId: edit.leaderId === undefined ? old.leaderId : (edit.leaderId ?? undefined),
  }
  const branch = parent(units, old.kind, next.branchId)
  ensure(
    !branch || roster.every((m) => m.branch === branch.name),
    'Move every member to the selected branch first.',
    409,
  )
  ensure(
    !next.leaderId || roster.some((m) => m.id === next.leaderId && active(m)),
    'Choose a current member of this group as leader.',
  )
  if (next.name !== old.name) {
    available(units, old.kind, next.name, id)
    if (scoped(old.kind)) {
      // Name-based sign-in scopes must follow renames without exposing another group.
      ensure(
        !units.some((u) => u.id !== id && scoped(u.kind) && u.name === old.name),
        'Review the overlapping department and fellowship first.',
        409,
      )
      ensure(
        !demo || old.name !== 'Choir',
        'The demonstration leader has a fixed Choir assignment.',
        409,
      )
      await sql.run("UPDATE accounts SET unit=?, revision=? WHERE role='leader' AND unit=?", [
        next.name,
        randomUUID(),
        old.name,
      ])
      for (const event of await rows<Service>(sql, 'SELECT data FROM events')) {
        if (event.type === 'Unit' && event.unit === old.name)
          await sql.run('UPDATE events SET data=? WHERE id=?', [
            JSON.stringify({ ...event, unit: next.name }),
            event.id,
          ])
      }
    }
    for (const member of roster) await writeProfile(sql, { ...member, [old.kind]: next.name })
  }
  const updated = await save(sql, next)
  await audit(
    sql,
    user,
    'Group updated',
    [
      old.kind,
      old.name,
      next.name,
      'leader ' + (next.leaderId || 'none'),
      'branch ' + (branch?.name || 'none'),
    ].join(' · '),
  )
  return updated
}

export async function assignMember(sql: Query, user: User, id: string, body: unknown) {
  const input = z
    .object({
      action: z.enum(['assign', 'remove']),
      memberId: z.string().min(1).max(120),
      profileVersion: nextVersion.optional(),
      reason: z.string().trim().min(1).max(500),
      relationship: name.optional(),
    })
    .strict()
    .parse(body)
  const units = await listUnits(sql)
  const unit = selected(units, id)
  const { profile } = await lookupMember(sql, input.memberId)
  ensure(
    input.profileVersion === profile.profileVersion,
    'This profile changed. Refresh and review it again.',
    409,
  )
  const removing = input.action === 'remove'
  ensure(
    !removing || profile[unit.kind] === unit.name,
    'This member no longer belongs to this group.',
    409,
  )
  ensure(removing || unit.kind === 'household' || active(profile), 'Select a current member.')
  ensure(!input.relationship || unit.kind === 'household', 'Relationships apply to families only.')
  const next = { ...profile }
  if (removing) delete next[unit.kind]
  else next[unit.kind] = unit.name
  if (unit.kind === 'household') next.relationship = removing ? undefined : input.relationship
  await reconcileGroups(sql, user, next, units)
  const updated = await writeProfile(sql, next)
  await recordChanges(sql, user, updated, profile, input.reason)
  await audit(
    sql,
    user,
    removing ? 'Assignment removed' : 'Assignment saved',
    [profile.id, unit.kind, unit.name, input.reason].join(' · '),
  )
  return updated
}

export async function archiveUnit(sql: Query, user: User, id: string, body: unknown, demo = false) {
  const input = z.object({ version: nextVersion }).strict().parse(body)
  const units = await listUnits(sql)
  const item = selected(units, id, input.version)
  ensure(
    !units.some((u) => u.branchId === id) &&
      !(await profiles(sql)).some((m) => m[item.kind] === item.name),
    'Move linked groups and members before archiving.',
    409,
  )
  if (scoped(item.kind)) {
    const assigned = await sql.all("SELECT id FROM accounts WHERE role='leader' AND unit=?", [item.name])
    ensure(
      !assigned.length && (!demo || item.name !== 'Choir'),
      'Reassign linked staff accounts before archiving.',
      409,
    )
    const events = await rows<Service>(sql, 'SELECT data FROM events')
    ensure(
      !events.some((e) => e.type === 'Unit' && e.unit === item.name),
      'Retain this group for its service history.',
      409,
    )
  }
  await sql.run('UPDATE org_units SET archived=1 WHERE id=?', [id])
  await audit(sql, user, 'Group archived', item.kind + ' · ' + item.name)
  return {}
}
