import type { Bootstrap, Member } from './types'

export type Handoff = {
  status:
    | 'Ready for collection'
    | 'Collected'
    | 'Lost'
    | 'Revoked'
    | 'Replaced'
    | 'Reprint reason'
    | 'Printed'
    | 'Prior print confirmed'
  at: string
  by: string
  reason?: string
}
export const distributionStatuses = ['To print', 'Printed', 'Ready for collection', 'Collected'] as const
export function currentCard(data: Bootstrap, member: Member) {
  return (
    data.cardDistribution?.[member.id]?.status ?? (data.cardPrints?.[member.id] ? 'Printed' : 'To print')
  )
}
