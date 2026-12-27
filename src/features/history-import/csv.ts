import Papa from 'papaparse'
import {
  historyLimit,
  historyTime,
  type HistoryItem,
  type HistoryResult,
} from '../../../shared/history-import'
import { departed, type Bootstrap, type Service } from '../../../shared/types'
import { fullName, membershipId } from '../../lib/analytics'

export const template = 'memberId,date,time,service,present,checkIn\r\n'
export type HistoryRow = HistoryResult & {
  label?: string
  displayId?: string
  item?: HistoryItem
  warning?: string
  selected: boolean
}

const normalize = (value: string) => value.toLowerCase().replace(/[ _-]/g, '')
function parse(source: string, limit: number) {
  if (source.length > 1_000_000) throw Error('Use CSV files of up to 1 MB.')
  const records: { row: number; cells: string[] }[] = []
  let fields: string[] = []
  let row = 0
  Papa.parse<string[]>(source, {
    delimiter: ',',
    step({ data, errors }) {
      row++
      if (errors.length) throw Error('Check CSV quoting and encoding.')
      const cells = data.map((c) => c.trim())
      if (!cells.some(Boolean)) return
      if (!fields.length) fields = cells.map(normalize)
      else {
        if (records.length === limit) throw Error('Use up to ' + limit + ' rows per file.')
        records.push({ row, cells })
      }
    },
  })
  if (!records.length) throw Error('Include a header and at least one data row.')
  if (fields.some((name) => !name) || new Set(fields).size !== fields.length)
    throw Error('Use distinct, non-empty column headings.')
  return { fields, records }
}
function idMap(source: string, resolveId: (id: string) => string) {
  const { fields, records } = parse(source, 5000)
  const legacy = fields.indexOf('legacyid'),
    member = fields.indexOf('memberid'),
    status = fields.indexOf('status')
  if (legacy < 0 || member < 0) throw Error('The mapping needs legacyId and memberId columns.')
  const ids = new Map<string, string>()
  for (const { cells, row } of records) {
    if (cells.length !== fields.length) throw Error('Check the mapping column count on row ' + row + '.')
    if (status >= 0 && cells[status] !== 'Imported') continue
    const value = cells[legacy]
    if (!value || !cells[member]) continue
    if (
      value.length > 120 ||
      /^[=+@'-]/.test(value.normalize('NFKC').trim()) ||
      /[\p{Cc}\p{Cf}]/u.test(value)
    )
      throw Error('Unsafe legacy ID on mapping row ' + row + '.')
    const memberId = resolveId(cells[member])
    const mapped = ids.get(value)
    if (mapped && mapped !== memberId) throw Error('Conflicting legacy ID on mapping row ' + row + '.')
    ids.set(value, memberId)
  }
  if (!ids.size) throw Error('No imported ID mappings were found.')
  return ids
}

const slot = (date: string, time: string, name: string) => JSON.stringify([date, time, name])
export function readHistory(
  source: string,
  mapping: string | undefined,
  data: Pick<Bootstrap, 'members' | 'events'>,
) {
  const { fields, records } = parse(source, historyLimit)
  const permitted = ['memberid', 'legacyid', 'eventid', 'date', 'time', 'service', 'present', 'checkin']
  if (fields.some((name) => !permitted.includes(name)))
    throw Error('Unrecognized attendance columns. Use the template headings.')
  if (!fields.includes('present')) throw Error('Include a present column to confirm each visit.')
  if (!fields.includes('memberid') && !fields.includes('legacyid'))
    throw Error('Include memberId or legacyId.')
  const parts = ['date', 'time', 'service'].filter((k) => fields.includes(k))
  if (parts.length !== 3 && (!fields.includes('eventid') || parts.length))
    throw Error('Use eventId or all three fields date, time and service.')
  const members = new Map(data.members.map((m) => [m.id, m]))
  const publicIds = new Map<string, string>()
  for (const { id, publicId } of data.members) {
    if (!publicId) continue
    if (publicIds.has(publicId) || members.has(publicId))
      throw Error('Ambiguous membership number. Check the member directory.')
    publicIds.set(publicId, id)
  }
  // Both generations of reconciliation files must resolve to the same attendance key.
  const resolveId = (id: string) => publicIds.get(id.toUpperCase()) ?? id
  const ids = mapping ? idMap(mapping, resolveId) : undefined
  const services = new Map(data.events.map((e) => [e.id, e]))
  const bySlot = new Map<string, Service | null>()
  for (const event of data.events) {
    const key = slot(event.date, event.time, event.name)
    bySlot.set(key, bySlot.has(key) ? null : event)
  }
  const seen = new Map<string, HistoryRow>()
  return records.map<HistoryRow>(({ row, cells }) => {
    const blocked = (detail: string): HistoryRow => ({ row, detail, status: 'Blocked', selected: false })
    const get = (name: string) => cells[fields.indexOf(name)] || ''
    if (cells.length !== fields.length) return blocked('Column count differs from the header.')
    if (!['yes', 'true', 'present', '1'].includes(get('present').toLowerCase()))
      return blocked('Attendance is not confirmed.')
    const legacy = get('legacyid')
    const mapped = ids?.get(legacy)
    if (legacy && !mapped)
      return blocked(ids ? 'Unknown legacy ID.' : 'Provide a member ID mapping CSV.')
    const direct = resolveId(get('memberid'))
    if (mapped && direct && mapped !== direct) return blocked('Member and legacy ID disagree.')
    const person = members.get(mapped || direct)
    if (!person) return blocked('Unknown member ID.')
    const date = get('date'),
      time = get('time'),
      service = get('service')
    const byId = services.get(get('eventid'))
    if (get('eventid') && !byId) return blocked('Unknown event ID.')
    const matched = bySlot.get(slot(date, time, service))
    if (!byId && matched === null) return blocked('Multiple services match. Use eventId.')
    const event = byId || matched
    if (!event) return blocked('No matching service. Check date, time and service name.')
    if (
      (date || time || service) &&
      (date !== event.date || time !== event.time || service !== event.name)
    )
      return blocked('Event ID and service details disagree.')
    const checkIn = get('checkin')
    if (checkIn && !historyTime.test(checkIn)) return blocked('Use HH:mm for checkIn.')
    const key = person.id + '|' + event.id
    const previous = seen.get(key)
    if (previous) {
      if (previous.item?.checkIn !== (checkIn || undefined)) {
        previous.status = 'Blocked'
        previous.detail = 'Conflicting check-in times in this file.'
        previous.selected = false
      }
      return blocked('Repeated member and service from row ' + previous.row + '.')
    }
    const warnings = []
    if (departed(person) || person.status === 'On Leave')
      warnings.push('Current status · ' + person.status + '.')
    if (event.date < person.registrationDate) warnings.push('Service predates registration.')
    const item: HistoryItem = {
      row,
      memberId: person.id,
      version: person.profileVersion ?? 0,
      eventId: event.id,
      date: event.date,
      time: event.time,
      service: event.name,
      present: true,
      checkIn: checkIn || undefined,
    }
    const preview: HistoryRow = {
      row,
      item,
      label: fullName(person),
      displayId: membershipId(person),
      status: 'Ready',
      warning: warnings.join(' '),
      selected: !warnings.length,
    }
    seen.set(key, preview)
    return preview
  })
}
