import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import type { Bootstrap, Member } from '../shared/types'
import type { ContextValue } from '../src/components/common'
import type { Station } from '../src/lib/use-station'
import { summarize } from '../shared/analytics'

const person: Member = {
  id: 'CH-000001',
  publicId: 'COC-2345-AB',
  firstName: 'Ada',
  middleName: 'Ruth',
  surname: 'Example',
  registrationType: 'Existing Member',
  registrationDate: '2023-01-01',
  status: 'Active Member',
  state: 'Lagos',
  city: 'Ikeja',
  phone: '08000000001',
  gender: 'Female',
  dob: '1997-12-30',
  committee: 'Hospitality',
  additionalCommittees: ['Music'],
  profileVersion: 1,
}
function directoryData(): Bootstrap {
  return {
    user: { id: 'staff', name: 'Staff', role: 'admin' },
    workspace: { mode: 'local', workspaceId: 'church', churchName: 'Church', configured: true },
    demo: false,
    expiresAt: Date.now() + 360000,
    tasks: [],
    officers: [],
    audit: [],
    members: [
      person,
      {
        ...person,
        id: 'CH-000002',
        publicId: 'COC-3333-BC',
        firstName: 'Ben',
        middleName: undefined,
        phone: undefined,
        gender: 'Male',
        state: 'Ogun',
        city: 'Ota',
        additionalCommittees: undefined,
      },
      {
        ...person,
        id: 'CH-000003',
        publicId: 'COC-4444-CD',
        firstName: 'Joy',
        middleName: undefined,
        status: 'Visitor',
        registrationType: 'First-Time Visitor',
      },
    ],
    photoVersions: { [person.id]: 'photo' },
    units: [{ id: 'choir', kind: 'committee', name: 'Choir', version: 2 }],
    events: [
      { id: 'e1', name: 'First service', date: '2026-12-01', time: '09:00', type: 'Sunday' },
      { id: 'e2', name: 'Second service', date: '2026-12-01', time: '11:00', type: 'Sunday' },
    ],
    attendance: [
      {
        id: 'one',
        eventId: 'e1',
        memberId: person.id,
        at: '2026-12-01T08:00:00Z',
        station: 'Desk',
        method: 'QR',
      },
    ],
  }
}
test('advanced membership filters use scoped confirmed visits, inclusive dates and secondary assignments', async () => {
  const { filterDirectory, emptyFilters, latestVisits, qualityCounts } =
    await import('../src/features/directory/filters')
  const data = directoryData()
  const confirmed = [...data.attendance]
  data.attendance.push({ ...confirmed[0], id: 'pending', memberId: 'CH-000002' })
  const latest = latestVisits(summarize(data, '2026-12-30', confirmed))
  assert.equal(latest.has('CH-000002'), false)
  const filter = {
    ...emptyFilters('Members'),
    groups: { committee: 'Music' },
    criteria: {
      gender: 'Female',
      age: '18–29',
      state: 'Lagos',
      city: 'Ikeja',
      from: '2023-01-01',
      to: '2023-01-01',
      attendance: 'Attended in 30 days',
    },
  }
  assert.deepEqual(filterDirectory(data, filter, 'ruth', latest, '2026-12-30'), [person])
  assert.deepEqual(filterDirectory(data, filter, '', latest, '2026-12-31'), [])
  for (const issue of qualityCounts(data)) {
    assert.equal(
      filterDirectory(data, emptyFilters(issue.status), '', latest, '2026-12-30').length,
      issue.count,
    )
  }
})

test('member controls preserve selected profiles across filters and require confirmation before assignment', async (t) => {
  const { window } = new JSDOM('<body/>', { url: 'https://demo.local/', pretendToBeVisual: true })
  Object.assign(globalThis, { window })
  for (const key of [
    'document',
    'navigator',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLTextAreaElement',
    'Node',
    'EventTarget',
    'Element',
    'ShadowRoot',
    'NodeFilter',
    'MutationObserver',
    'CustomEvent',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
  ] as const)
    Object.defineProperty(globalThis, key, { value: window[key], configurable: true })
  const { createElement: h } = await import('react')
  const { render, screen, cleanup, fireEvent, within, waitFor } = await import('@testing-library/react')
  const { Directory } = await import('../src/features/Members')
  const { WorkspaceContext } = await import('../src/components/common')
  const { presetKey } = await import('../src/features/directory/filters')
  const data = directoryData()
  data.photoVersions = {}
  const requests: object[] = []
  const audiences: string[][] = []
  t.mock.method(globalThis, 'fetch', async (url: string, request: RequestInit) => {
    assert.equal(url, '/api/units/choir/assignments')
    requests.push(JSON.parse(String(request.body)))
    return Response.json({ assigned: 2 })
  })
  const context: ContextValue = {
    data,
    station: { online: true, async reload() {} } as Station,
    stats: summarize(data),
    admin: true,
    manageCare: true,
    church: 'Church',
    go() {},
    composeFor(ids) {
      audiences.push(ids)
    },
    notify() {},
    open() {},
    close() {},
    selectedEvent: '',
    setSelectedEvent() {},
  }
  t.after(() => {
    cleanup()
    window.close()
  })
  const view = () =>
    h(WorkspaceContext.Provider, { value: { ...context } }, h(Directory, { visitors: false }))
  const app = render(view())
  const button = (name: string | RegExp) => screen.getByRole('button', { name })
  const change = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  fireEvent.click(button('Data quality'))
  fireEvent.click(button(/Missing phone/))
  assert.equal(screen.getAllByRole('checkbox').length, 1)
  fireEvent.click(screen.getByRole('checkbox', { name: /Ben Example/ }))
  fireEvent.click(button('Reset filters'))
  fireEvent.click(button('Advanced filters'))
  change('Gender', 'Female')
  change('Search by name, ID or phone…', person.phone!)
  fireEvent.click(button('Save filters'))
  const persisted = window.localStorage.getItem(presetKey(data)!)
  assert.match(persisted!, /Female/)
  assert.doesNotMatch(persisted!, /Ada|08000000001|COC-2345|CH-000001/)
  fireEvent.click(screen.getByRole('checkbox', { name: /Ada Ruth Example/ }))
  assert.ok(screen.getByText('2 selected · 1 outside filters'))
  fireEvent.click(button('Clear selection'))
  assert.equal(screen.queryAllByRole('checkbox', { checked: true }).length, 0)
  fireEvent.click(button('Undo clear selection'))
  fireEvent.click(button('Message selected'))
  assert.deepEqual(audiences, [['CH-000001', 'CH-000002']])
  fireEvent.click(button('Print selected'))
  const cards = within(await screen.findByRole('dialog', { name: 'Print membership cards' }))
  assert.equal(cards.getAllByRole('checkbox', { checked: true }).length, 2)
  fireEvent.click(cards.getByRole('button', { name: 'Close' }))
  fireEvent.click(button('Show selected'))
  assert.equal(screen.getAllByRole('checkbox', { checked: true }).length, 2)
  fireEvent.click(button('Assign to unit'))
  change('Target unit', 'choir')
  change('Reason for assignment', 'Requested by members')
  fireEvent.click(button('Review assignment'))
  assert.equal(requests.length, 0)
  fireEvent.click(button('Confirm assignment (2)'))
  await waitFor(() => assert.ok(!screen.queryByRole('dialog')))
  assert.deepEqual(requests, [
    {
      version: 2,
      members: [
        { memberId: 'CH-000001', profileVersion: 1 },
        { memberId: 'CH-000002', profileVersion: 1 },
      ],
      reason: 'Requested by members',
    },
  ])
  fireEvent.click(button('Reset filters'))
  fireEvent.click(button('All people / Female'))
  assert.equal(screen.getAllByRole('checkbox').length, 1)
  fireEvent.click(button('Sort by Status'))
  assert.equal(button('Sort by Status').parentElement?.getAttribute('aria-sort'), 'ascending')
  fireEvent.click(button('Sort by Status'))
  assert.equal(button('Sort by Status').parentElement?.getAttribute('aria-sort'), 'descending')
  fireEvent.change(screen.getByLabelText(/Assignments column/), { target: { value: '420' } })
  assert.match(window.localStorage.getItem('columns:' + presetKey(data))!, /420/)
  data.user = { id: 'another', name: 'Other', role: 'admin' }
  app.rerender(view())
  fireEvent.click(button('Advanced filters'))
  assert.equal(screen.queryByRole('button', { name: 'All people / Female' }), null)
  data.user.role = 'leader'
  context.admin = false
  app.rerender(view())
  assert.equal(screen.queryByRole('button', { name: 'Data quality' }), null)
  assert.equal(screen.queryByRole('checkbox'), null)
  assert.equal(screen.queryByRole('button', { name: 'Assign to unit' }), null)
})

test('combined timeline counts distinct confirmed services and omits private case notes', async () => {
  const { activity, confirmedVisits } = await import('../src/features/directory/Activity')
  const data = directoryData()
  data.attendance.push({ ...data.attendance[0], id: 'two', eventId: 'e2' }, data.attendance[0])
  const visits = confirmedVisits(summarize(data), person.id)
  assert.equal(visits.length, 2)
  const tasks: Bootstrap['tasks'] = [
    {
      id: 'task',
      status: 'Open',
      memberId: person.id,
      due: '2026-12-02',
      officer: 'Officer',
      reason: 'Private reason',
      history: [
        { at: '2026-12-01T23:10:00Z', by: 'Operator', outcome: 'Private outcome', result: 'Contacted' },
      ],
    },
  ]
  const rows = activity(person.id, [], visits, tasks)
  assert.equal(rows[0].date, '2026-12-02')
  assert.equal(rows[0].detail, 'Contacted')
  assert.doesNotMatch(JSON.stringify(rows), /Private|Operator|Officer/)
})
