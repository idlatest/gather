import type { Bootstrap, Member } from '../../../shared/types'

export type PrintStatus = 'pending' | 'printed' | 'all'
export type CardRange = {
  status: PrintStatus
  dateBy: 'added' | 'registered' | 'printed'
  from: string
  until: string
  startTime: string
  endTime: string
}

export function defaultRange(status: PrintStatus = 'pending'): CardRange {
  return {
    status,
    dateBy: status === 'printed' ? 'printed' : 'added',
    from: '',
    until: '',
    startTime: '',
    endTime: '',
  }
}

type Records = Pick<Bootstrap, 'cardPrints' | 'memberAddedAt'>
export function printEntry(m: Member, data: Records) {
  return { id: m.id, qrHash: m.qrHash, printedAt: data.cardPrints?.[m.id] ?? null }
}

// Time inputs always refer to the church's clock, even on a travelling administrator's device.
// The end minute is inclusive, so a batch recorded at 09:14:59.999 still matches 09:14.
export function printWindow(range: CardRange, data: Records) {
  const { status, dateBy, from, until, startTime, endTime } = range
  const calendar = dateBy === 'registered'
  const start = from
    ? Date.parse(from + 'T' + ((!calendar && startTime) || '00:00') + ':00+01:00')
    : -Infinity
  const end = until
    ? Date.parse(until + 'T' + ((!calendar && endTime) || '23:59') + ':00+01:00') + 60000
    : Infinity
  const invalid = !(start < end)
  function matches(m: Member) {
    const printed = data.cardPrints?.[m.id]
    if (invalid || (status === 'pending' && printed) || (status === 'printed' && !printed)) return false
    if (!from && !until) return true
    if (calendar) return (!from || m.registrationDate >= from) && (!until || m.registrationDate <= until)
    const iso = dateBy === 'printed' ? printed : data.memberAddedAt?.[m.id]
    if (!iso) return false
    const at = Date.parse(iso)
    return start <= at && at < end
  }
  return { invalid, matches }
}

const stamp = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})
export const cardTime = (iso: string) => stamp.format(new Date(iso)) + ' WAT'
