import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import type { Member, Milestone, User } from '../shared/types'
import { orgKinds } from '../shared/types'
import { unitNames } from '../shared/organization'
import type { Query } from './database'
import { audit, ensure, isAdmin, lagosDay, lookupMember, rows } from './store'

export async function milestoneSchema(sql: Query) {
  await sql.run(
    'CREATE TABLE IF NOT EXISTS milestones (id TEXT PRIMARY KEY, member_id TEXT NOT NULL REFERENCES members(id), data TEXT NOT NULL)',
  )
  await sql.run('CREATE INDEX IF NOT EXISTS milestone_member ON milestones(member_id)')
}

async function save(
  sql: Query,
  actor: User,
  memberId: string,
  kind: Milestone['kind'],
  detail: string,
  date = lagosDay(),
) {
  const item: Milestone = {
    id: randomUUID(),
    memberId,
    kind,
    date,
    detail,
    by: actor.name,
    recordedAt: new Date().toISOString(),
  }
  await sql.run('INSERT INTO milestones (id,member_id,data) VALUES (?,?,?)', [
    item.id,
    memberId,
    JSON.stringify(item),
  ])
  return item
}

export async function recordChanges(
  sql: Query,
  actor: User,
  next: Member,
  previous?: Member,
  reason?: string,
  effectiveDate?: string,
) {
  if (!previous) {
    await save(
      sql,
      actor,
      next.id,
      'Registration',
      next.registrationType + ' · ' + next.status,
      next.registrationDate,
    )
    return
  }
  // Older/imported visitors may predate registration milestones. Preserve
  // their recorded intake before replacing it with the membership date.
  if (previous.status === 'Visitor' && previous.registrationType !== next.registrationType) {
    const prior = await rows<Milestone>(sql, 'SELECT data FROM milestones WHERE member_id=?', [
      previous.id,
    ])
    if (
      !prior.some(
        (item) =>
          item.kind === 'Registration' && item.detail.startsWith(previous.registrationType + ' · '),
      )
    ) {
      await save(
        sql,
        actor,
        previous.id,
        'Registration',
        previous.registrationType + ' · Visitor',
        previous.registrationDate,
      )
    }
  }
  if (previous.status !== next.status) {
    const kind =
      next.status === 'Transferred' ? 'Transfer' : next.status === 'Exited' ? 'Exit' : 'Status'
    await save(
      sql,
      actor,
      next.id,
      kind,
      previous.status + ' → ' + next.status + ' · ' + reason,
      effectiveDate,
    )
  }
  const changes = orgKinds.flatMap((kind) => {
    const before = unitNames(previous, kind)
    const after = unitNames(next, kind)
    return isDeepStrictEqual(before, after)
      ? []
      : [kind + ' · ' + (before.join(', ') || 'Unassigned') + ' → ' + (after.join(', ') || 'Unassigned')]
  })
  if (previous.relationship !== next.relationship)
    changes.push(
      'relationship · ' +
        (previous.relationship || 'Unassigned') +
        ' → ' +
        (next.relationship || 'Unassigned'),
    )
  if (changes.length)
    await save(sql, actor, next.id, 'Assignment', changes.join(', ') + (reason ? ' · ' + reason : ''))
  if (previous.baptismYear !== next.baptismYear)
    await save(
      sql,
      actor,
      next.id,
      'Baptism',
      'Baptism year updated · ' + (next.baptismYear || 'Cleared') + ' · ' + reason,
    )
}

export async function listMilestones(sql: Query, actor: User, memberId: string) {
  ensure(
    isAdmin(actor) || (actor.role === 'member' && actor.memberId === memberId),
    'Not authorized',
    403,
  )
  const { profile } = await lookupMember(sql, memberId)
  const items = await rows<Milestone>(sql, 'SELECT data FROM milestones WHERE member_id=?', [memberId])
  if (!items.some((i) => i.kind === 'Registration'))
    items.push({
      id: 'legacy',
      memberId,
      kind: 'Registration',
      date: profile.registrationDate,
      detail: profile.registrationType,
      by: '',
      recordedAt: '',
    })
  // Administrative change reasons and operator names stay within the office.
  return items
    .sort((a, b) => b.date.localeCompare(a.date) || b.recordedAt.localeCompare(a.recordedAt))
    .map((item) => (isAdmin(actor) ? item : { ...item, detail: '', by: '' }))
}
export async function addMilestone(sql: Query, actor: User, memberId: string, input: unknown) {
  ensure(isAdmin(actor), 'Not authorized', 403)
  const { profile } = await lookupMember(sql, memberId)
  const body = z
    .object({
      kind: z.enum(['Baptism', 'Discipleship', 'Membership']),
      date: z.iso.date(),
      detail: z.string().trim().min(1).max(300),
      profileVersion: z.number().int().positive().optional(),
    })
    .strict()
    .parse(input)
  ensure(
    body.date <= lagosDay() && (!profile.dob || body.date >= profile.dob),
    'Choose a date from birth through today',
  )
  ensure(
    body.profileVersion === profile.profileVersion,
    'Reopen the profile to review newer changes.',
    409,
  )
  const entries = await rows<Milestone>(sql, 'SELECT data FROM milestones WHERE member_id=?', [memberId])
  ensure(
    !entries.some((m) => m.kind === body.kind && m.date === body.date && m.detail === body.detail),
    'Milestone already recorded',
    409,
  )
  if (body.kind === 'Baptism') {
    const year = body.date.slice(0, 4)
    ensure(
      !profile.baptismYear || profile.baptismYear === year,
      'Check the baptism year on the member profile before recording this date.',
      409,
    )
    if (!profile.baptismYear)
      await sql.run('UPDATE members SET data=? WHERE id=?', [
        JSON.stringify({
          ...profile,
          baptismYear: year,
          profileVersion: (profile.profileVersion ?? 0) + 1,
        }),
        memberId,
      ])
  }
  const recorded = await save(sql, actor, memberId, body.kind, body.detail, body.date)
  await audit(sql, actor, 'Milestone recorded', memberId + ' · ' + body.kind + ' · ' + body.date)
  return recorded
}

export async function mergeMilestones(sql: Query, source: string, target: string) {
  const previous = await rows<Milestone>(sql, 'SELECT data FROM milestones WHERE member_id=?', [source])
  for (const item of previous)
    await sql.run('UPDATE milestones SET member_id=?,data=? WHERE id=?', [
      target,
      JSON.stringify({ ...item, memberId: target }),
      item.id,
    ])
}
