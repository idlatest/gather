import assert from 'node:assert/strict'
import { test } from 'node:test'
import { summarize, dayOffset } from '../shared/analytics'
import type { Bootstrap } from '../shared/types'
import { buildIntelligence } from '../server/intelligence'
import { leadershipBrief } from '../src/lib/briefing'
import { comparisonPeriods } from '../src/lib/comparison'
import { intelligenceText } from '../src/lib/intelligence-text'

test('calendar comparisons cross year boundaries and stop at the last complete Lagos day', () => {
  assert.deepEqual(comparisonPeriods('days', '2026-01-02', { count: 2 }), {
    start: '2025-12-31',
    end: '2026-01-01',
    priorStart: '2025-12-29',
    priorEnd: '2025-12-30',
  })
  assert.deepEqual(comparisonPeriods('week', '2026-01-01', {}), {
    start: '2025-12-29',
    end: '2025-12-31',
    priorStart: '2025-12-22',
    priorEnd: '2025-12-24',
  })
  assert.deepEqual(comparisonPeriods('month', '2024-03-31', {}), {
    start: '2024-03-01',
    end: '2024-03-30',
    priorStart: '2024-02-01',
    priorEnd: '2024-02-29',
  })
  assert.deepEqual(comparisonPeriods('quarter', '2026-03-12', { previous: true }), {
    start: '2025-10-01',
    end: '2025-12-31',
    priorStart: '2025-07-01',
    priorEnd: '2025-09-30',
  })
  assert.deepEqual(comparisonPeriods('year', '2026-01-07', {}), {
    start: '2026-01-01',
    end: '2026-01-06',
    priorStart: '2025-01-01',
    priorEnd: '2025-01-06',
  })
})

const today = '2026-12-21'
function fixture() {
  const data: Bootstrap = {
    user: { name: 'Private reviewer', role: 'admin', id: 'user' },
    demo: true,
    expiresAt: 0,
    members: Array.from({ length: 14 }, (_, i) => ({
      id: 'CH-' + i,
      firstName: 'Private',
      surname: 'Member',
      registrationDate: '2023-01-01',
      registrationType: 'Existing Member',
      status: 'Active Member',
      fellowship: i < 5 ? 'East' : i < 10 ? 'West' : 'Private small group',
      branch: i < 10 ? 'Main' : 'Private branch',
    })),
    events: [],
    attendance: [],
    tasks: [],
    officers: [],
    audit: [],
  }
  const add = (date: string, n: number) => {
    const eventId = 'event-' + data.events.length
    data.events.push({ id: eventId, date, time: '11:00', type: 'Sunday', name: 'Private service' })
    for (const m of data.members.slice(0, n)) {
      data.attendance.push({
        eventId,
        memberId: m.id,
        id: 'record-' + data.attendance.length,
        station: 'Private station',
        at: date + 'T10:00:00Z',
        method: 'Manual',
      })
    }
  }
  return { data, add }
}

test('monthly trends distinguish check-ins from people, exclude partial days and avoid growth claims across gaps', () => {
  const { data, add } = fixture()
  add('2026-11-08', 5)
  add('2026-12-06', 4)
  add('2026-12-13', 3)
  add(today, 12)
  const ask = (q: string, asOf = today) => leadershipBrief(data, summarize(data, asOf), asOf).answer(q)!
  const q = 'What are the three most important attendance trends leadership should know this month?'
  const result = ask(q)
  assert.match(result.answer, /7 confirmed check-ins compared with 5/)
  assert.match(result.answer, /rose by 2 \(40.0%\)/)
  assert.match(result.answer, /Distinct people · 4 compared with 5/)
  assert.match(result.answer, /Average per service · 3.5/)
  assert.match(result.evidence, /1 Nov 2026 – 20 Nov 2026/)
  assert.match(ask('What changed in attendance this month?', '2026-12-01').answer, /no complete days/)
  add('2026-12-20', 0)
  assert.match(ask(q).answer, /Coverage is incomplete/)
  assert.doesNotMatch(ask(q).answer, /rose|fell|growth/)
})

test('answers and downloads honor the viewer scope, suppress small groups and reject incomplete fellowship rankings', () => {
  const { data, add } = fixture()
  for (let i = 0; i < 18; i++) add(dayOffset(today, -1 - 7 * i), i % 2 ? 5 : 10)
  const report = buildIntelligence(data, today)
  const brief = () => leadershipBrief(data, summarize(data, today), today, report)
  const fellowship = 'Which fellowship has the highest attendance consistency?'
  assert.match(brief().answer(fellowship)!.answer, /East · 5 of 5/)
  assert.match(brief().answer('How many people should we expect next Sunday?')!.answer, /Planning range/)
  assert.match(
    brief().answer('How many members attended the last four Sunday services?')!.answer,
    /10 distinct/,
  )
  assert.equal(brief().answer('Which members were absent?'), undefined)
  assert.doesNotMatch(brief().download, /Private|CH-\d|NaN|undefined/)
  report.departments.push({ name: 'Private department', recent: 2, prior: 2, eligible: 2 })
  assert.doesNotMatch(intelligenceText(report, 'Test Church'), /Private|CH-\d|NaN|undefined/)
  data.user.role = 'leader'
  assert.equal(brief().answer(fellowship), undefined)
  assert.equal(brief().answer('What turnout should we expect next Sunday?'), undefined)
  assert.equal(brief().answer('Compare attendance across branches'), undefined)
  assert.doesNotMatch(brief().download, /Main|East|overdue|Planning range|Private/)
  data.user.role = 'admin'
  add('2026-12-20', 0)
  const incomplete = leadershipBrief(data, summarize(data, today), today)
  assert.match(incomplete.answer(fellowship)!.answer, /six complete/)
})

test('overlapping memberships count people once within each unit without inflating attendance', async () => {
  const { data, add } = fixture()
  for (const [i, m] of data.members.entries()) {
    m.committee = 'Planning'
    m.zone = i < 7 ? 'Zone A' : 'Zone B'
    m.department = 'Welcome'
    if (i < 5) {
      m.additionalCommittees = ['Welfare']
      m.additionalDepartments = ['Choir']
      m.additionalFellowships = ['Students']
    }
  }
  for (let week = 0; week < 8; week++) add(dayOffset(today, -1 - 7 * week), 5)
  const report = buildIntelligence(data, today)
  const groups = [report.committees, report.departments, report.fellowships]
  for (const [i, name] of ['Welfare', 'Choir', 'Students'].entries()) {
    assert.deepEqual(
      groups[i]?.find((row) => row.name === name),
      { name, eligible: 5, prior: 5, recent: 5 },
    )
  }
  assert.equal(report.zones?.find((g) => g.name === 'Zone A')?.recent, 5)
  assert.equal(report.history.at(-1)?.total, 5)
  const ask = () => leadershipBrief(data, summarize(data, today), today, report)
  const question = 'Which fellowship has the highest attendance consistency?'
  assert.match(ask().answer(question)!.answer, /Students · 5 of 5/)
  data.orgSettings = { version: 2, department: false, branch: false, fellowship: false }
  assert.equal(ask().answer(question), undefined)
  assert.doesNotMatch(intelligenceText(report, 'Church', data.orgSettings), /Choir|Students/)
  const { participationBreakdown } = await import('../src/lib/participation')
  const present = new Set(data.members.slice(0, 5).map((m) => m.id))
  const rows = new Map(participationBreakdown(data.members, 'committee', today, present, new Set()))
  assert.deepEqual(rows.get('Welfare'), { total: 5, present: 5, previous: 0 })
  assert.deepEqual(rows.get('Planning'), { total: 14, present: 5, previous: 0 })
})
