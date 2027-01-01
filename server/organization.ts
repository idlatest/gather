import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { assignmentIssue, batchLimit } from '../shared/bulk-assignments'
import {
  maxAssignments,
  unitNameKey,
  hasUnit,
  isEnabled,
  isMultiple,
  setUnitNames,
  unitNames,
} from '../shared/organization'
import {
  departed,
  orgKinds,
  type Appointment,
  type Member,
  type OrgKind,
  type OrgUnit,
  type Service,
  type User,
} from '../shared/types'
import type { Query } from './database'
import { audit, ensure, lagosDay, lookupMember, rows } from './store'
import { recordChanges } from './milestones'
import { readOrgSettings } from './org-settings'
import { recordUnitEvent } from './unit-history'

export { unitHistory, unitHistorySchema } from './unit-history'

const name = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .transform((v) => v.replace(/\s+/g, ' '))
const nextVersion = z.number().int().positive()
const scoped = (kind: OrgKind) => kind === 'department' || kind === 'fellowship'
const active = (m: Member) => !departed(m) && m.status !== 'Visitor'
const profiles = (sql: Query) => rows<Member>(sql, 'SELECT data FROM members WHERE retired=0')
const primaryPosition = (unit: OrgUnit) => (unit.kind === 'household' ? 'Household head' : 'Leader')

function withTerms(unit: OrgUnit, terms: Appointment[]): OrgUnit {
  return { ...unit, appointments: terms.length ? terms : undefined, leaderId: terms[0]?.memberId }
}

export async function listUnits(sql: Query) {
  const today = lagosDay()
  const units = await rows<OrgUnit>(sql, 'SELECT data FROM org_units WHERE archived=0 ORDER BY name,id')
  return units.map((unit) => {
    // Older groups know the leader, but the original date was never collected.
    const terms =
      unit.appointments ??
      (unit.leaderId ? [{ id: unit.id, memberId: unit.leaderId, position: primaryPosition(unit) }] : [])
    return withTerms(
      unit,
      terms.filter((term: Appointment) => !term.endDate || term.endDate >= today),
    )
  })
}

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
    for (const kind of orgKinds)
      for (const value of unitNames(member, kind)) {
        if (known.has(kind + ':' + value)) continue
        await insert(sql, kind, value)
        known.add(kind + ':' + value)
      }
}

// Called once by the schema migration after the old register has been indexed.
// Unknown historical dates stay blank instead of attributing them to the upgrade.
export async function backfillUnitHistory(sql: Query) {
  const units = new Map((await listUnits(sql)).map((unit) => [unit.kind + ':' + unit.name, unit]))
  for (const member of await profiles(sql)) {
    if (departed(member)) continue
    for (const kind of orgKinds)
      for (const value of unitNames(member, kind)) {
        const unit = units.get(kind + ':' + value)
        if (!unit) continue
        await recordUnitEvent(sql, unit.id, member, 'Existing member', '', '', 'Existing assignment')
        for (const term of unit.appointments ?? []) {
          if (term.memberId === member.id)
            await recordUnitEvent(
              sql,
              unit.id,
              member,
              'Appointed',
              term.startDate ?? '',
              '',
              term.position,
              term,
            )
        }
      }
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
      unitNameKey(value) === unitNameKey(u.name),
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
  await checkEnabled(sql, input.kind, input.branchId)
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

async function checkEnabled(sql: Query, kind: OrgKind, branchId?: string) {
  const settings = await readOrgSettings(sql)
  ensure(isEnabled(settings, kind), 'Enable this unit type in organization settings first.', 409)
  ensure(!branchId || settings.branch, 'Enable branches in organization settings first.', 409)
}

async function logTerm(
  sql: Query,
  user: User,
  unit: OrgUnit,
  member: Member,
  term: Appointment,
  action: 'Appointed' | 'Ended',
  date = lagosDay(),
) {
  await recordUnitEvent(sql, unit.id, member, action, date, user.name, term.position, term)
  await audit(
    sql,
    user,
    action === 'Appointed' ? 'Leadership assigned' : 'Leadership ended',
    [unit.kind, unit.name, member.id, term.position, date, action === 'Appointed' && term.endDate]
      .filter(Boolean)
      .join(' · '),
  )
}

// Registration, CSV imports, profile edits, moves and departures share one transaction.
export async function reconcileGroups(
  sql: Query,
  user: User,
  member: Member,
  {
    units: known,
    previous,
    reason,
    date = lagosDay(),
  }: {
    units?: OrgUnit[]
    previous?: Member
    reason?: string
    date?: string
  } = {},
) {
  const units = known ?? (await listUnits(sql))
  const settings = await readOrgSettings(sql)
  for (const kind of orgKinds) {
    for (const value of unitNames(member, kind)) {
      ensure(
        isEnabled(settings, kind) || (previous && hasUnit(previous, kind, value)),
        'Enable this unit type in organization settings first.',
        409,
      )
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
  }
  for (const unit of units) {
    const before = !!previous && !departed(previous) && hasUnit(previous, unit.kind, unit.name)
    const after = !departed(member) && hasUnit(member, unit.kind, unit.name)
    if (before !== after)
      await recordUnitEvent(
        sql,
        unit.id,
        member,
        after ? 'Joined' : 'Left',
        date,
        user.name,
        reason ?? 'Assigned at registration',
      )
    if (!unit.appointments || (after && active(member))) continue
    const removed = unit.appointments.filter((term) => term.memberId === member.id)
    if (!removed.length) continue
    for (const term of removed)
      await logTerm(
        sql,
        user,
        unit,
        member,
        term,
        'Ended',
        term.startDate && term.startDate > date ? lagosDay() : date,
      )
    await save(
      sql,
      withTerms(
        unit,
        unit.appointments.filter((term) => term.memberId !== member.id),
      ),
    )
  }
}

const appointment = z.union([
  z
    .object({
      version: nextVersion,
      memberId: z.string().min(1).max(120),
      position: name,
      startDate: z.iso.date(),
      endDate: z.iso.date().optional(),
    })
    .strict(),
  z.object({ version: nextVersion, endId: z.uuid() }).strict(),
])

export async function appoint(sql: Query, user: User, id: string, body: unknown) {
  const input = appointment.parse(body)
  const unit = selected(await listUnits(sql), id, input.version)
  await checkEnabled(sql, unit.kind)
  ensure(unit.kind !== 'household', 'Use the household head field for a family.')
  const terms = unit.appointments ?? []
  if ('endId' in input) {
    const term = terms.find((item) => item.id === input.endId)
    ensure(term, 'The position is no longer active. Refresh the unit.', 409)
    const { profile } = await lookupMember(sql, term.memberId)
    await logTerm(sql, user, unit, profile, term, 'Ended')
    return save(
      sql,
      withTerms(
        unit,
        terms.filter((item) => item.id !== term.id),
      ),
    )
  }
  const { profile } = await lookupMember(sql, input.memberId)
  ensure(
    active(profile) && hasUnit(profile, unit.kind, unit.name),
    'Choose a current member of this group as leader.',
  )
  const today = lagosDay()
  ensure(
    input.startDate >= profile.registrationDate && input.startDate <= today,
    'Choose an appointment date from registration through today.',
  )
  ensure(!input.endDate || input.endDate >= today, 'The term must end today or later.')
  ensure(
    !terms.some((term) => unitNameKey(term.position) === unitNameKey(input.position)),
    'This position is occupied. End the current term first.',
    409,
  )
  const term: Appointment = {
    id: randomUUID(),
    memberId: input.memberId,
    position: input.position,
    startDate: input.startDate,
    endDate: input.endDate,
  }
  await logTerm(sql, user, unit, profile, term, 'Appointed', input.startDate)
  return save(sql, withTerms(unit, [...terms, term]))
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
  const roster = (await profiles(sql)).filter((m) => hasUnit(m, old.kind, old.name))
  let next: OrgUnit = {
    ...old,
    name: edit.name ?? old.name,
    branchId: edit.branchId === undefined ? old.branchId : (edit.branchId ?? undefined),
  }
  await checkEnabled(sql, old.kind, next.branchId)
  const branch = parent(units, old.kind, next.branchId)
  ensure(
    !branch || roster.every((m) => m.branch === branch.name),
    'Move every member to the selected branch first.',
    409,
  )
  // Household heads and legacy clients use the original single-position input.
  // Never replace a set of named leadership positions with a scalar update.
  if (edit.leaderId !== undefined && (edit.leaderId ?? undefined) !== old.leaderId) {
    const position = primaryPosition(old)
    const current = old.appointments?.[0]
    ensure(
      !current || (old.appointments?.length === 1 && current.position === position),
      'Manage the existing leadership positions separately.',
      409,
    )
    if (current) {
      const { profile } = await lookupMember(sql, current.memberId)
      await logTerm(sql, user, old, profile, current, 'Ended')
    }
    if (edit.leaderId) {
      const member = roster.find((m) => m.id === edit.leaderId && active(m))
      ensure(member, 'Choose a current member of this group as leader.')
      const term = { id: randomUUID(), memberId: member.id, position, startDate: lagosDay() }
      await logTerm(sql, user, old, member, term, 'Appointed', term.startDate)
      next = withTerms(next, [term])
    } else next = withTerms(next, [])
  }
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
    for (const member of roster) {
      const names = unitNames(member, old.kind).map((value) => (value === old.name ? next.name : value))
      await writeProfile(sql, setUnitNames(member, old.kind, names))
    }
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

const memberVersion = z
  .object({
    memberId: z.string().min(1).max(120),
    profileVersion: nextVersion.optional(),
  })
  .strict()
const reasonForAssignment = z.string().trim().min(1).max(500)
const assignmentInput = memberVersion.extend({
  action: z.enum(['assign', 'remove']),
  reason: reasonForAssignment,
  relationship: name.optional(),
})
export async function assignMember(sql: Query, user: User, id: string, body: unknown) {
  const input = assignmentInput.parse(body)
  const units = await listUnits(sql)
  const unit = selected(units, id)
  return applyAssignment(sql, user, unit, units, input)
}

const batchInput = z
  .object({
    version: nextVersion,
    members: z.array(memberVersion).min(1).max(batchLimit),
    reason: reasonForAssignment,
  })
  .strict()

// The API wraps this entire batch in one writer transaction. Any stale
// profile, ineligible assignment or audit failure rolls back every change.
export async function assignMembers(sql: Query, user: User, id: string, body: unknown) {
  const { version, members, reason } = batchInput.parse(body)
  ensure(
    new Set(members.map((m) => m.memberId)).size === members.length,
    'Select each member only once.',
  )
  const units = await listUnits(sql)
  const unit = selected(units, id, version)
  for (const m of members) {
    await applyAssignment(sql, user, unit, units, { ...m, action: 'assign', reason }, true)
  }
  return { assigned: members.length }
}

async function applyAssignment(
  sql: Query,
  user: User,
  unit: OrgUnit,
  units: OrgUnit[],
  input: z.infer<typeof assignmentInput>,
  batch = false,
) {
  const { profile } = await lookupMember(sql, input.memberId)
  if (batch) {
    const issue = assignmentIssue(profile, unit, units)
    ensure(!issue, (issue || 'Assignment changed') + '. Refresh and review the selection.', 409)
  }
  ensure(
    input.profileVersion === profile.profileVersion,
    'This profile changed. Refresh and review it again.',
    409,
  )
  const removing = input.action === 'remove'
  if (!removing) await checkEnabled(sql, unit.kind)
  const names = unitNames(profile, unit.kind)
  ensure(!removing || names.includes(unit.name), 'This member no longer belongs to this group.', 409)
  ensure(removing || unit.kind === 'household' || active(profile), 'Select a current member.')
  ensure(!input.relationship || unit.kind === 'household', 'Relationships apply to families only.')
  if (!removing && isMultiple(unit.kind)) {
    ensure(
      !names.some((value) => unitNameKey(value) === unitNameKey(unit.name)),
      'This member already belongs to this group or a matching group.',
      409,
    )
    ensure(
      names.length < maxAssignments,
      'Remove another assignment of this type before adding more.',
      409,
    )
  }
  const updatedNames = removing
    ? names.filter((value) => value !== unit.name)
    : isMultiple(unit.kind)
      ? [...names, unit.name]
      : [unit.name]
  const next = setUnitNames(profile, unit.kind, updatedNames)
  if (unit.kind === 'household') next.relationship = removing ? undefined : input.relationship
  await reconcileGroups(sql, user, next, { units, previous: profile, reason: input.reason })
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
      !(await profiles(sql)).some((m) => hasUnit(m, item.kind, item.name)),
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
