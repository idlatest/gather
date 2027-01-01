import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { accessPolicy, recordedAdult } from './access-policy'
import { canContact, defaultReminder, taskKind } from '../shared/care'
import { departed, taskKinds, taskResults, type Task, type User } from '../shared/types'
import type { Query } from './database'
import { id, reason, text } from './members'
import { audit, ensure, isAdmin, lagosDay, lookupMember, rows } from './store'

const assignment = { officer: text, due: z.iso.date(), remindOn: z.iso.date().optional() }
const create = z.strictObject({
  memberId: id,
  reason,
  kind: z.enum(taskKinds).optional(),
  ...assignment,
})
const batch = create.omit({ memberId: true, kind: true, remindOn: true }).extend({
  memberIds: z.array(id).min(1).max(100),
})

// The route holds a single write transaction. A conflict rolls back every assignment.
export async function assignBatch(sql: Query, user: User, users: Map<string, User>, body: unknown) {
  const { memberIds, ...fields } = batch.parse(body)
  ensure(new Set(memberIds).size === memberIds.length, 'Choose each person once.')
  ensure(fields.due >= lagosDay(), 'Choose today or a future date.')
  const created: Task[] = []
  for (const memberId of memberIds) {
    created.push(await task(sql, user, users, { memberId, ...fields, kind: 'General' }))
  }
  return created
}

const version = z.number().int().nonnegative()
const update = z
  .strictObject({
    ...assignment,
    version,
    status: z.enum(['Open', 'In progress', 'Completed']),
    outcome: reason,
    result: z.enum(taskResults),
  })
  .partial()
const decision = z.strictObject({
  action: z.enum(['escalate', 'acknowledge']),
  version,
  outcome: reason,
})
const patch = z.union([update, decision])

function checkOfficer(users: Map<string, User>, officer: string) {
  ensure(users.get(officer)?.role === 'care', 'Select a follow-up officer')
}

// Runs inside the same serialized write transaction as the insert or reopening.
async function checkAssignment(sql: Query, value: Task, today: string) {
  const { profile } = await lookupMember(sql, value.memberId)
  ensure(!departed(profile), 'This member has left or transferred')
  if ((await accessPolicy(sql)).restricted.includes('careCheck'))
    ensure(recordedAdult(profile.dob, today), 'Follow-up requires a recorded adult date of birth.')
  const kind = taskKind(value)
  if (profile.status === 'Visitor' || kind !== 'General')
    ensure(canContact(profile, today), 'Contact is restricted for this profile')
  if (kind === 'Visitor welcome')
    ensure(profile.status === 'Visitor', 'Select a visitor for this welcome')
  if (kind === 'New member integration')
    ensure(
      profile.status === 'New Member' || profile.registrationType === 'New Member',
      'Select a new member for integration',
    )
  const existing = await rows<Task>(sql, 'SELECT data FROM tasks WHERE member_id=?', [value.memberId])
  ensure(
    !existing.some((item) => item.status !== 'Completed'),
    'This person already has an open follow-up. Review it before assigning another.',
    409,
  )
}

function recordDecision(
  value: Task,
  input: z.infer<typeof decision>,
  user: User,
  manager: boolean,
  at: string,
) {
  ensure(value.status !== 'Completed', 'Reopen the follow-up before escalating it', 409)
  const entry = { by: user.name, at, outcome: input.outcome }
  if (input.action === 'escalate') {
    ensure(!value.escalation, 'This follow-up has already been escalated', 409)
    value.escalation = { at, cause: 'Requested' }
    value.history.push({ ...entry, event: 'escalation' })
    return 'Follow-up escalated'
  }
  ensure(manager, 'Only managers can acknowledge escalations', 403)
  ensure(value.escalation && !value.escalation.acknowledgedAt, 'No escalation awaits review', 409)
  value.escalation.acknowledgedAt = at
  value.escalation.acknowledgedBy = user.name
  value.history.push({ ...entry, event: 'acknowledgement' })
  return 'Escalation acknowledged'
}

export async function task(
  sql: Query,
  user: User,
  users: Map<string, User>,
  body: unknown,
  target?: string,
) {
  const manager = isAdmin(user) || user.role === 'pastor'
  ensure(manager || (user.role === 'care' && target), 'Not authorized', 403)
  const now = Date.now()
  const at = new Date(now).toISOString()
  const today = lagosDay(now)
  if (!target) {
    const data = create.parse(body)
    checkOfficer(users, data.officer)
    const remindOn = data.remindOn ?? defaultReminder(data.due)
    ensure(remindOn <= data.due, 'Choose a reminder on or before the due date')
    const value: Task = {
      ...data,
      id: randomUUID(),
      status: 'Open',
      version: 1,
      createdAt: at,
      remindOn,
      history: [],
    }
    value.kind = taskKind(value)
    await checkAssignment(sql, value, today)
    await sql.run('INSERT INTO tasks (id,member_id,data) VALUES (?,?,?)', [
      value.id,
      value.memberId,
      JSON.stringify(value),
    ])
    await audit(sql, user, 'Follow-up assigned', value.id)
    return value
  }

  const [previous] = await rows<Task>(sql, 'SELECT data FROM tasks WHERE id=?', [target])
  ensure(previous && (manager || previous.officer === user.id), 'Assignment not found', 404)
  ensure(manager || previous.status !== 'Completed', 'Completed follow-ups are read-only', 403)
  const input = patch.parse(body)
  if ((await accessPolicy(sql)).restricted.includes('careCheck')) {
    const { profile } = await lookupMember(sql, previous.memberId)
    if (!recordedAdult(profile.dob, today)) {
      ensure(manager, 'Assignment not found', 404)
      ensure(
        !('officer' in input && input.officer && input.officer !== previous.officer),
        'Follow-up requires a recorded adult date of birth.',
      )
      ensure(
        !(
          'result' in input &&
          input.result &&
          input.result !== 'No further contact' &&
          input.result !== 'Referred'
        ),
        'Contact is restricted for this profile.',
      )
    }
  }
  const current = previous.version ?? 0
  if (input.version !== undefined)
    ensure(input.version === current, 'This follow-up changed. Reopen it and review the changes.', 409)

  const value = { ...previous, version: current + 1 }
  let action = 'Follow-up updated'
  if ('action' in input) {
    action = recordDecision(value, input, user, manager, at)
  } else {
    const { due, officer, status, remindOn, result, outcome } = input
    // Older clients can still submit basic updates. Workflow changes require a version.
    ensure(
      input.version !== undefined || (!result && !remindOn),
      'Include the current follow-up version',
    )
    ensure(manager || (!officer && !due), 'Only managers can change the assignment or due date', 403)
    const notes = [outcome]
    if (officer && officer !== value.officer) {
      checkOfficer(users, officer)
      value.officer = officer
      notes.push('Assigned to ' + officer)
    }
    if (status && status !== previous.status) {
      if (status === 'Completed') {
        ensure(outcome, 'Enter an outcome before completing')
        delete value.escalation
      } else if (previous.status === 'Completed') {
        checkOfficer(users, value.officer)
        await checkAssignment(sql, value, today)
      }
      value.status = status
      notes.push(status)
    }
    if (result && result !== 'No further contact' && result !== 'Referred') {
      const { profile } = await lookupMember(sql, value.memberId)
      ensure(canContact(profile, today), 'Contact is restricted for this profile')
    }
    if (due && due !== previous.due) {
      value.due = due
      notes.push('Due ' + due)
      if (!value.remindOn || value.remindOn > due || value.remindOn === defaultReminder(previous.due))
        value.remindOn = defaultReminder(due)
    }
    const postponed = value.due !== previous.due && value.due > today
    const replaced =
      value.officer !== previous.officer && value.escalation?.cause === 'Officer unavailable'
    if (value.escalation && (postponed || replaced)) {
      if (postponed) ensure(outcome, 'Explain the new due date before clearing the escalation')
      delete value.escalation
      notes.push('Escalation cleared')
    }
    if (remindOn) {
      ensure(remindOn <= value.due, 'Choose a reminder on or before the due date')
      value.remindOn = remindOn
    }
    if (value.remindOn && value.remindOn !== previous.remindOn) notes.push('Reminder ' + value.remindOn)
    const summary = notes.filter(Boolean).join(' · ') || result
    ensure(summary, 'Add an outcome or change the follow-up')
    value.history.push({
      by: user.name,
      at,
      event: 'update',
      outcome: summary,
      ...(result && { result }),
    })
  }
  await sql.run('UPDATE tasks SET data=? WHERE id=?', [JSON.stringify(value), target])
  await audit(sql, user, action, target + ' · ' + value.status)
  return value
}
