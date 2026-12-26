import type { Member } from './types'

type Identity = Pick<Member, 'firstName' | 'surname' | 'phone' | 'email'>

export function normalizeName(part: string) {
  return part
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]/gu, '')
}

export function memberNameKey(member: Identity) {
  return [member.firstName, member.surname].map(normalizeName).sort().join(' ')
}

export function normalizePhone(phone: string) {
  const digits = phone.replace(/\D/g, '')
  return digits.replace(/^(?:00)?234(?=\d{10}$)/, '0')
}

export function duplicateReason(input: Identity, existing: Identity, previous?: Identity) {
  // Re-check only changed identity fields so an approved shared number doesn't
  // prevent unrelated changes to an existing profile.
  const email = input.email?.trim().toLowerCase()
  if (
    email &&
    email !== previous?.email?.trim().toLowerCase() &&
    email === existing.email?.trim().toLowerCase()
  )
    return 'email'
  const phone = normalizePhone(input.phone ?? '')
  if (
    phone &&
    phone !== normalizePhone(previous?.phone ?? '') &&
    phone === normalizePhone(existing.phone ?? '')
  )
    return 'phone'
  if (input.firstName && input.surname) {
    const name = memberNameKey(input)
    if ((!previous || name !== memberNameKey(previous)) && name === memberNameKey(existing))
      return 'name'
  }
  return undefined
}
