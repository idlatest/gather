// A repeatable, isolated rehearsal. Never inherit the operator's deployment settings.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createApp } from '../server/app'
import { dayOffset, membershipId, today } from '../shared/analytics'
import type { Bootstrap, Member, Service } from '../shared/types'
import type { MessagePreview, MessageStatus } from '../shared/messages'
import { previewCSV, reconciliationCSV } from '../src/features/registration/csv'
import { readHistory } from '../src/features/history-import/csv'

const app = await createApp({ sqlitePath: ':memory:', env: { NODE_ENV: 'test', GATHER_MODE: 'demo' } })
async function session(username: string) {
  const login = await app.inject({
    method: 'POST',
    url: '/api/login',
    payload: { username, password: 'demo-church' },
  })
  assert.equal(login.statusCode, 200)
  const cookies = { church_session: login.cookies[0].value }
  return async (path: string, payload?: object, expected = 200) => {
    const response = await app.inject({
      url: '/api/' + path,
      method: payload ? 'POST' : 'GET',
      payload,
      cookies,
    })
    assert.equal(response.statusCode, expected, path + ' returned ' + response.statusCode)
    return response
  }
}
try {
  const admin = await session('admin')
  const desk = await session('attendance')
  const load = async () => (await admin('bootstrap')).json<Bootstrap>()
  const before = await load()
  const sheet =
    'legacyId,firstName,surname,registrationDate,consent,signature,signedDate,contactConsent,preferredChannel,email,dob,department\n' +
    'EX-103,Ada,Sample,2020-01-01,yes,Ada Sample,2020-01-01,yes,Email,ada@example.org,1990-12-20,Pilot'
  const [row] = previewCSV(sheet, before.members).rows
  assert.deepEqual(row.errors, [])
  const member = (await admin('members', row.data)).json<Member>()
  const mapping = reconciliationCSV([
    { ...row, selected: true, saved: true, memberId: membershipId(member) },
  ])
  const snapshot = await load()
  assert.equal(snapshot.members.length, before.members.length + 1)
  assert.ok(previewCSV(sheet, snapshot.members).rows[0].errors.length)
  const previous = snapshot.events.find((e) => e.date < today() && e.date >= member.registrationDate)!
  const [history] = readHistory(
    'legacyId,eventId,present,checkIn\nEX-103,' + previous.id + ',yes,09:15',
    mapping,
    snapshot,
  )
  assert.equal(history.item?.memberId, member.id)
  const batch = {
    workspaceId: snapshot.workspace!.workspaceId,
    userId: snapshot.user.id,
    items: [history.item],
  }
  const record = async (mode: string) =>
    (await admin('attendance/import', { ...batch, mode })).json().results[0].status
  assert.equal(await record('preview'), 'Ready')
  assert.equal(await record('commit'), 'Imported')
  assert.equal(await record('commit'), 'Existing')
  await desk('attendance/import', { ...batch, mode: 'commit' }, 403)
  console.log('PASS  Member import, legacy ID mapping, history review and duplicate prevention')
  const service = (
    await admin('events', { date: today(), time: '09:00', name: 'Pilot gathering', type: 'Special' })
  ).json<Service>()
  const token = (await admin('members/' + member.id + '/card')).json().token
  const checkin = {
    eventId: service.id,
    memberId: member.id,
    method: 'QR',
    station: 'Training desk',
    at: new Date().toISOString(),
    token,
  }
  const scan = async (station: string) =>
    (
      await desk('sync', { userId: 'attendance', records: [{ ...checkin, id: randomUUID(), station }] })
    ).json().results[0].status
  assert.equal(await scan('Desk A'), 'accepted')
  assert.equal(await scan('Desk B'), 'duplicate')
  assert.equal((await load()).attendance.filter((a) => a.memberId === member.id).length, 2)
  assert.ok((await admin('reports/intelligence')).json().forecast)
  console.log('PASS  Two stations, one check-in per service and leadership report access')
  const draft = {
    kind: 'Announcement',
    date: dayOffset(today(), 1),
    time: '10:00',
    department: 'Pilot',
    text: 'Fictional pilot reminder.',
  }
  await desk('messages', undefined, 403)
  await desk('messages/preview', draft, 403)
  const preview = (await admin('messages/preview', draft)).json<MessagePreview>()
  assert.equal(preview.live, false)
  assert.deepEqual(preview.recipients, [{ id: member.id, channel: 'Email' }])
  const approval = { draft, ticket: preview.ticket, confirmed: true, live: false }
  await admin('messages', { ...approval, live: true }, 403)
  await admin('messages', approval)
  await admin('messages', approval, 409)
  const status = (await admin('messages')).json<MessageStatus>()
  assert.equal(status.enabled, false)
  assert.equal(status.batches[0].counts.Waiting, 0)
  console.log('PASS  Role checks, consent preview and announcement rehearsal')
  console.log('Pilot complete using fictional data in memory. No external messages or live writes.')
} finally {
  await app.close()
}
