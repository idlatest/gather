import type { Service } from './types'

export type Headcount = {
  physical: number
  anonymous: number
  unregisteredVisitors: number
}

// Only the status is needed at the door. Individual check-ins remain the
// source of participation statistics, never the extra headcount.
export type Register = {
  status: 'reconciliation' | 'closed'
  version?: number
  counts?: Headcount
  updatedAt?: string
}

export type RegisterReview = {
  status: 'open' | Register['status']
  version: number
  counts?: Headcount
  updatedAt?: string
  qr: number
  manual: number
  corrections: number
  stations: { name: string; pending: number; lastSeen: string; paused: boolean }[]
}

export function registerLabel(event: Service, today: string) {
  if (event.date > today) return 'Scheduled'
  if (event.register?.status === 'closed') return 'Closed'
  return event.register || event.date < today ? 'Reconciliation' : 'Open'
}

export function difference(counts: Headcount, checkIns: number) {
  return counts.physical - counts.anonymous - counts.unregisteredVisitors - checkIns
}
