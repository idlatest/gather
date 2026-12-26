import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import type { Bootstrap, Member, Service, Task } from '../shared/types'
import type { Panel, ContextValue } from '../src/components/common'
import { dayOffset, summarize } from '../src/lib/analytics'

const now = '2026-12-22'
function fixture(): Bootstrap {
  const member: Member = {
    id: 'anchor',
    firstName: 'Ada',
    surname: 'Example',
    registrationType: 'Existing Member',
    registrationDate: '2020-01-01',
    status: 'Active Member',
  }
  const members: Member[] = [
    member,
    { ...member, id: 'down', firstName: 'Ann' },
    { ...member, id: 'up', firstName: 'Eli' },
    { ...member, id: 'away', firstName: 'Jo' },
    { ...member, id: 'short', registrationDate: '2026-11-15' },
    { ...member, id: 'new', status: 'New Member', registrationDate: '2026-12-18' },
    { ...member, id: 'coming', status: 'New Member', registrationDate: '2026-12-23' },
    { ...member, id: 'left', status: 'Exited' },
    { ...member, id: 'leave', status: 'On Leave' },
    { ...member, id: 'transfer', status: 'Transferred' },
    {
      ...member,
      id: 'visitor',
      status: 'Visitor',
      registrationDate: '2026-12-19',
      contactConsent: true,
    },
  ]
  const sundays = Array.from({ length: 18 }, (_, i): Service => ({
    id: 's' + i,
    date: dayOffset('2026-12-20', -7 * i),
    name: 'Worship',
    type: 'Sunday',
    time: '09:00',
  }))
  const events: Service[] = [
    ...sundays,
    { ...sundays[0], id: 'late', time: '16:00' },
    { ...sundays[0], id: 'other', name: 'Prayer meeting', date: '2026-12-21', type: 'Midweek' },
    { ...sundays[0], id: 'today', date: now },
  ]
  const attendance: Bootstrap['attendance'] = []
  for (const [i, e] of events.entries()) {
    const ids =
      e.id === 'today' || e.id === 'other'
        ? ['away']
        : e.id === 'late'
          ? ['down']
          : [
              'anchor',
              ...(i < 2 || (i >= 6 && i < 14) ? ['down'] : []),
              ...(i < 4 || (i >= 6 && i < 10) ? ['up'] : []),
              ...(i >= 6 ? ['away'] : []),
              ...(i === 0 ? ['new', 'short'] : []),
            ]
    for (const memberId of ids)
      attendance.push({
        memberId,
        eventId: e.id,
        id: memberId + e.id,
        method: 'QR',
        station: 'Hall',
        at: e.date + 'T08:00:00Z',
      })
  }
  return {
    user: { role: 'admin', id: 'reviewer', name: 'Admin' },
    members,
    events,
    attendance,
    tasks: [],
    officers: [],
    demo: false,
    expiresAt: 0,
    audit: [],
  }
}
const forMember = (stats: ReturnType<typeof summarize>, id: string) =>
  stats.engagement.find((row) => row.member.id === id)!
const assignment: Task = {
  id: 'a',
  officer: 'care',
  memberId: 'away',
  due: '2027-01-01',
  reason: 'Review',
  status: 'Open',
  history: [],
}

test('Sunday frequency and direction use full observation windows, separate absence, and preserve other attendance context', () => {
  const data = fixture()
  const stats = summarize(data, now)
  assert.deepEqual(stats.engagementTotals, {
    scored: 5,
    absent: 1,
    improving: 1,
    declining: 1,
    consistent: 2,
  })
  assert.deepEqual(
    stats.engagement.map((r) => r.member.id),
    ['anchor', 'down', 'up', 'away', 'short', 'new'],
  )
  const down = forMember(stats, 'down')
  assert.equal(down.pattern, 'Declining')
  assert.equal(down.previous, 8)
  assert.equal(down.recent, 2)
  assert.equal(down.score, 33)
  assert.equal(forMember(stats, 'up').pattern, 'Improving')
  assert.equal(forMember(stats, 'up').score, 67)
  const away = forMember(stats, 'away')
  assert.equal(away.score, 0)
  assert.equal(away.pattern, 'Extended absence')
  assert.equal(away.otherVisit?.name, 'Prayer meeting')
  assert.match(away.review!.evidence, /Other service on 21 Dec 2026/)
  assert.equal(forMember(stats, 'short').pattern, 'Occasional')
  assert.equal(forMember(stats, 'short').previous, null)
  assert.equal(forMember(stats, 'new').score, null)
  assert.equal(forMember(stats, 'new').review?.reason, 'New member welcome')
  assert.equal(stats.alerts.length, 4)
  assert(!stats.alerts.some((a) => a.member.id === 'coming'))
})

test('missing service records, incomplete baselines and pending scans never supply evidence of decline', () => {
  const data = fixture()
  const confirmed = data.attendance.filter((r) => r.eventId !== 's17')
  let stats = summarize(data, now, confirmed)
  assert(stats.byEvent.has('s17'))
  assert(!stats.past.some((e) => e.id === 's17'))
  assert.equal(forMember(stats, 'down').pattern, 'Occasional')
  assert.equal(forMember(stats, 'up').pattern, 'Consistent')
  assert.equal(stats.engagementTotals.improving, 0)
  stats = summarize(
    data,
    now,
    confirmed.filter((r) => ['s0', 's1', 's2', 's3', 's4'].includes(r.eventId)),
  )
  assert.equal(stats.engagementTotals.scored, 0)
  assert.equal(forMember(stats, 'away').pattern, 'Insufficient history')
  assert(!forMember(stats, 'away').review)
  const withoutDecline = data.attendance.filter((r) => r.id !== 'downs6')
  assert.equal(forMember(summarize(data, now, withoutDecline), 'down').pattern, 'Occasional')
})

test('active or recently completed assignments suppress repeat suggestions without hiding the attendance pattern', () => {
  const data = fixture()
  const recent: Task = {
    ...assignment,
    status: 'Completed',
    history: [{ at: '2026-11-21T23:00:00Z', by: 'Officer', outcome: 'Done' }],
  }
  data.tasks = [recent]
  let row = forMember(summarize(data, now), 'away')
  assert(!row.review)
  assert.equal(row.assigned, recent)
  assert.equal(row.pattern, 'Extended absence')
  data.tasks.push(assignment)
  row = forMember(summarize(data, now), 'away')
  assert.equal(row.assigned, assignment)
  data.tasks = [recent]
  recent.history[0].at = '2026-11-21T22:59:59Z'
  assert(forMember(summarize(data, now), 'away').review)
})

test('named review signals are reserved for administrators and pastors', () => {
  const data = fixture()
  for (const role of ['leader', 'care', 'attendance', 'member'] as const) {
    data.user.role = role
    const stats = summarize(data, now)
    assert.deepEqual(stats.engagement, [])
    assert.deepEqual(stats.alerts, [])
  }
  for (const role of ['pastor', 'system', 'admin'] as const) {
    data.user.role = role
    assert.equal(summarize(data, now).engagement.length, 6)
  }
})

test('engagement report filters named evidence, shows confirmed dates, and opens the right task', async (t) => {
  const { window } = new JSDOM('<body></body>', {
    url: 'https://example.test/',
    pretendToBeVisual: true,
  })
  Object.assign(globalThis, { window, document: window.document, HTMLElement: window.HTMLElement })
  const { createElement: h } = await import('react')
  const { screen, fireEvent, render, cleanup } = await import('@testing-library/react')
  const { EngagementPanel } = await import('../src/features/insights/EngagementPanel')
  const { WorkspaceContext } = await import('../src/components/common')
  t.after(() => {
    cleanup()
    window.close()
  })
  const data = fixture()
  data.tasks = [assignment]
  const stats = summarize(data, now)
  const opened: Panel[] = []
  const value = {
    data,
    stats,
    manageCare: true,
    station: { online: true },
    open: (panel: Panel) => opened.push(panel),
  } as unknown as ContextValue
  const component = () => h(WorkspaceContext.Provider, { value }, h(EngagementPanel, { data, stats }))
  const { rerender } = render(component())
  const button = (name: string) => screen.getByRole('button', { name })
  fireEvent.click(button('Declining'))
  assert.equal(screen.getAllByRole('article').length, 1)
  fireEvent.click(button('Show dates for Ann Example'))
  const dates = screen.getByRole('region', { name: 'Sunday evidence for Ann Example' })
  assert.equal(dates.querySelectorAll('time').length, 18)
  assert.equal(dates.querySelectorAll('.eng-visit').length, 10)
  fireEvent.click(button('Assign follow-up'))
  assert.deepEqual(opened[0], {
    type: 'task',
    member: data.members[1],
    reason: 'Attendance decline · 8 of 12 previous Sundays, then 2 of 6',
  })
  fireEvent.click(button('Declining'))
  fireEvent.change(screen.getByLabelText('Search name or member ID…'), { target: { value: 'away' } })
  assert.equal(screen.getAllByRole('article').length, 1)
  assert(screen.getByText(/Prayer meeting/))
  fireEvent.click(button('Review task'))
  assert.deepEqual(opened[1], { type: 'task', task: assignment })
  data.user.role = 'leader'
  rerender(component())
  assert.equal(screen.queryByRole('article'), null)
})
