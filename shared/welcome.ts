import { dayOffset, eligible } from './analytics'
import { taskKind } from './care'
import type { Bootstrap, Member, Task } from './types'

export const welcomeStages = [
  'Awaiting assignment',
  'Active',
  'Completed',
  'Contact restricted',
] as const
export type WelcomeStage = (typeof welcomeStages)[number]
export type WelcomeRow = {
  member: Member
  kind: 'Visitor welcome' | 'New member integration'
  stage: WelcomeStage
  visits: number
  first?: string
  last?: string
  task?: Task
}

function assignmentRank(task: Task, kind: WelcomeRow['kind']) {
  const matches = taskKind(task) === kind
  // An open case should be reviewed before another officer is assigned. A completed
  // visitor welcome, however, cannot complete a subsequent membership integration.
  if (task.status !== 'Completed') return matches ? 3 : 2
  return matches ? 1 : 0
}

function lastUpdate(task: Task) {
  return Date.parse(task.history.at(-1)?.at ?? task.createdAt ?? task.due)
}

// Supply the confirmed station snapshot, never the roster with pending scans appended.
export function welcomeQueue(data: Bootstrap, today: string): WelcomeRow[] {
  if (!['system', 'admin', 'pastor'].includes(data.user.role)) return []
  const since = dayOffset(today, -30)
  const people = new Map<string, WelcomeRow>()
  for (const member of data.members) {
    if (member.registrationDate > today) continue
    const visitor = member.status === 'Visitor'
    const recent = member.registrationType === 'New Member' && member.registrationDate >= since
    if (!visitor && !(eligible(member) && (member.status === 'New Member' || recent))) continue
    people.set(member.id, {
      member,
      kind: visitor ? 'Visitor welcome' : 'New member integration',
      stage:
        data.contactEligibility?.[member.id] === true ? 'Awaiting assignment' : 'Contact restricted',
      visits: 0,
    })
  }
  if (!people.size) return []

  for (const task of data.tasks) {
    const row = people.get(task.memberId)
    if (!row) continue
    const rank = assignmentRank(task, row.kind)
    if (!rank) continue
    if (row.task) {
      const current = assignmentRank(row.task, row.kind)
      if (current > rank || (current === rank && lastUpdate(row.task) >= lastUpdate(task))) continue
    }
    row.task = task
    if (row.stage !== 'Contact restricted')
      row.stage = task.status === 'Completed' ? 'Completed' : 'Active'
  }

  const events = new Map(data.events.map((event) => [event.id, event.date]))
  const dates = new Map<string, Set<string>>()
  for (const { memberId, eventId } of data.attendance) {
    const row = people.get(memberId)
    const day = events.get(eventId)
    if (!row || !day || day > today) continue
    const prior = data.priorVisitorRegistrations?.[memberId]
    if (day < row.member.registrationDate && (!prior || day < prior)) continue
    let seen = dates.get(memberId)
    if (!seen) dates.set(memberId, (seen = new Set()))
    if (seen.has(day)) continue
    seen.add(day)
    row.visits++
    if (!row.first || day < row.first) row.first = day
    if (!row.last || day > row.last) row.last = day
  }

  return [...people.values()].sort(
    (a, b) =>
      welcomeStages.indexOf(a.stage) - welcomeStages.indexOf(b.stage) ||
      b.member.registrationDate.localeCompare(a.member.registrationDate) ||
      a.member.surname.localeCompare(b.member.surname),
  )
}
