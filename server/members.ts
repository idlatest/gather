import { randomUUID } from 'node:crypto'
import { accessPolicy } from './access-policy'
import { isDeepStrictEqual } from 'node:util'
import { membershipId } from '../shared/analytics'
import { reviewFields } from '../shared/portal'
import { recordChanges, mergeMilestones } from './milestones'
import { reconcileGroups } from './organization'
import { departed, memberTypes, orgKinds, visitorTypes } from '../shared/types'
import { extraKeys, isMultiple, maxAssignments, unitNameKey } from '../shared/organization'
import { z } from 'zod'
import type { Member, User, Task, CheckIn } from '../shared/types'
import { duplicateDirectory } from '../shared/dedup'
import type { Query } from './database'
import { digest, qrToken, randomKey } from './identity'
import { audit, ensure, insertMember, isAdmin, lagosDay, lookupMember, memberId, rows } from './store'

export const text = z.string().trim().min(1).max(120)
export const id = z.string().regex(/^[\w.:-]{1,120}$/)
export const reason = z.string().trim().min(1).max(500)
const name = text.regex(/\p{L}/u, 'Use a valid name')
export const phone = z
  .string()
  .trim()
  .max(40)
  .regex(/^\+?[\d ()-]+$/)
  .refine(
    (value) => /^\d{7,15}$/.test(value.replace(/\D/g, '')),
    'Use a phone number with 7 to 15 digits',
  )
const date = z.iso.date().refine((date) => date <= lagosDay(), 'Date cannot be in the future')
const short = text.optional()
const extraUnits = z
  .array(text)
  .max(maxAssignments - 1)
  .optional()
const registration = z
  .object({
    firstName: name,
    surname: name,
    middleName: short,
    registrationDate: date,
    registrationType: z.enum([...memberTypes, ...visitorTypes]),
    status: z.enum([
      'New Member',
      'Active Member',
      'On Leave',
      'Transferred',
      'Exited',
      'Student',
      'Visitor',
    ]),
    gender: z.enum(['Male', 'Female']).optional(),
    dob: date.optional(),
    anniversary: date.optional(),
    branch: short,
    maritalStatus: z.enum(['Single', 'Married', 'Widowed', 'Divorced']).optional(),
    stateOfOrigin: short,
    lga: short,
    phone: phone.optional(),
    altPhone: phone.optional(),
    whatsapp: phone.optional(),
    email: z.email().max(254).optional(),
    street: reason.optional(),
    city: short,
    state: short,
    country: short,
    preferredChannel: z.enum(['Phone Call', 'SMS', 'WhatsApp', 'Email']).optional(),
    baptismYear: z
      .string()
      .regex(/^\d{4}$/)
      .refine((y) => Number(y) >= 1900 && Number(y) <= Number(lagosDay().slice(0, 4)))
      .optional(),
    zone: short,
    committee: short,
    additionalCommittees: extraUnits,
    department: short,
    additionalDepartments: extraUnits,
    fellowship: short,
    additionalFellowships: extraUnits,
    household: short,
    relationship: short,
    occupation: short,
    skills: reason.optional(),
    emergencyName: short,
    emergencyRelationship: short,
    emergencyPhone: phone.optional(),
    consent: z.literal(true),
    contactConsent: z.boolean().optional(),
    signature: short,
    signedDate: date.optional(),
    reason: reason.optional(),
    duplicateOverrideReason: reason.min(8).optional(),
    profileVersion: z.number().int().positive().optional(),
  })
  .strict()

export async function saveMember(
  sql: Query,
  user: User,
  secret: string,
  body: unknown,
  target?: string,
) {
  const manager = isAdmin(user)
  ensure(
    manager || (user.role === 'member' && target && target === user.memberId),
    'Not authorized',
    403,
  )
  const { reason: why, duplicateOverrideReason, profileVersion, ...data } = registration.parse(body)
  ensure(target || profileVersion === undefined, 'New profiles cannot specify a version')
  ensure(!duplicateOverrideReason || manager, 'Only administrators can review duplicate matches', 403)
  ensure(
    (data.status === 'Visitor') === data.registrationType.endsWith('Visitor'),
    'Visitor type and status disagree',
  )
  ensure(
    data.status === 'Visitor' || (data.signature && data.signedDate),
    'A signed declaration and date are required',
  )
  ensure(!data.dob || data.dob <= data.registrationDate, 'Date of birth is after registration')
  ensure(
    !data.baptismYear || !data.dob || data.baptismYear >= data.dob.slice(0, 4),
    'Baptism year is before birth',
  )
  ensure(
    !data.anniversary || !data.dob || data.anniversary >= data.dob,
    'Anniversary cannot precede birth',
  )
  ensure(!target || why, 'Enter the reason for this update')
  const previous = target ? (await lookupMember(sql, target)).profile : undefined
  if (previous && user.role === 'admin' && departed(data) && previous.status !== data.status)
    ensure(
      !(await accessPolicy(sql)).restricted.includes('departure'),
      'Only system administrators can transfer or exit members.',
      403,
    )
  if (previous)
    ensure(
      previous.profileVersion === profileVersion,
      'Someone edited this profile. Reopen it and review the changes before saving.',
      409,
    )
  // Older clients know only the first assignment. Omission retains secondary
  // assignments on an edit. A deliberate empty array clears them.
  for (const kind of orgKinds) {
    if (!isMultiple(kind)) continue
    const key = extraKeys[kind]
    const extra = data[key] ?? previous?.[key] ?? []
    if (!manager && previous)
      ensure(
        isDeepStrictEqual(previous[key] ?? [], extra),
        'Ask an administrator to change membership or assignments',
        403,
      )
    if (extra.length) {
      const first = data[kind]
      ensure(first, 'Select a primary ' + kind + ' before adding more.')
      const unique = new Set([first, ...extra].map(unitNameKey))
      ensure(unique.size === extra.length + 1, 'Remove duplicate ' + kind + ' assignments.')
      data[key] = extra
    } else delete data[key]
  }
  if (!manager && previous) {
    for (const key of [
      ...(Object.keys(reviewFields) as (keyof typeof reviewFields)[]),
      'status',
      'registrationType',
      'registrationDate',
      'branch',
      'household',
      'relationship',
      'baptismYear',
    ] as const) {
      ensure(
        previous[key] === data[key],
        'Ask an administrator to change membership or assignments',
        403,
      )
    }
  }
  const all = await rows<Member>(sql, 'SELECT data FROM members WHERE retired=0')
  const directory = duplicateDirectory<Member>()
  for (const person of all) if (person.id !== target) directory.add(person, person)
  const matches = directory.check(data, previous).filter((hit) => hit.action !== 'notice')
  const conflict = matches[0]
  if (conflict) {
    ensure(
      conflict.action === 'review' && duplicateOverrideReason && manager,
      manager
        ? `Possible duplicate of ${membershipId(conflict.person)}. ${conflict.confidence} confidence · ${conflict.detail}.`
        : 'Contact an administrator to check for duplicates',
      409,
    )
  }
  async function logOverride(key: string) {
    if (!matches.length || !duplicateOverrideReason) return
    const reviewed = matches.map((m) => `${m.person.id} (${m.confidence} confidence · ${m.detail})`)
    const detail = [key, reviewed.join(', '), duplicateOverrideReason]
    await audit(sql, user, 'Duplicate match reviewed', detail.join(' · '))
  }
  if (previous) {
    const updated = {
      id: previous.id,
      ...data,
      ...(previous.attendanceExpectation && { attendanceExpectation: previous.attendanceExpectation }),
      publicId: previous.publicId,
      qrHash: previous.qrHash,
      profileVersion: (previous.profileVersion ?? 0) + 1,
    }
    const fields = Object.keys({ ...previous, ...updated }) as (keyof Member)[]
    const changed = fields.filter(
      (key) => key !== 'profileVersion' && !isDeepStrictEqual(updated[key], previous[key]),
    )
    if (departed(updated) && !departed(previous)) await retireAccess(sql, secret, updated)
    await sql.run('UPDATE members SET data=? WHERE id=?', [JSON.stringify(updated), previous.id])
    await reconcileGroups(sql, user, updated, { previous, reason: why })
    await recordChanges(sql, user, updated, previous, why)
    if (updated.status === 'Visitor') {
      await sql.run('UPDATE accounts SET revision=? WHERE member_id=?', [randomKey(), updated.id])
    }
    await logOverride(previous.id)
    await audit(sql, user, 'Member updated', [previous.id, changed.join(', '), why].join(' · '))
    return updated
  }
  const [counter] = await sql.all<{ n: number | string }>('SELECT COUNT(*) AS n FROM members')
  const member = await insertMember(sql, secret, { id: memberId(Number(counter!.n) + 1), ...data })
  await reconcileGroups(sql, user, member, { date: member.registrationDate })
  await recordChanges(sql, user, member)
  await logOverride(member.id)
  await audit(sql, user, 'Member registered', member.id)
  return member
}

// A reinstatement must never revive a former card or a dormant member session.
async function retireAccess(sql: Query, secret: string, member: Member) {
  const nonce = randomKey()
  member.qrHash = digest(qrToken(secret, nonce))
  await sql.run('UPDATE members SET nonce=? WHERE id=?', [nonce, member.id])
  await sql.run('UPDATE accounts SET revision=? WHERE member_id=?', [randomKey(), member.id])
}

export async function depart(sql: Query, user: User, secret: string, target: string, body: unknown) {
  ensure(isAdmin(user), 'Not authorized', 403)
  const input = z
    .object({
      kind: z.enum(['Transferred', 'Exited']),
      date,
      detail: reason.max(300),
      profileVersion: z.number().int().positive().optional(),
    })
    .strict()
    .parse(body)
  const { profile } = await lookupMember(sql, target)
  ensure(
    profile.profileVersion === input.profileVersion,
    'This profile changed. Reopen it before proceeding.',
    409,
  )
  ensure(!departed(profile) && profile.status !== 'Visitor', 'Select a current member.', 409)
  ensure(input.date >= profile.registrationDate, 'Departure cannot precede registration.')
  const next = { ...profile, status: input.kind, profileVersion: (profile.profileVersion ?? 0) + 1 }
  await retireAccess(sql, secret, next)
  await sql.run('UPDATE members SET data=? WHERE id=?', [JSON.stringify(next), profile.id])
  await reconcileGroups(sql, user, next, { previous: profile, reason: input.detail, date: input.date })
  await recordChanges(sql, user, next, profile, input.detail, input.date)
  await audit(sql, user, 'Member departure', [target, input.kind, input.date, input.detail].join(' · '))
  return next
}

export async function card(sql: Query, user: User, secret: string, target: string, rotate: boolean) {
  ensure(
    isAdmin(user) || (!rotate && user.role === 'member' && target === user.memberId),
    'Not authorized',
    403,
  )
  const { profile, nonce } = await lookupMember(sql, target)
  ensure(!departed(profile), 'Former members have no active card', 409)
  const key = rotate ? randomKey() : nonce
  const token = qrToken(secret, key)
  if (rotate) {
    ensure(profile.qrHash, 'The existing card is unavailable.', 409)
    const at = new Date().toISOString()
    await sql.run('INSERT INTO card_handoffs(id,member_id,qr_hash,logged_at,data) VALUES(?,?,?,?,?)', [
      randomUUID(),
      target,
      profile.qrHash,
      at,
      JSON.stringify({ status: 'Replaced', at, by: user.name }),
    ])
    await sql.run('UPDATE members SET nonce=?,data=? WHERE id=?', [
      key,
      JSON.stringify({ ...profile, qrHash: digest(token) }),
      target,
    ])
  }
  await audit(sql, user, rotate ? 'QR card replaced' : 'QR card viewed', target)
  return { token }
}

export async function merge(
  sql: Query,
  user: User,
  target: string,
  body: unknown,
  users: Map<string, User>,
) {
  ensure(isAdmin(user), 'Not authorized', 403)
  const { sourceId, reason: why } = z.object({ sourceId: id, reason }).strict().parse(body)
  ensure(target !== sourceId, 'Choose two distinct profiles')
  ensure(
    ![...users.values()].some((u) => u.memberId === sourceId),
    'Reassign the source account before merging',
    409,
  )
  await lookupMember(sql, target)
  const { profile: retiring } = await lookupMember(sql, sourceId)
  const [pending] = await sql.all(
    'SELECT id FROM correction_requests WHERE member_id=? AND resolution IS NULL LIMIT 1',
    [sourceId],
  )
  ensure(!pending, 'Review pending attendance corrections for the duplicate before merging.', 409)
  const [portal] = await sql.all(
    "SELECT id FROM portal_requests WHERE member_id=? AND status='Pending' LIMIT 1",
    [sourceId],
  )
  ensure(!portal, 'Review pending member requests for the duplicate before merging.', 409)
  const linked = await rows<import('../shared/types').Service>(
    sql,
    'SELECT e.data FROM events e JOIN attendance a ON e.id=a.event_id WHERE a.member_id=? AND a.voided=0',
    [sourceId],
  )
  const locked = linked.find((event) => event.register?.status === 'closed')
  ensure(
    !locked,
    'Reopen the closed register for ' +
      locked?.name +
      ' on ' +
      locked?.date +
      ' before merging this attendance history.',
    409,
  )
  const old = await rows<CheckIn>(sql, 'SELECT data FROM attendance WHERE member_id=? AND voided=0', [
    sourceId,
  ])
  let duplicates = 0
  for (const record of old) {
    const [overlap] = await sql.all(
      'SELECT id FROM attendance WHERE member_id=? AND event_id=? AND voided=0',
      [target, record.eventId],
    )
    if (overlap) {
      await sql.run('UPDATE attendance SET voided=1 WHERE id=?', [record.id])
      duplicates++
    } else {
      await sql.run('UPDATE attendance SET member_id=?,data=? WHERE id=?', [
        target,
        JSON.stringify({ ...record, memberId: target }),
        record.id,
      ])
    }
  }
  const tasks = await rows<Task>(sql, 'SELECT data FROM tasks WHERE member_id=?', [sourceId])
  for (const task of tasks) {
    await sql.run('UPDATE tasks SET member_id=?,data=? WHERE id=?', [
      target,
      JSON.stringify({ ...task, memberId: target, version: (task.version ?? 0) + 1 }),
      task.id,
    ])
  }
  await mergeMilestones(sql, sourceId, target)
  await reconcileGroups(
    sql,
    user,
    { ...retiring, status: 'Exited' },
    {
      previous: retiring,
      reason: 'Merged into ' + target + ' · ' + why,
    },
  )
  await sql.run('DELETE FROM member_photos WHERE member_id=?', [sourceId])
  await sql.run('UPDATE members SET retired=1 WHERE id=?', [sourceId])
  await audit(
    sql,
    user,
    'Members merged',
    sourceId + ' → ' + target + ' · ' + duplicates + ' overlapping check-ins · ' + why,
  )
  return {}
}
