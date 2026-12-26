import type { Member, MemberInput } from '../../../shared/types'

export const memberTypes = ['New Member', 'Existing Member', 'Transferred Member'] as const
export const visitorTypes = ['First-Time Visitor', 'Returning Visitor'] as const
export const statuses = [
  'New Member',
  'Active Member',
  'On Leave',
  'Transferred',
  'Exited',
  'Student',
] as const
export const channels = ['Phone Call', 'SMS', 'WhatsApp', 'Email'] as const
export const maritalStatuses = ['Single', 'Married', 'Widowed', 'Divorced'] as const

const lagosDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Lagos' })
export const today = () => lagosDate.format(new Date())

export function initialValues(member?: Member, visitor = false): MemberInput {
  if (member) {
    const { id: _id, qrHash: _qrHash, profileVersion: _version, ...values } = member
    return values
  }
  return {
    firstName: '',
    surname: '',
    registrationType: visitor ? 'First-Time Visitor' : 'New Member',
    registrationDate: today(),
    status: visitor ? 'Visitor' : 'New Member',
    consent: false,
    contactConsent: false,
  }
}

export function cleanInput(value: MemberInput) {
  return Object.fromEntries(
    Object.entries(value)
      .map(([key, item]) => [key, typeof item === 'string' ? item.trim().replace(/\s+/g, ' ') : item])
      .filter(([, item]) => item !== '' && item !== undefined),
  ) as MemberInput
}

function validDate(date: string) {
  const value = new Date(date)
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    !Number.isNaN(value.valueOf()) &&
    value.toISOString().slice(0, 10) === date &&
    date <= today()
  )
}

export type Errors = Partial<Record<keyof MemberInput, string>>

export function validate(input: MemberInput, editing = false): Errors {
  const errors: Errors = {}
  for (const key of Object.keys(input) as (keyof MemberInput)[]) {
    const value = input[key]
    if (typeof value === 'string' && value.length > textLimit(key)) {
      errors[key] = `Limit ${key} to ${textLimit(key)} characters.`
    }
  }
  for (const key of ['firstName', 'surname'] as const) {
    if (!input[key]?.trim() || !/\p{L}/u.test(input[key])) {
      errors[key] = key === 'firstName' ? 'Enter a first name.' : 'Enter a surname.'
    }
  }
  if (!input.registrationDate || !validDate(input.registrationDate)) {
    errors.registrationDate = 'Use a valid registration date on or before today.'
  }
  if (
    input.anniversary &&
    (!validDate(input.anniversary) ||
      input.anniversary > today() ||
      (input.dob && input.anniversary < input.dob))
  )
    errors.anniversary = 'Enter a valid anniversary between birth and today.'
  if (input.dob && (!validDate(input.dob) || input.dob > input.registrationDate)) {
    errors.dob = 'Enter a birth date on or before registration.'
  }
  if (
    input.baptismYear &&
    (!/^\d{4}$/.test(input.baptismYear) ||
      input.baptismYear > today().slice(0, 4) ||
      input.baptismYear < '1900' ||
      input.baptismYear < (input.dob?.slice(0, 4) || '1900'))
  ) {
    errors.baptismYear = 'Check the baptism year.'
  }
  if (input.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(input.email)) {
    errors.email = 'Enter a valid email address.'
  }
  const phones = {
    phone: 'primary',
    whatsapp: 'WhatsApp',
    altPhone: 'alternative',
    emergencyPhone: 'emergency',
  }
  for (const key of Object.keys(phones) as (keyof typeof phones)[]) {
    const phone = input[key]
    if (phone && (!/^\+?[\d ()-]+$/.test(phone) || !/^\d{7,15}$/.test(phone.replace(/\D/g, '')))) {
      errors[key] = `Check the ${phones[key]} number. Use 7 to 15 digits.`
    }
  }
  if (!input.consent) errors.consent = 'Confirm the privacy declaration before saving.'
  if (input.status !== 'Visitor' && !input.signature?.trim())
    errors.signature = 'Enter the name on the signed declaration.'
  if (
    (input.status !== 'Visitor' || input.signature || input.signedDate) &&
    (!input.signedDate || !validDate(input.signedDate))
  ) {
    errors.signedDate = 'Enter a valid declaration date on or before today.'
  }
  if (editing && !input.reason?.trim()) errors.reason = 'Describe the change for the audit history.'
  return errors
}

export function textLimit(key: keyof MemberInput) {
  if (key === 'email') return 254
  if (['phone', 'altPhone', 'whatsapp', 'emergencyPhone'].includes(key)) return 40
  if (['street', 'skills', 'reason', 'duplicateOverrideReason'].includes(key)) return 500
  return 120
}

// A one-letter change is a review hint only. Never merge or update a record on this basis.
export function similarName(first: string, second: string) {
  if (first === second || first.length < 7 || Math.abs(first.length - second.length) > 1) return false
  let i = 0
  while (first[i] === second[i] && i < first.length) i++
  if (first.length === second.length) return first.slice(i + 1) === second.slice(i + 1)
  if (first.length > second.length) return first.slice(i + 1) === second.slice(i)
  return first.slice(i) === second.slice(i + 1)
}
