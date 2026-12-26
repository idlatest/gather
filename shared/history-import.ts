export const historyLimit = 250
export const historyTime = /^([01]\d|2[0-3]):[0-5]\d$/
export const scheduledImport = 'CSV import · scheduled time'
export const recordedImport = 'CSV import · recorded time'

export type HistoryItem = {
  row: number
  memberId: string
  version: number
  eventId: string
  date: string
  service: string
  time: string
  checkIn?: string
  present: true
}

export type HistoryResult = {
  row: number
  status: 'Ready' | 'Existing' | 'Blocked' | 'Imported'
  detail?: string
  attendanceId?: string
  timeSource?: 'Scheduled time' | 'Recorded time'
}
