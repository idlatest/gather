import { departed, type Member, type Task, type TaskKind } from './types'

export function canContact(member: Member, today: string) {
  const adultCutoff = String(Number(today.slice(0, 4)) - 18) + today.slice(4)
  return (
    member.contactConsent === true &&
    !departed(member) &&
    member.status !== 'On Leave' &&
    (!member.dob || member.dob <= adultCutoff)
  )
}

export function taskKind(task: Task): TaskKind {
  if (task.kind) return task.kind
  if (/^visitor welcome/i.test(task.reason)) return 'Visitor welcome'
  if (/^new member (welcome|integration)/i.test(task.reason)) return 'New member integration'
  return 'General'
}

export function defaultReminder(due: string) {
  return new Date(Date.parse(due) - 86400000).toISOString().slice(0, 10)
}

export const escalationDays = 3

export function reminderDate(task: Task) {
  return task.remindOn || defaultReminder(task.due)
}

export function needsAcknowledgement(task: Task) {
  return task.status !== 'Completed' && !!task.escalation && !task.escalation.acknowledgedAt
}

export function careNotifications(open: Task[], today: string, supervisor: boolean) {
  const escalations: Task[] = []
  const reminders: Task[] = []
  for (const task of open) {
    if (task.status === 'Completed') continue
    if (supervisor && needsAcknowledgement(task)) escalations.push(task)
    else if (reminderDate(task) <= today) reminders.push(task)
  }
  return { escalations, reminders }
}
