import type { Role } from '../../../shared/types'

export const roleLabels: Record<Role, string> = {
  attendance: 'Attendance officer',
  care: 'Follow-up officer',
  leader: 'Department leader',
  member: 'Member',
  pastor: 'Pastor',
  admin: 'Church administrator',
  system: 'System administrator',
}
export const access: Record<Role, string> = {
  attendance: 'Checks people in, views attendance and requests corrections.',
  care: 'Sees assigned follow-ups and records contact outcomes.',
  leader: 'Sees basic member details and attendance for one department or fellowship.',
  member: 'Sees a linked personal profile, membership card and attendance history.',
  pastor: 'Reviews participation across the church and manages follow-up assignments.',
  admin: 'Manages profiles, cards, services, attendance, corrections and follow-ups.',
  system: 'Has full access to all church records and can manage user accounts and settings.',
}
export const validUsername = (username: string) => /^(?!\.+$)[a-z0-9_.@-]{1,120}$/i.test(username)
export const usernameHint = 'Use letters, numbers, dots, underscores, hyphens or @ for the username.'
