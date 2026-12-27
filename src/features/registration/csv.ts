import Papa from 'papaparse'
import { csv, membershipId } from '../../lib/analytics'
import type { Member, MemberInput, OrgSettings } from '../../../shared/types'
import { extraKeys, isEnabled } from '../../../shared/organization'
import { memberNameKey, normalizePhone } from '../../../shared/dedup'
import {
  channels,
  cleanInput,
  maritalStatuses,
  memberTypes,
  similarName,
  statuses,
  validate,
  visitorTypes,
} from './member'

export const maxRows = 250

export const columns = [
  'firstName',
  'surname',
  'middleName',
  'registrationType',
  'registrationDate',
  'status',
  'phone',
  'email',
  'consent',
  'signature',
  'signedDate',
  'contactConsent',
  'preferredChannel',
  'altPhone',
  'whatsapp',
  'committee',
  'zone',
  'branch',
  'department',
  'fellowship',
  'household',
  'relationship',
  'gender',
  'dob',
  'maritalStatus',
  'anniversary',
  'baptismYear',
  'street',
  'city',
  'state',
  'country',
  'stateOfOrigin',
  'lga',
  'occupation',
  'skills',
  'emergencyName',
  'emergencyPhone',
  'emergencyRelationship',
  'legacyId',
] as const satisfies readonly (keyof MemberInput | 'legacyId')[]

export type Column = (typeof columns)[number]
export function columnEnabled(column: Column, settings?: OrgSettings) {
  return (
    (column !== 'branch' && column !== 'department' && column !== 'fellowship') ||
    isEnabled(settings, column)
  )
}
export const templateFor = (settings?: OrgSettings) =>
  columns.filter((column) => columnEnabled(column, settings)).join(',') + '\r\n'
export const template = templateFor()
export type Mapping = (Column | '')[]
export type Sheet = {
  headers: string[]
  body: { row: number; values: string[] }[]
}

const labels: Partial<Record<Column, string>> = {
  legacyId: 'Legacy ID (report only)',
  consent: 'Privacy declaration',
  contactConsent: 'Permission to send messages',
  dob: 'Date of birth',
  altPhone: 'Alternative phone',
  phone: 'Primary phone',
  whatsapp: 'WhatsApp',
  state: 'Residential state',
  lga: 'Local government area of origin',
  status: 'Membership status',
  signedDate: 'Date signed',
  emergencyName: 'Emergency contact name',
  emergencyPhone: 'Emergency contact phone',
  emergencyRelationship: 'Emergency contact relationship',
}
export function columnLabel(column: Column) {
  return (
    labels[column] ??
    column[0].toUpperCase() + column.slice(1).replace(/[A-Z]/g, (letter) => ' ' + letter.toLowerCase())
  )
}
const key = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '')
const aliases = new Map<string, Column>([
  ...columns.map((column) => [key(column), column] as const),
  ['lastname', 'surname'],
  ['givenname', 'firstName'],
  ['dateofbirth', 'dob'],
  ['emailaddress', 'email'],
  ['primaryphonenumber', 'phone'],
  ['primaryphone', 'phone'],
  ['phonenumber', 'phone'],
  ['alternativephonenumber', 'altPhone'],
  ['whatsappnumber', 'whatsapp'],
  ['membershipstatus', 'status'],
  ['yearofbaptism', 'baptismYear'],
  ['preferredcommunicationchannel', 'preferredChannel'],
  ['emergencycontactname', 'emergencyName'],
  ['emergencycontactphone', 'emergencyPhone'],
  ['streetarea', 'street'],
  ['citytown', 'city'],
  ['residentialstate', 'state'],
  ['stateofresidence', 'state'],
  ['localgovernmentarea', 'lga'],
  ['localgovermentarea', 'lga'],
  ['localgovernmentareaoforigin', 'lga'],
  ['localgovernmentarealga', 'lga'],
  ['lgaoforigin', 'lga'],
  ['familyname', 'surname'],
  ['datejoined', 'registrationDate'],
  ['joiningdate', 'registrationDate'],
  ['dateofregistration', 'registrationDate'],
  ['datesigned', 'signedDate'],
  ['signedname', 'signature'],
  ['primarymobile', 'phone'],
  ['mobilenumber', 'phone'],
  ['mobilephone', 'phone'],
  ['mobile', 'phone'],
  ['alternativephone', 'altPhone'],
  ['alternatephone', 'altPhone'],
  ['whatsappphonenumber', 'whatsapp'],
  ['preferredcontactmethod', 'preferredChannel'],
  ['campus', 'branch'],
  ['branchorcampus', 'branch'],
  ['departmentname', 'department'],
  ['departments', 'department'],
  ['committees', 'committee'],
  ['fellowships', 'fellowship'],
  ['fellowshipname', 'fellowship'],
  ['householdname', 'household'],
  ['weddinganniversary', 'anniversary'],
  ['occupationprofession', 'occupation'],
  ['skillsorprofessionalexpertise', 'skills'],
  ['emergencycontactphonenumber', 'emergencyPhone'],
  ['emergencycontactrelationship', 'emergencyRelationship'],
  ['privacyconsent', 'consent'],
  ['dataconsent', 'consent'],
  ['communicationconsent', 'contactConsent'],
  ['memberid', 'legacyId'],
  ['membershipid', 'legacyId'],
  ['membernumber', 'legacyId'],
  ['memberno', 'legacyId'],
  ['membershipnumber', 'legacyId'],
  ['membershipno', 'legacyId'],
  ['churchmembershipnumber', 'legacyId'],
  ['oldmemberid', 'legacyId'],
  ['oldid', 'legacyId'],
])

const choices: Partial<Record<Column, readonly string[]>> = {
  status: [...statuses, 'Visitor'],
  registrationType: [...memberTypes, ...visitorTypes],
  preferredChannel: channels,
  gender: ['Male', 'Female'],
  maritalStatus: maritalStatuses,
}

export type PreviewRow = {
  row: number
  legacyId?: string
  data: MemberInput
  errors: string[]
  warnings: string[]
}

export function readSheet(text: string): Sheet {
  if (text.includes('\0') || text.includes('\uFFFD'))
    throw new Error('Save the spreadsheet as UTF-8 CSV and try again.')
  // Parse the entire size-limited file. Papa's preview limit counts blank lines
  // before filtering, which could otherwise truncate a spreadsheet silently.
  const parsed = Papa.parse<string[]>(text, { delimiter: ',' })
  if (parsed.errors.length) throw new Error('Check the CSV quotation marks and try again.')
  const [heading, ...body] = parsed.data
    .map((values, i) => ({ values, row: i + 1 }))
    .filter(({ values }) => values.some((cell) => cell.trim()))
  if (!heading || !body.length) throw new Error('Include a header and at least one data row.')
  if (body.length > maxRows) throw new Error(`Please use files with up to ${maxRows} rows each.`)
  if (heading.values.length > 100)
    throw new Error('Remove unused columns. Each file can have up to 100 columns.')
  return { headers: heading.values.map((value) => value.trim()), body }
}

export function suggestedMapping(sheet: Sheet): Mapping {
  return sheet.headers.map((label) => aliases.get(key(label)) ?? '')
}

export function mappingError(fields: Mapping) {
  const known = fields.filter((field) => field !== '')
  const duplicate = known.find((field, i) => known.indexOf(field) !== i)
  if (duplicate)
    return 'Each field may appear only once in the header. Resolve “' + columnLabel(duplicate) + '”.'
  for (const name of ['firstName', 'surname', 'registrationDate', 'consent'] as const)
    if (!fields.includes(name))
      return 'Missing column “' + columnLabel(name) + '”. Map a source column or correct the CSV file.'
}

export function previewCSV(text: string, members: Member[], settings?: OrgSettings) {
  const sheet = readSheet(text)
  return previewSheet(sheet, suggestedMapping(sheet), members, settings)
}

// Only approved fields are copied into registration requests. Original IDs stay
// in the browser for matching against a separate historical attendance file.
export function previewSheet(
  { headers, body }: Sheet,
  fields: Mapping,
  members: Member[],
  settings?: OrgSettings,
) {
  if (
    fields.length !== headers.length ||
    fields.some((field) => field !== '' && !columns.includes(field))
  )
    throw new Error('Check the selected columns.')
  const invalid = mappingError(fields)
  if (invalid) throw new Error(invalid)
  const legacyIndex = fields.indexOf('legacyId')
  const legacyRows = new Map<string, number[]>()
  if (legacyIndex >= 0)
    for (const { row, values } of body) {
      const value = values[legacyIndex]?.trim()
      if (value) legacyRows.set(value, [...(legacyRows.get(value) ?? []), row])
    }

  const names = new Map<string, string>()
  const phones = new Map<string, string>()
  const emails = new Map<string, string>()
  function remember(person: MemberInput, label: string) {
    names.set(memberNameKey(person), label)
    if (person.phone) phones.set(normalizePhone(person.phone), label)
    if (person.email) emails.set(person.email.toLowerCase(), label)
  }
  for (const member of members) remember(member, membershipId(member))

  const rows: PreviewRow[] = body.map(({ values, row }) => {
    const errors: string[] = []
    const warnings: string[] = []
    const record: Partial<Record<Exclude<Column, 'legacyId'>, string | boolean>> &
      Pick<MemberInput, (typeof extraKeys)[keyof typeof extraKeys]> = {}
    const id = values[legacyIndex]?.trim()
    let legacyId: string | undefined
    if (values.length !== fields.length) errors.push('Column count differs from the header.')
    else if (id) {
      if (!safeLegacyId(id))
        errors.push(
          'Check the legacy ID. Use up to 120 characters and avoid formula prefixes or control characters.',
        )
      else {
        legacyId = id
        const matches = legacyRows.get(id)!
        if (matches.length > 1)
          errors.push('Legacy ID repeated on row ' + matches.find((other) => other !== row) + '.')
      }
    } else if (legacyRows.size) warnings.push('No legacy ID for attendance matching.')
    fields.forEach((field, index) => {
      const value = values[index]?.trim()
      if (!field || field === 'legacyId' || !value) return
      if (!columnEnabled(field, settings)) {
        errors.push(
          `${columnLabel(field)} is disabled. Choose Ignore under Review columns or enable it before importing.`,
        )
      } else if (field === 'committee' || field === 'department' || field === 'fellowship') {
        const [first, ...others] = value.split('|').map((name) => name.trim())
        if (!first || others.some((name) => !name))
          errors.push(`Fill in each ${field} name between separators.`)
        record[field] = first
        if (others.length) record[extraKeys[field]] = others
      } else if ((field === 'branch' || field === 'zone') && value.includes('|')) {
        errors.push(`Enter one ${field} per person.`)
      } else if (field === 'consent' || field === 'contactConsent') {
        if (!/^(yes|no|true|false|1|0)$/i.test(value)) errors.push(`Use yes or no for ${field}.`)
        record[field] = /^(yes|true|1)$/i.test(value)
      } else if (choices[field]) {
        const match = choices[field].find((option) => key(option) === key(value))
        if (match) record[field] = match
        else errors.push(`Unknown ${field}.`)
      } else record[field] = value
    })
    record.registrationType ??= record.status === 'Visitor' ? 'First-Time Visitor' : 'Existing Member'
    const visitor = String(record.registrationType).endsWith('Visitor')
    record.status ??= visitor
      ? 'Visitor'
      : record.registrationType === 'New Member'
        ? 'New Member'
        : 'Active Member'
    if ((record.status === 'Visitor') !== visitor) errors.push('Visitor type and status disagree.')
    record.contactConsent ??= false
    const data = cleanInput(record as MemberInput)
    errors.push(...Object.values(validate(data)))
    if (!data.phone) warnings.push('Missing phone number.')
    if (data.firstName && data.surname) {
      const name = memberNameKey(data)
      const match =
        names.get(name) ||
        (data.phone && phones.get(normalizePhone(data.phone))) ||
        (data.email && emails.get(data.email.toLowerCase()))
      if (match) errors.push(`Possible duplicate of ${match}.`)
      else {
        for (const [existing, label] of names) {
          if (similarName(name, existing)) {
            warnings.push(`Similar name to ${label}. Check spelling.`)
            break
          }
        }
      }
    }
    if (!errors.length) remember(data, `row ${row}`)
    return { row, legacyId, data, errors, warnings }
  })
  return { rows, ignored: headers.filter((_, index) => !fields[index]) }
}

function safeLegacyId(id: string) {
  return id.length <= 120 && !/^[=+@'-]/.test(id.normalize('NFKC').trim()) && !/[\p{Cc}\p{Cf}]/u.test(id)
}

export type ImportRow = PreviewRow & {
  selected: boolean
  saved?: boolean
  memberId?: string
  failure?: string
}

// Omit private profile fields and free-form server errors. A failed request can
// lose its response after a successful write, so do not infer an assigned ID.
export function reconciliationCSV(rows: ImportRow[]) {
  return (
    'sourceRow,legacyId,memberId,status,notes\r\n' +
    csv(
      rows.map((r) => {
        const state = r.saved
          ? 'Imported'
          : r.failure
            ? 'Failed'
            : r.errors.length
              ? 'Blocked'
              : r.selected
                ? 'Selected'
                : 'Skipped'
        const notes = r.failure
          ? 'Check the directory before retrying.'
          : [...r.errors, ...r.warnings].join(' ')
        return [
          r.row,
          r.legacyId && safeLegacyId(r.legacyId) ? r.legacyId : '',
          r.saved ? (r.memberId ?? '') : '',
          state,
          notes,
        ]
      }),
    )
  )
}
