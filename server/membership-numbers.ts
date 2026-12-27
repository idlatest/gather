import { randomInt } from 'node:crypto'
import type { Query } from './database'
import type { Member } from '../shared/types'

// Keep the number legible when copied from paper. It is never a check-in credential.
const digits = '23456789'
const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
function characters(alphabet: string, count: number) {
  return Array.from({ length: count }, () => alphabet[randomInt(alphabet.length)]).join('')
}
function randomNumber() {
  return `COC-${characters(digits, 4)}-${characters(letters, 2)}`
}

// The profile is the single source of truth. Index the same expression on both
// engines and include retired profiles so their printed numbers cannot be reused.
function publicIdColumn(sql: Query) {
  return sql.dialect === 'postgres' ? "(data::json ->> 'publicId')" : "(data ->> 'publicId')"
}

// Called inside the same serialized write transaction as registration or migration.
export async function issueMembershipNumber(sql: Query, generate = randomNumber) {
  const check = `SELECT id FROM members WHERE ${publicIdColumn(sql)}=? OR id=? LIMIT 1`
  for (let attempt = 0; attempt < 16; attempt++) {
    const candidate = generate()
    if (!(await sql.all(check, [candidate, candidate])).length) return candidate
  }
  throw new Error('Unable to allocate a unique membership number.')
}

export async function membershipNumberSchema(sql: Query) {
  const column = publicIdColumn(sql)
  await sql.run(`CREATE UNIQUE INDEX IF NOT EXISTS member_public_id ON members (${column})`)
  // Keep the original key, card nonce, status, profile version and all references.
  const existing = await sql.all<{ id: string; data: string }>(
    `SELECT id,data FROM members WHERE ${column} IS NULL`,
  )
  for (const { id, data } of existing) {
    const member = JSON.parse(data) as Member
    member.publicId = await issueMembershipNumber(sql)
    await sql.run('UPDATE members SET data=? WHERE id=?', [JSON.stringify(member), id])
  }
}
