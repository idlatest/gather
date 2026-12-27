import assert from 'node:assert/strict'
import { test } from 'node:test'
import { configuration } from '../server/config'
import { openDatabase } from '../server/database'
import { digest, qrToken, randomKey } from '../server/identity'
import { card, saveMember } from '../server/members'
import { issueMembershipNumber } from '../server/membership-numbers'
import { migrate, schemaSteps } from '../server/migrations'
import { lookupMember, rows, saveAttendance } from '../server/store'
import { memberMatches, membershipId } from '../shared/analytics'
import type { CheckIn, Member, MemberInput, User } from '../shared/types'

const owner: User = { id: 'admin', name: 'Owner', role: 'system' }
const input: MemberInput = {
  firstName: 'Ada',
  surname: 'Sample',
  status: 'Active Member',
  registrationType: 'Existing Member',
  registrationDate: '2024-01-01',
  consent: true,
  signature: 'Ada Sample',
  signedDate: '2024-01-01',
}
const pattern = /^COC-[2-9]{4}-[A-HJ-NP-Z]{2}$/

test('upgrading a register preserves the member, old QR card, attendance and profile version', async (t) => {
  const db = await openDatabase(undefined, ':memory:')
  t.after(() => db.close())
  const config = configuration({ GATHER_MODE: 'local' }, ':memory:')
  await db.transaction(async (sql) => {
    await sql.run(
      'CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)',
    )
    for (const [index, step] of schemaSteps.slice(0, 10).entries()) {
      await step(sql)
      await sql.run('INSERT INTO schema_migrations VALUES(?,?)', [index + 1, 'old'])
    }
    await sql.run("INSERT INTO settings (key_name,value) VALUES ('churchName','Test')")
    const nonce = randomKey()
    const token = qrToken(config.secret, nonce)
    const id = 'CH-000001'
    const old = { ...input, id, qrHash: digest(token), profileVersion: 3 }
    assert.equal(membershipId(old), id)
    await sql.run('INSERT INTO members(id,nonce,data) VALUES(?,?,?)', [id, nonce, JSON.stringify(old)])
    const record: CheckIn = {
      id: 'visit',
      eventId: 'service',
      memberId: id,
      method: 'QR',
      station: 'Desk',
      at: '2024-01-07T08:30:00Z',
    }
    await sql.run("INSERT INTO events VALUES('service','{}')")
    await saveAttendance(sql, record)

    await migrate(sql, config, {})
    const { profile } = await lookupMember(sql, id)
    const number = membershipId(profile)
    assert.match(number, pattern)
    assert.deepEqual(profile, { ...old, publicId: number })
    for (const search of [id, number, number.toLowerCase().replaceAll('-', ''), number.slice(4)]) {
      assert.ok(memberMatches(profile, search))
    }
    await migrate(sql, config, {})
    assert.deepEqual(await lookupMember(sql, id), { profile, nonce })
    assert.equal((await card(sql, owner, config.secret, id, false)).token, token)
    assert.deepEqual(await rows<CheckIn>(sql, 'SELECT data FROM attendance'), [record])
    const edit = { ...input, firstName: 'Adanna', profileVersion: 3, reason: 'Spelling' }
    await assert.rejects(
      saveMember(sql, owner, config.secret, { ...edit, publicId: 'COC-4827-KM' }, id),
      { name: 'ZodError' },
    )
    assert.equal((await saveMember(sql, owner, config.secret, edit, id)).publicId, number)
  }, true)
})

test('membership numbers retry collisions and stay reserved after a profile is retired', async (t) => {
  const db = await openDatabase(undefined, ':memory:')
  t.after(() => db.close())
  const config = configuration({ GATHER_MODE: 'local', SETUP_CODE: randomKey() }, ':memory:')
  await db.transaction(async (sql) => {
    await migrate(sql, config, {})
    const a = await saveMember(sql, owner, config.secret, input)
    const b = await saveMember(sql, owner, config.secret, {
      ...input,
      firstName: 'Peter',
      surname: 'Brown',
    })
    assert.match(a.publicId!, pattern)
    assert.match(b.publicId!, pattern)
    assert.notEqual(a.publicId, b.publicId)
    await sql.run('UPDATE members SET retired=1 WHERE id=?', [b.id])
    const unused = ['COC-4827-KM', 'COC-8372-QS', 'COC-3297-TA'].find(
      (n) => n !== a.publicId && n !== b.publicId,
    )!
    const candidates = [a.publicId!, b.publicId!, unused]
    assert.equal(await issueMembershipNumber(sql, () => candidates.shift()!), unused)
    await assert.rejects(
      issueMembershipNumber(sql, () => a.publicId!),
      /unique membership number/,
    )
    await assert.rejects(
      sql.run('UPDATE members SET data=? WHERE id=?', [
        JSON.stringify({ ...a, publicId: b.publicId } satisfies Member),
        a.id,
      ]),
      /UNIQUE/,
    )
  }, true)
})
