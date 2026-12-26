import { randomUUID } from 'node:crypto'
import { crc32, deflateSync } from 'node:zlib'
import { z } from 'zod'
import type { Branding, Member, User } from '../shared/types'
import type { Query } from './database'
import { audit, ensure, isAdmin, lookupMember } from './store'

export async function mediaSchema(sql: Query) {
  await sql.run(`CREATE TABLE IF NOT EXISTS member_photos (
    member_id TEXT PRIMARY KEY REFERENCES members(id),
    revision TEXT NOT NULL,
    image TEXT NOT NULL
  )`)
}

// The browser sends only a fixed-size raster. Never store filenames, uploaded file
// contents, EXIF metadata, or arbitrary data URLs supplied by a caller.
const edge = 192
const stride = edge * 4
const pixels = z
  .string()
  .length((edge * stride * 4) / 3)
  .regex(/^[a-zA-Z0-9+/]+$/)
const photoInput = z.object({ revision: z.uuid().nullable(), pixels: pixels.nullable() }).strict()
const brandingInput = photoInput.extend({
  pixels: pixels.nullable().optional(),
  accent: z.string().regex(/^#[0-9a-f]{6}$/i),
  cardPhoto: z.boolean(),
  cardNote: z.string().trim().max(84),
})

function chunk(type: string, bytes: Buffer) {
  const packet = Buffer.alloc(12 + bytes.length)
  packet.writeUInt32BE(bytes.length)
  packet.write(type, 4, 'ascii')
  bytes.copy(packet, 8)
  packet.writeUInt32BE(crc32(packet.subarray(4, -4)), packet.length - 4)
  return packet
}

function png(encoded: string) {
  const rgba = Buffer.from(encoded, 'base64')
  ensure(rgba.length === edge * stride, 'Invalid image size')
  const header = Buffer.alloc(13)
  header.writeUInt32BE(edge)
  header.writeUInt32BE(edge, 4)
  header[8] = 8
  header[9] = 6 // eight bits per channel, RGBA
  const scanlines = Buffer.alloc(edge * (stride + 1))
  for (let row = 0; row < edge; row++) {
    // Each row begins with the zero filter byte.
    rgba.copy(scanlines, row * (stride + 1) + 1, row * stride, (row + 1) * stride)
  }
  const png = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(scanlines)),
    chunk('IEND', Buffer.alloc(0)),
  ])
  return 'data:image/png;base64,' + png.toString('base64')
}

async function churchBranding(sql: Query): Promise<Branding | undefined> {
  const [row] = await sql.all<{ value: string }>("SELECT value FROM settings WHERE key_name='branding'")
  return row && JSON.parse(row.value)
}

export async function mediaSnapshot(sql: Query, user: User, members: Member[]) {
  const branding = await churchBranding(sql)
  const manager = isAdmin(user)
  if (!manager && user.role !== 'member') return { branding }
  const result = await sql.all<{ member_id: string; revision: string }>(
    'SELECT member_id,revision FROM member_photos' + (manager ? '' : ' WHERE member_id=?'),
    manager ? [] : [user.memberId ?? ''],
  )
  const visible = new Set(members.map((member) => member.id))
  const photoVersions = Object.fromEntries(
    result.filter((row) => visible.has(row.member_id)).map((row) => [row.member_id, row.revision]),
  )
  return { branding, photoVersions }
}

async function authorize(sql: Query, user: User, memberId: string) {
  ensure(isAdmin(user) || (user.role === 'member' && user.memberId === memberId), 'Not authorized', 403)
  await lookupMember(sql, memberId)
}

export async function readPhoto(sql: Query, user: User, memberId: string) {
  await authorize(sql, user, memberId)
  const [row] = await sql.all<{ revision: string; image: string }>(
    'SELECT revision,image FROM member_photos WHERE member_id=?',
    [memberId],
  )
  ensure(row, 'No photo for this profile', 404)
  return row
}

export async function updatePhoto(sql: Query, user: User, memberId: string, body: unknown) {
  await authorize(sql, user, memberId)
  const input = photoInput.parse(body)
  const [row] = await sql.all<{ revision: string }>(
    'SELECT revision FROM member_photos WHERE member_id=?',
    [memberId],
  )
  ensure(
    (row?.revision ?? null) === input.revision,
    'Photo changed. Reopen this profile and try again.',
    409,
  )
  if (input.pixels === null) {
    ensure(row, 'No photo for this profile', 404)
    await sql.run('DELETE FROM member_photos WHERE member_id=?', [memberId])
    await audit(sql, user, 'Profile photo removed', memberId)
    return { revision: null }
  }
  const revision = randomUUID()
  await sql.run(
    `INSERT INTO member_photos(member_id,revision,image) VALUES (?,?,?)
     ON CONFLICT(member_id) DO UPDATE SET revision=excluded.revision,image=excluded.image`,
    [memberId, revision, png(input.pixels)],
  )
  await audit(sql, user, row ? 'Profile photo replaced' : 'Profile photo added', memberId)
  return { revision }
}

export async function updateBranding(sql: Query, user: User, body: unknown) {
  ensure(user.role === 'system', 'Not authorized', 403)
  const input = brandingInput.parse(body)
  const previous = await churchBranding(sql)
  ensure(
    (previous?.revision ?? null) === input.revision,
    'Church branding changed. Reload to review it.',
    409,
  )
  const logo = input.pixels === undefined ? previous?.logo : input.pixels ? png(input.pixels) : undefined
  const revision = randomUUID()
  const settings: Branding = {
    revision,
    accent: input.accent,
    cardNote: input.cardNote,
    cardPhoto: input.cardPhoto,
    logo,
  }
  await sql.run(
    `INSERT INTO settings(key_name,value) VALUES ('branding',?)
     ON CONFLICT(key_name) DO UPDATE SET value=excluded.value`,
    [JSON.stringify(settings)],
  )
  await audit(
    sql,
    user,
    'Church branding updated',
    [
      input.pixels === undefined ? '' : input.pixels ? 'Logo uploaded' : 'Logo removed',
      input.accent !== previous?.accent ? 'Accent changed' : '',
      input.cardNote !== previous?.cardNote ? 'Card message changed' : '',
      input.cardPhoto !== previous?.cardPhoto
        ? input.cardPhoto
          ? 'Card photos on'
          : 'Card photos off'
        : '',
    ]
      .filter(Boolean)
      .join(' · ') || 'Settings saved',
  )
  return { revision }
}
