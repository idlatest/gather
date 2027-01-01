export const messageKinds = [
  'Announcement',
  'Birthday',
  'Anniversary',
  'Visitor welcome',
  'Service reminder',
] as const
export type MessageDraft = {
  kind: (typeof messageKinds)[number]
  date: string
  time: string
  text: string
  department?: string
  committee?: string
  zone?: string
  memberIds?: string[]
  serviceId?: string
}
export const channels = ['Email', 'SMS', 'WhatsApp'] as const
export type Channel = (typeof channels)[number]
export const exclusions = [
  'No permission',
  'Age unverified or under 18',
  'Inactive or visitor',
  'Missing preferred destination',
  'Shared destination',
] as const
export type Exclusion = (typeof exclusions)[number]
export type Audience = {
  total: number
  channels: Record<Channel, number>
  excluded: Record<Exclusion, number>
}
export type MessagePreview = {
  requiresApproval?: boolean
  estimate?: { naira: number; limit?: number }
  ticket: string
  live: boolean
  body: string
  audience: Audience
  recipients: { id: string; channel: Channel }[]
}
export const deliveryStates = [
  'Waiting',
  'Sending',
  'Accepted',
  'Delivered',
  'Skipped',
  'Cancelled',
  'Failed',
  'Uncertain',
] as const
export type DeliveryState = (typeof deliveryStates)[number]
export type MessageBatch = {
  id: string
  draft: MessageDraft
  body: string
  createdAt: string
  author: string
  audience: Audience
  live: boolean
  counts: Record<Exclude<DeliveryState, 'Delivered'>, number> & { Delivered?: number }
}
export type PendingMessage = {
  id: string
  author: string
  createdAt: string
  draft: MessageDraft
  preview: Omit<MessagePreview, 'ticket'>
  own: boolean
}
export type MessageStatus = { enabled: boolean; batches: MessageBatch[]; pending?: PendingMessage[] }
