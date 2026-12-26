import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Audit, Member, User } from '../shared/types'
import {
  accountSchema,
  activeUsers,
  changePassword,
  createAccount,
  getAccount,
  importAccounts,
  listAccounts,
  renameChurch,
  setupChurch,
  updateAccount,
} from '../server/accounts'
import { openDatabase, type Query } from '../server/database'
import { passwordHash, verifyPassword } from '../server/identity'
import { insertMember, rows, schema } from '../server/store'

const owner = {
  id: 'Grace.A',
  name: 'Grace Adams',
  churchName: 'Sunrise Assembly',
  password: 'first example phrase',
}
const assistant = {
  id: 'Jamal',
  name: 'Jamal James',
  role: 'attendance',
  password: 'temporary passphrase',
}
const person: Member = {
  id: 'CH-000001',
  firstName: 'Amanda',
  surname: 'Sample',
  department: 'Music',
  fellowship: 'Women',
  status: 'Active Member',
  registrationDate: '2025-01-01',
  registrationType: 'Existing Member',
}

async function fixture(t: TestContext) {
  const db = await openDatabase(undefined, ':memory:')
  t.after(() => db.close())
  const write = <T>(action: (sql: Query) => Promise<T>) => db.transaction(action, true)
  await write(async (sql) => {
    await schema(sql)
    await accountSchema(sql)
    await accountSchema(sql)
  })
  return { write, read: db.transaction.bind(db), setup: () => write((sql) => setupChurch(sql, owner)) }
}

test('first owner is unique, setup is atomic, and only the system role manages the workspace', async (t) => {
  const { read, write, setup } = await fixture(t)
  await assert.rejects(write((sql) => setupChurch(sql, { ...owner, password: '            ' })))
  await assert.rejects(write((sql) => setupChurch(sql, { ...owner, id: '..' })))
  await assert.rejects(write((sql) => setupChurch(sql, { ...owner, role: 'admin' })))
  assert.deepEqual(await read(listAccounts), [])
  const attempts = await Promise.allSettled([setup(), setup()])
  assert.equal(attempts.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(attempts.filter((r) => r.status === 'rejected').length, 1)
  const [account] = await read(listAccounts)
  assert.deepEqual(account, {
    id: 'grace.a',
    name: owner.name,
    role: 'system',
    disabled: false,
    mustChangePassword: false,
  })
  const admin: User = { id: 'other', name: 'Church admin', role: 'admin' }
  await assert.rejects(
    write((sql) => renameChurch(sql, admin, { churchName: 'Changed' })),
    /system administrator/,
  )
  await assert.rejects(
    write((sql) => createAccount(sql, admin, assistant)),
    /system administrator/,
  )
  await assert.rejects(
    write((sql) => updateAccount(sql, admin, account.id, { disabled: true })),
    /system administrator/,
  )
  await write((sql) => renameChurch(sql, account, { churchName: ' Sunrise Parish ' }))
  const [name] = await read((sql) =>
    sql.all('SELECT value FROM settings WHERE key_name=?', ['churchName']),
  )
  assert.equal(name.value, 'Sunrise Parish')
  await assert.rejects(
    write((sql) => updateAccount(sql, account, owner.id, { disabled: true })),
    /own account/,
  )
  await assert.rejects(
    write((sql) => updateAccount(sql, account, owner.id, { role: 'admin' })),
    /own role/,
  )
  await assert.rejects(
    write((sql) => updateAccount(sql, account, owner.id, { password: assistant.password })),
    /Change password/,
  )
})

test('temporary credentials require rotation, never enter audit output and cannot silently revive old sessions', async (t) => {
  const { read, write, setup } = await fixture(t)
  const root = await setup()
  const account = await write((sql) => createAccount(sql, root, assistant))
  assert.equal(account.id, 'jamal')
  assert.equal(account.mustChangePassword, true)
  const current = async () => (await read((sql) => getAccount(sql, 'JAMAL')))!
  const before = await current()
  assert.notEqual(before.passwordHash, assistant.password)
  assert.equal(await verifyPassword(assistant.password, before.passwordHash), true)
  await assert.rejects(
    write((sql) => changePassword(sql, account, { currentPassword: 'wrong', password: owner.password })),
    /Incorrect current password/,
  )
  await assert.rejects(
    write((sql) =>
      changePassword(sql, account, {
        currentPassword: assistant.password,
        password: assistant.password,
      }),
    ),
    /different password/,
  )
  assert.equal((await current()).revision, before.revision)
  const nextPassword = 'second user example passphrase'
  const changed = await write((sql) =>
    changePassword(sql, account, { currentPassword: assistant.password, password: nextPassword }),
  )
  assert.equal(changed.mustChangePassword, false)
  const after = await current()
  assert.notEqual(after.revision, before.revision)
  assert.equal(await verifyPassword(assistant.password, after.passwordHash), false)
  assert.equal(await verifyPassword(nextPassword, after.passwordHash), true)
  const reset = 'unique reset passphrase'
  await write((sql) => updateAccount(sql, root, account.id, { password: reset }))
  const replacement = await current()
  assert.equal(replacement.account.mustChangePassword, true)
  assert.notEqual(replacement.revision, after.revision)
  assert.equal(await verifyPassword(reset, replacement.passwordHash), true)
  const entries = await read((sql) => rows<Audit>(sql, 'SELECT data FROM audit'))
  assert(entries.some((e) => e.action === 'Password changed'))
  assert(entries.some((e) => e.detail.includes('password reset')))
  const exposed = JSON.stringify([
    account,
    changed,
    await read(listAccounts),
    [...(await read(activeUsers)).values()],
    entries,
  ])
  for (const secret of [
    assistant.password,
    owner.password,
    nextPassword,
    reset,
    before.passwordHash,
    after.passwordHash,
    replacement.passwordHash,
    replacement.revision,
  ])
    assert(!exposed.includes(secret))
})

test('disable, re-enable and role changes invalidate prior sessions and clear obsolete scopes', async (t) => {
  const { read, write, setup } = await fixture(t)
  const root = await setup()
  await write((sql) => insertMember(sql, 'test', person))
  const account = await write((sql) =>
    createAccount(sql, root, { ...assistant, role: 'leader', unit: person.fellowship }),
  )
  const snapshots = async () => (await read((sql) => getAccount(sql, account.id)))!
  const start = await snapshots()
  const patch = (body: unknown) => write((sql) => updateAccount(sql, root, account.id, body))
  await assert.rejects(patch({ unit: 'women' }), /existing department/)
  await assert.rejects(patch({ role: 'pastor', memberId: person.id }), /only for member accounts/)
  await assert.rejects(patch({ id: 'override' }))
  await assert.rejects(patch({ role: 'member' }), /Link a member/)
  const disabled = await patch({ disabled: true })
  assert.equal(disabled.disabled, true)
  assert(!(await read(activeUsers)).has(account.id))
  const removal = await snapshots()
  assert.notEqual(removal.revision, start.revision)
  await patch({ disabled: false })
  const enabled = await snapshots()
  assert.notEqual(enabled.revision, start.revision)
  assert.notEqual(enabled.revision, removal.revision)
  await patch({ role: 'care' })
  const care = await snapshots()
  assert.notEqual(care.revision, enabled.revision)
  assert.deepEqual((await read(activeUsers)).get(account.id), {
    id: account.id,
    name: account.name,
    role: 'care',
  })
})

test('member accounts cannot cross profiles, use a retired or transferred link, or share an enabled link', async (t) => {
  const { read, write, setup } = await fixture(t)
  const root = await setup()
  await write((sql) => insertMember(sql, 'test', person))
  const member = { ...assistant, role: 'member', memberId: person.id }
  const account = await write((sql) => createAccount(sql, root, member))
  const patch = (body: unknown) => write((sql) => updateAccount(sql, root, account.id, body))
  const current = async () => (await read((sql) => getAccount(sql, account.id)))!
  await assert.rejects(
    write((sql) => createAccount(sql, root, { ...member, id: 'other' })),
    /already has/,
  )
  await assert.rejects(patch({ memberId: 'CH-999999' }), /not found/)
  for (const status of ['Transferred', 'Visitor']) {
    await write((sql) =>
      sql.run('UPDATE members SET data=? WHERE id=?', [
        JSON.stringify({ ...person, status }),
        person.id,
      ]),
    )
    assert.equal((await current()).account.disabled, true)
    await patch({ disabled: true })
    await assert.rejects(patch({ disabled: false }), /current member profile/)
    await write((sql) =>
      sql.run('UPDATE members SET data=? WHERE id=?', [JSON.stringify(person), person.id]),
    )
    assert.equal((await current()).account.disabled, true)
    await patch({ disabled: false })
  }
  await patch({ disabled: true })
  await write((sql) => sql.run('UPDATE members SET retired=1 WHERE id=?', [person.id]))
  await assert.rejects(patch({ disabled: false }), /not found/)
  assert.equal((await current()).account.disabled, true)
})

test('one-time credential import preserves legacy links and rolls back partial or unsafe imports', async (t) => {
  const { read, write } = await fixture(t)
  const hash = await passwordHash(owner.password)
  const old: User & { passwordHash: string } = {
    id: 'Old.System',
    name: 'Owner',
    role: 'system',
    passwordHash: hash,
  }
  const care: User & { passwordHash: string } = {
    ...old,
    id: 'Officer.A',
    name: 'Officer',
    role: 'care',
  }
  const migrate = (users: (typeof old)[]) =>
    write((sql) => importAccounts(sql, users, 'Imported church'))
  await assert.rejects(migrate([care]), /system administrator/)
  await assert.rejects(migrate([old, { ...old, id: old.id.toLowerCase() }]), /already in use/)
  assert.equal((await read(listAccounts)).length, 0)
  await migrate([old, care])
  assert.equal((await read((sql) => getAccount(sql, 'officer.a')))?.passwordHash, hash)
  assert((await read(activeUsers)).has(care.id))
  await assert.rejects(migrate([old]), /already been set up/)
})
