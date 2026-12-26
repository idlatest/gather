import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { dayOffset, today } from '../shared/analytics'
import type { Bootstrap, CheckIn, Member, Service, Task } from '../shared/types'
import { welcomeQueue } from '../shared/welcome'
import type { ContextValue, Panel } from '../src/components/common'

const now = '2026-12-25'
const visitor: Member = {
  id: 'CH-001',
  firstName: 'Amara',
  surname: 'Example',
  registrationType: 'First-Time Visitor',
  status: 'Visitor',
  registrationDate: '2026-12-10',
  phone: '08000000001',
  contactConsent: true,
}
const member: Member = {
  ...visitor,
  id: 'CH-002',
  firstName: 'Grace',
  registrationType: 'New Member',
  status: 'New Member',
}
const task: Task = {
  id: 'legacy',
  memberId: visitor.id,
  officer: 'officer',
  reason: 'Visitor welcome · Registered 10 Dec',
  due: '2026-12-23',
  status: 'Completed',
  history: [{ at: '2026-12-20T12:00:00Z', by: 'Officer', outcome: 'Private history' }],
}

function fixture(members = [visitor, member]): Bootstrap {
  return {
    user: { role: 'admin', id: 'manager', name: 'Manager' },
    members,
    contactEligibility: Object.fromEntries(members.map(({ id }) => [id, true])),
    events: [],
    attendance: [],
    tasks: [],
    officers: [{ id: task.officer, name: 'Care officer', role: 'care' }],
    expiresAt: 0,
    demo: false,
    audit: [],
  }
}
function record(data: Bootstrap, person: Member, date: string) {
  const event: Service = {
    date,
    id: 'service-' + data.events.length,
    name: 'Meeting',
    time: '09:00',
    type: 'Special',
  }
  const checkIn: CheckIn = {
    eventId: event.id,
    memberId: person.id,
    id: 'row-' + event.id,
    at: date + 'T08:00:00Z',
    station: 'Main',
    method: 'Manual',
  }
  data.events.push(event)
  data.attendance.push(checkIn)
}

test('only managers see current visitors, new members and recent new registrations', () => {
  const old = dayOffset(now, -31)
  const data = fixture([
    { ...visitor, registrationType: 'Returning Visitor', registrationDate: old },
    { ...member, registrationDate: old },
    { ...member, id: 'recent', registrationDate: dayOffset(now, -30), status: 'Active Member' },
    { ...member, id: 'established', registrationDate: old, status: 'Active Member' },
    { ...visitor, id: 'future', registrationDate: dayOffset(now, 1) },
    { ...member, id: 'away', status: 'On Leave' },
    { ...member, id: 'left', status: 'Exited' },
    { ...member, id: 'moved', status: 'Transferred' },
  ])
  for (const role of ['system', 'admin', 'pastor'] as const) {
    data.user.role = role
    assert.deepEqual(
      welcomeQueue(data, now)
        .map((row) => row.member.id)
        .sort(),
      [visitor.id, member.id, 'recent'],
    )
  }
  for (const role of ['leader', 'attendance', 'care', 'member'] as const) {
    data.user.role = role
    assert.deepEqual(welcomeQueue(data, now), [])
  }
})

test('visits count distinct dates through today, including retained visitor history after conversion', () => {
  const data = fixture()
  data.priorVisitorRegistrations = { [member.id]: '2026-11-20' }
  for (const date of [now, '2026-12-09', dayOffset(now, 1), now, '2026-12-10'])
    record(data, visitor, date)
  record(data, member, '2026-11-19')
  record(data, member, '2026-11-20')
  record(data, member, '2026-12-21')
  data.attendance.push({ ...data.attendance[0], eventId: 'unknown' })
  const rows = welcomeQueue(data, now)
  assert.deepEqual(
    rows.map(({ visits, first, last }) => [visits, first, last]),
    [
      [2, '2026-12-10', now],
      [2, '2026-11-20', '2026-12-21'],
    ],
  )
})

test('the latest relevant welcome is reviewed, active cases prevent duplicates, and a conversion begins a fresh integration', () => {
  const data = fixture()
  const integration = {
    ...task,
    id: 'joined',
    reason: 'New member welcome · Joined 10 Dec',
    memberId: member.id,
  }
  const latest: Task = {
    ...task,
    id: 'latest',
    kind: 'Visitor welcome',
    reason: 'Changed wording',
    history: [{ ...task.history[0], at: '2026-12-24T08:00:00Z' }],
  }
  data.tasks = [latest, integration, task]
  const row = (target: Member) => welcomeQueue(data, now).find((item) => item.member.id === target.id)!
  assert.equal(row(visitor).task, latest)
  assert.equal(row(visitor).stage, 'Completed')
  assert.equal(row(member).task, integration)
  data.tasks = [
    { ...task, memberId: member.id },
    { ...task, kind: 'General' },
  ]
  assert.equal(row(member).stage, 'Awaiting assignment')
  assert.equal(row(visitor).stage, 'Awaiting assignment')
  const active: Task = { ...task, id: 'other', kind: 'General', status: 'In progress' }
  data.tasks = [active, latest]
  assert.equal(row(visitor).task, active)
  assert.equal(row(visitor).stage, 'Active')
  delete data.contactEligibility
  assert.equal(row(visitor).stage, 'Contact restricted')
  assert.equal(row(visitor).task, active)
  assert.equal(row(member).stage, 'Contact restricted')
})

test('the welcome panel filters confirmed visits, opens scoped actions and withholds contact details', async (t) => {
  const { window } = new JSDOM('<body></body>', { url: 'https://example.test/' })
  Object.assign(globalThis, { window, document: window.document, HTMLElement: window.HTMLElement })
  const { createElement: h } = await import('react')
  const { screen, fireEvent, render, cleanup, within } = await import('@testing-library/react')
  const { WelcomePanel } = await import('../src/features/care/WelcomePanel')
  const { WorkspaceContext } = await import('../src/components/common')
  t.after(() => {
    cleanup()
    window.close()
  })
  const day = today()
  const joined = dayOffset(day, -5)
  const confirmed = fixture([
    { ...visitor, registrationDate: joined },
    { ...member, registrationDate: joined },
    { ...visitor, id: 'restricted', firstName: 'Sam', registrationDate: joined },
    { ...visitor, id: 'assigned', firstName: 'Daniel', registrationDate: joined },
  ])
  confirmed.contactEligibility!.restricted = false
  confirmed.tasks = [{ ...task, memberId: 'assigned', status: 'Open' }]
  record(confirmed, visitor, joined)
  record(confirmed, visitor, day)
  record(confirmed, member, joined)
  const data = { ...confirmed, events: [...confirmed.events], attendance: [...confirmed.attendance] }
  record(data, member, day)
  const opened: Panel[] = []
  const value = {
    data,
    manageCare: true,
    admin: true,
    station: { online: true, data: confirmed },
    open: (panel: Panel) => opened.push(panel),
  } as unknown as ContextValue
  const component = () => h(WorkspaceContext.Provider, { value }, h(WelcomePanel))
  const { rerender } = render(component())
  const button = (name: string | RegExp) => screen.getByRole('button', { name })
  const change = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  assert.equal(screen.getAllByRole('article').length, 4)
  assert.doesNotMatch(document.body.textContent!, /08000000001|Private history/)
  change('Visit count', 'Repeat visits')
  assert.equal(screen.getAllByRole('article').length, 1)
  assert(screen.getByText('2 visits'))
  fireEvent.click(button('Assign'))
  assert.deepEqual(opened.pop(), {
    type: 'task',
    member: confirmed.members[0],
    reason: 'Visitor welcome',
    kind: 'Visitor welcome',
  })
  fireEvent.click(button('Register as member'))
  assert.deepEqual(opened.pop(), { type: 'edit', member: confirmed.members[0], convertVisitor: true })
  fireEvent.click(button('Clear filters'))
  change('Welcome group', 'New members')
  fireEvent.click(button('Assign'))
  assert.deepEqual(opened.pop(), {
    type: 'task',
    member: confirmed.members[1],
    reason: 'New member integration',
    kind: 'New member integration',
  })
  fireEvent.click(button('Clear filters'))
  fireEvent.click(button(/^Contact restricted/))
  assert(screen.getByText('Do not contact'))
  assert.equal(screen.queryByRole('button', { name: 'Assign' }), null)
  fireEvent.click(button('Clear filters'))
  change('Search name or member ID…', 'assigned')
  const assigned = within(screen.getByRole('article'))
  assert(assigned.getByText('Care officer · Open'))
  fireEvent.click(assigned.getByRole('button', { name: 'Review' }))
  assert.deepEqual(opened.pop(), { type: 'task', task: confirmed.tasks[0] })
  data.user.role = 'pastor'
  value.admin = false
  rerender(component())
  assert(screen.getByRole('article'))
  assert.equal(screen.queryByRole('button', { name: 'Register as member' }), null)
  data.user.role = 'leader'
  rerender(component())
  assert.equal(screen.queryByRole('article'), null)
})
