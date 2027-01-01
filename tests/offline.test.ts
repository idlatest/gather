import 'fake-indexeddb/auto'
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { openDB } from 'idb'
import type { Bootstrap, CheckIn } from '../shared/types'
import {
  clearStation,
  pendingCheckIns,
  recordCheckIn,
  restoreStation,
  saveStation,
  syncStation,
} from '../src/lib/offline'

const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Lagos' }).format()
const token = 'opaque-card-for-ada'
const member = { memberId: 'CH-000001' }
function sample(id: string): Bootstrap {
  return {
    user: { id, role: 'admin', name: 'Operator' },
    expiresAt: Date.now() + 3600000,
    demo: false,
    members: [
      {
        id: member.memberId,
        firstName: 'Ada',
        surname: 'Test',
        status: 'Active Member',
        registrationDate: today(),
        registrationType: 'Existing Member',
        phone: '555-1234',
        dob: '1980-12-10',
        emergencyName: 'Restricted',
        qrHash: createHash('sha256').update(token).digest('hex'),
      },
    ],
    events: [
      { id: 'A', type: 'Sunday', date: today(), time: '08:00', name: 'Early worship' },
      { id: 'B', type: 'Sunday', date: today(), time: '10:00', name: 'Late worship' },
      { id: 'C', type: 'Sunday', date: '2000-01-02', time: '10:00', name: 'Old service' },
    ],
    attendance: [],
    officers: [],
    tasks: [],
    audit: [{ by: 'Admin', at: new Date().toISOString(), action: 'profile', detail: 'Sensitive' }],
  }
}

test('station stores only the check-in roster, with encrypted QR proofs and a nonextractable key', async () => {
  const data = sample('redaction')
  data.members[0].publicId = 'COC-4827-KM'
  data.members[0].registrationType = 'Distant Member'
  data.members[0].stateOfOrigin = 'Ogun'
  data.members[0].lga = 'Abeokuta South'
  data.contactEligibility = { [member.memberId]: true }
  data.tasks.push({
    id: 'care-case',
    memberId: member.memberId,
    officer: 'care',
    status: 'In progress',
    due: today(),
    reason: 'Private reason',
    escalation: { at: new Date().toISOString(), cause: 'Requested' },
    history: [{ by: 'Care officer', at: new Date().toISOString(), outcome: 'Private outcome' }],
  })
  await saveStation(data)
  const local = await restoreStation()
  assert.equal(local?.user.role, 'attendance')
  assert.equal(local?.members[0]?.firstName, 'Ada')
  assert.equal(local?.members[0]?.publicId, 'COC-4827-KM')
  assert.equal(local?.members[0]?.registrationType, 'Distant Member')
  assert.ok(!local?.members[0]?.stateOfOrigin && !local?.members[0]?.lga)
  assert.ok(!local?.members[0]?.phone && !local?.members[0]?.dob && !local?.members[0]?.emergencyName)
  assert.deepEqual(local?.audit, [])
  assert.deepEqual(local?.tasks, [])
  assert.equal(local?.contactEligibility, undefined)
  assert.doesNotMatch(JSON.stringify(local), /Private|care-case/)
  const scan = await recordCheckIn('redaction', 'A', { token })
  assert.equal(scan.memberId, member.memberId)
  assert.equal(scan.method, 'QR')
  assert.ok(!('token' in scan))
  assert.deepEqual(await pendingCheckIns('redaction'), [scan])
  const db = await openDB('church-checkin')
  const entry = (await db.getAllFromIndex('queue', 'owner', 'redaction'))[0]
  assert.equal((await db.get('keys', 'device')).extractable, false)
  assert.ok(entry.ciphertext instanceof ArrayBuffer)
  assert.ok(!JSON.stringify(entry).includes(member.memberId))
  assert.ok(!JSON.stringify(entry).includes(token))
  db.close()
})

test('a closed register blocks fresh scans offline but preserves earlier queued scans for review', async () => {
  const data = sample('closed')
  await saveStation(data)
  const pending = await recordCheckIn('closed', 'A', member)
  data.events[0].register = {
    status: 'closed',
    version: 2,
    counts: { physical: 12, anonymous: 3, unregisteredVisitors: 2 },
  }
  await saveStation(data)
  assert.deepEqual((await restoreStation())!.events[0].register, { status: 'closed' })
  await assert.rejects(recordCheckIn('closed', 'A', { token }), /Register closed/)
  assert.deepEqual(await pendingCheckIns('closed'), [pending])
  assert.equal((await recordCheckIn('closed', 'B', member)).eventId, 'B')
})

test('concurrent scans and manual check-ins share one slot per person per service', async () => {
  const id = 'race'
  await saveStation(sample(id))
  const attempts = await Promise.allSettled([
    recordCheckIn(id, 'A', { token }),
    recordCheckIn(id, 'A', member),
    recordCheckIn(id, 'A', member),
  ])
  assert.equal(attempts.filter((attempt) => attempt.status === 'fulfilled').length, 1)
  for (const attempt of attempts) {
    if (attempt.status === 'rejected') assert.match(attempt.reason.message, /Already checked in/)
  }
  assert.equal((await recordCheckIn(id, 'B', member)).method, 'Manual')
  assert.equal((await pendingCheckIns(id)).length, 2)
  await assert.rejects(recordCheckIn(id, 'C', member), /today/)
  await assert.rejects(recordCheckIn(id, 'missing', member), /available service/)
  await assert.rejects(recordCheckIn(id, 'B', { token: 'wrong' }), /eligible member/)
  await assert.rejects(recordCheckIn(id, 'B', { token: '' }), /eligible member/)
})

test('logout, operator changes and expiry deny offline access without losing pending records', async (t) => {
  const id = 'returning'
  const data = sample(id)
  await saveStation(data)
  const scan = await recordCheckIn(id, 'A', member)
  await clearStation()
  assert.equal(await restoreStation(), null)
  assert.deepEqual(await pendingCheckIns(id), [])
  await saveStation(sample('another-user'))
  assert.deepEqual(await pendingCheckIns(id), [])
  assert.deepEqual(await pendingCheckIns('another-user'), [])
  await assert.rejects(recordCheckIn(id, 'B', member), /Sign in/)
  await saveStation({ ...data, user: { ...data.user, role: 'member' } })
  assert.equal(await restoreStation(), null)
  await saveStation(data)
  t.mock.method(Date, 'now', () => data.expiresAt)
  assert.equal(await restoreStation(), null)
  await assert.rejects(recordCheckIn(id, 'B', member), /Sign in/)
  t.mock.restoreAll()
  await saveStation(data)
  assert.deepEqual(await pendingCheckIns(id), [scan])
})

test('network, authentication and malformed-response failures retain the same operation for replay', async (t) => {
  const id = 'retry'
  await saveStation(sample(id))
  const scan = await recordCheckIn(id, 'A', { token })
  const calls: CheckIn[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(url, '/api/sync')
    const { userId, records } = JSON.parse(options.body as string)
    assert.equal(userId, id)
    calls.push(records[0])
    if (calls.length === 1) throw new TypeError('offline')
    if (calls.length === 2) return Response.json({ error: 'Sign in' }, { status: 401 })
    if (calls.length === 3) return Response.json({ results: [] })
    return Response.json({ results: [{ id: scan.id, status: 'accepted', record: scan }] })
  })
  await assert.rejects(syncStation(id), /offline/)
  await assert.rejects(syncStation(id), { status: 401 })
  await assert.rejects(syncStation(id), /Incomplete/)
  assert.deepEqual(await pendingCheckIns(id), [scan])
  const [result] = await Promise.all([syncStation(id), syncStation(id)])
  assert.equal(result[0]?.status, 'accepted')
  assert.equal(calls.length, 4)
  assert.ok(calls.every((record) => record.id === scan.id && record.token === token))
  assert.deepEqual(await pendingCheckIns(id), [])
  assert.deepEqual((await restoreStation())?.attendance, [scan])
  await assert.rejects(recordCheckIn(id, 'A', member), /Already checked in/)
})

test('server duplicates resolve to the canonical check-in and revoked QR scans remain correctable', async (t) => {
  const id = 'reconcile'
  await saveStation(sample(id))
  const manual = await recordCheckIn(id, 'A', member)
  const revoked = await recordCheckIn(id, 'B', { token })
  const original = { ...manual, id: 'original', station: 'Other station' }
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      results: [
        { id: revoked.id, status: 'rejected', reason: 'Card revoked' },
        { id: manual.id, status: 'duplicate', record: original },
      ],
    }),
  )
  const report = await syncStation(id)
  assert.equal(report[0]?.reason, 'Card revoked')
  assert.equal(report[0]?.record?.eventId, 'B')
  assert.equal(report[0]?.record?.token, undefined)
  assert.deepEqual(await pendingCheckIns(id), [])
  assert.deepEqual((await restoreStation())?.attendance, [original])
  await assert.rejects(recordCheckIn(id, 'A', member), /Already checked in/)
  assert.equal((await recordCheckIn(id, 'B', member)).method, 'Manual')
})

test('logout wins over a simultaneous stale roster save', async () => {
  await saveStation(sample('before-logout'))
  await Promise.all([saveStation(sample('before-logout')), clearStation()])
  assert.equal(await restoreStation(), null)
})

test('an interrupted multi-batch upload keeps only the unfinished batch', async (t) => {
  const id = 'batches'
  const roster = sample(id)
  roster.members = Array.from({ length: 51 }, (_, i) => ({
    ...roster.members[0]!,
    id: 'MEM-' + i,
    qrHash: undefined,
  }))
  await saveStation(roster)
  for (const person of roster.members) await recordCheckIn(id, 'A', { memberId: person.id })
  const sizes: number[] = []
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    const { records }: { records: CheckIn[] } = JSON.parse(options.body as string)
    sizes.push(records.length)
    if (sizes.length === 2) throw new Error('Gateway offline')
    return Response.json({
      results: records.map((record) => ({ id: record.id, status: 'accepted', record })),
    })
  })
  await assert.rejects(syncStation(id), /Gateway offline/)
  assert.equal((await pendingCheckIns(id)).length, 1)
  assert.equal((await restoreStation())?.attendance.length, 50)
  await syncStation(id)
  assert.deepEqual(sizes, [50, 1, 1])
  assert.equal((await pendingCheckIns(id)).length, 0)
  assert.equal((await restoreStation())?.attendance.length, 51)
})

test('offline reload follows a concurrent roster refresh but never switches operators', async (t) => {
  const data = sample('desk-refresh')
  const desk = { id: crypto.randomUUID(), name: 'Hall', paused: false, version: 1 }
  await saveStation({ ...data, desk })
  const decrypt = crypto.subtle.decrypt.bind(crypto.subtle)
  let next: Bootstrap | undefined
  t.mock.method(crypto.subtle, 'decrypt', async (...args: Parameters<typeof decrypt>) => {
    if (next) {
      const replacement = next
      next = undefined
      await saveStation(replacement)
    }
    return decrypt(...args)
  })
  const paused = { ...desk, paused: true, version: 2 }
  next = { ...data, desk: paused }
  assert.deepEqual((await restoreStation())?.desk, paused)
  await assert.rejects(recordCheckIn(data.user.id, 'A', member), /Station paused/)
  next = sample('another-operator')
  assert.equal(await restoreStation(), null)
})
