import type { Member } from './types'

type Identity = Pick<Member, 'firstName' | 'surname' | 'middleName' | 'dob' | 'phone' | 'email'>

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

// Allow one insertion, deletion or substitution in the combined name.
export function similarName(first: string, second: string) {
  if (
    first === second ||
    Math.max(first.length, second.length) < 7 ||
    Math.abs(first.length - second.length) > 1
  )
    return false
  let i = 0
  while (first[i] === second[i] && i < first.length) i++
  if (first.length === second.length) return first.slice(i + 1) === second.slice(i + 1)
  if (first.length > second.length) return first.slice(i + 1) === second.slice(i)
  return first.slice(i) === second.slice(i + 1)
}

function keys(person: Identity) {
  return {
    name: person.firstName && person.surname ? memberNameKey(person) : '',
    middle: normalizeName(person.middleName ?? ''),
    dob: person.dob || '',
    phone: normalizePhone(person.phone ?? ''),
    email: person.email?.trim().toLowerCase() ?? '',
  }
}

type Keys = ReturnType<typeof keys>
const priority = { 'Very high': 4, High: 3, Medium: 2, Low: 1 }
const actions = { 'Very high': 'block', High: 'review', Medium: 'review', Low: 'notice' } as const
type Match = {
  confidence: keyof typeof priority
  reason: 'email' | 'name' | 'phone' | 'similar name'
  detail: string
}
type Hit<T> = Match & { person: T; action: (typeof actions)[Match['confidence']] }

function strongestFirst(a: Match, b: Match) {
  return (
    priority[b.confidence] - priority[a.confidence] ||
    Number(b.reason === 'email') - Number(a.reason === 'email')
  )
}

function assess(input: Keys, existing: Keys, previous?: Keys): Match | undefined {
  // An exception for a shared phone or name should survive unrelated profile edits.
  if (input.email && input.email !== previous?.email && input.email === existing.email)
    return { confidence: 'Very high', reason: 'email', detail: 'Same email address' }

  const phone = !!input.phone && input.phone === existing.phone
  const name = !!input.name && input.name === existing.name
  const similar = !name && !!existing.name && similarName(input.name, existing.name)
  const nameChanged =
    !previous ||
    input.name !== previous.name ||
    input.middle !== previous.middle ||
    input.dob !== previous.dob
  if (!(phone && input.phone !== previous?.phone) && !((name || similar) && nameChanged)) return

  // Missing optional details provide no evidence for or against a match.
  const dob = !!input.dob && input.dob === existing.dob
  const middle = !!input.middle && input.middle === existing.middle
  if (name && middle && dob && phone)
    return {
      confidence: 'Very high',
      reason: 'name',
      detail: 'All three names, date of birth and primary phone match',
    }
  if ((name || similar) && (dob || phone)) {
    const names = similar ? 'Similar name' : middle ? 'All three names' : 'First name and surname'
    const evidence = [dob && 'date of birth', phone && 'primary phone'].filter(Boolean).join(' and ')
    return {
      confidence: 'High',
      reason: name ? 'name' : 'similar name',
      detail: names + ' with matching ' + evidence,
    }
  }
  if (phone) return { confidence: 'Medium', reason: 'phone', detail: 'Same primary phone' }
  if (name) {
    if (input.middle && existing.middle && !middle && input.dob && existing.dob && !dob)
      return {
        confidence: 'Low',
        reason: 'name',
        detail: 'Same first name and surname. Middle names and dates of birth differ.',
      }
    return {
      confidence: 'Medium',
      reason: 'name',
      detail: middle ? 'All three names match' : 'Same first name and surname',
    }
  }
  return { confidence: 'Low', reason: 'similar name', detail: 'Similar name. Check spelling.' }
}

export function duplicateReason(input: Identity, existing: Identity, previous?: Identity) {
  return assess(keys(input), keys(existing), previous && keys(previous))?.reason
}

// Normalize the directory once per form or CSV batch. Keep all matches so a
// shared name cannot hide a stronger match with a different member.
export function duplicateDirectory<T>() {
  const candidates: { identity: Keys; person: T }[] = []
  return {
    add(member: Identity, person: T) {
      candidates.push({ identity: keys(member), person })
    },
    check(input: Identity, previous?: Identity) {
      const identity = keys(input)
      const before = previous && keys(previous)
      const hits: Hit<T>[] = []
      for (const candidate of candidates) {
        const match = assess(identity, candidate.identity, before)
        if (match) hits.push({ ...match, action: actions[match.confidence], person: candidate.person })
      }
      return hits.sort(strongestFirst)
    },
  }
}

// A spelling difference can only reach review level with a shared DOB or phone.
// Compare each pair once, even when several fields bring it into the same pool.
export function directoryMatches(members: Member[]) {
  type Entry = { person: Member; identity: Keys }
  const index = new Map<string, Entry[]>()
  const best = new Map<string, Hit<Member>>()
  function remember(id: string, person: Member, match: Match) {
    const previous = best.get(id)
    if (!previous || strongestFirst(match, previous) < 0)
      best.set(id, { ...match, person, action: actions[match.confidence] })
  }
  for (const person of members) {
    const identity = keys(person)
    const entry = { person, identity }
    const candidates = new Set<Entry>()
    for (const field of ['name', 'phone', 'email', 'dob'] as const) {
      if (!identity[field]) continue
      const key = field + ':' + identity[field]
      const group = index.get(key)
      if (group) {
        for (const other of group) candidates.add(other)
        group.push(entry)
      } else index.set(key, [entry])
    }
    for (const other of candidates) {
      if (other.person.id === person.id) continue
      const match = assess(identity, other.identity)
      if (!match || match.confidence === 'Low') continue
      remember(person.id, other.person, match)
      remember(other.person.id, person, match)
    }
  }
  return best
}
