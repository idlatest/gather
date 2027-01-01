import { currentCard, distributionStatuses } from '../../shared/distribution'
import { unitNames, isEnabled } from '../../shared/organization'
import { needsAcknowledgement } from '../../shared/care'
import type { Bootstrap } from '../../shared/types'
import type { IntelligenceReport } from '../../shared/intelligence'
import { interpretQuestion, type Question, type Intent } from '../../shared/questions'
import { retention, type RetentionWindow } from '../../shared/retention'
import { participationGroups, sundayHistory } from '../../shared/sunday-comparison'
import { dayOffset, displayDate, expectedAttendance, pct, today, type Summary } from './analytics'
import { attendanceComparison } from './comparison'

type NextStep = {
  label: string
  page: 'Members' | 'Services' | 'Reports' | 'Activity log' | 'Follow-up'
  section?: string
}
export type Answer = { title: string; answer: string; evidence: string; action?: NextStep }
const suggestions: [string, Question][] = [
  ['What are the top three attendance trends?', { intent: 'priorities' }],
  ['What turnout should we expect next Sunday?', { intent: 'forecast' }],
  ['What changed in attendance this month?', { intent: 'month' }],
  ['What are our top three attendance trends this month?', { intent: 'monthlyTrends' }],
  ['How many members attended the last four Sundays?', { intent: 'sundays', count: 4 }],
  ['What changed in the last 30 days?', { intent: 'days', count: 30 }],
  ['Which departments saw a decline?', { intent: 'departments' }],
  ['Compare participation across branches', { intent: 'branches' }],
  ['Which fellowship has the highest attendance consistency?', { intent: 'fellowships' }],
  ['How many visitors returned within 30 days?', { intent: 'visitors', count: 30 }],
  ['What is new member retention?', { intent: 'retention', count: 30 }],
  ['How many members have declining attendance?', { intent: 'engagement' }],
  ['How many follow-ups are overdue?', { intent: 'care' }],
  ['How many members have missed six Sundays?', { intent: 'absence' }],
  ['Compare this year with last year', { intent: 'year' }],
]
const unitTopics = new Set<Intent>([
  'sundays',
  'week',
  'month',
  'quarter',
  'year',
  'days',
  'retention',
  'visitors',
])
const date = (d: string) => displayDate(d, true)

// The classifier only selects a calculation. Its vocabulary and weights are
// independent of the roster. Free text never enters a data query or download.
export function leadershipBrief(
  data: Bootstrap,
  stats: Summary,
  now = today(),
  intelligence?: IntelligenceReport,
) {
  const manager = ['system', 'admin', 'pastor'].includes(data.user.role)
  const unit = data.user.role === 'leader'
  const through = dayOffset(now, -1)
  const scope = unit ? 'Assigned unit only' : 'Church-wide'
  const source = manager && intelligence?.today === now ? intelligence : undefined
  const windows = new Map<number, ReturnType<typeof retention>>()

  function respond(q: Question): Answer | undefined {
    if (!manager && (!unit || !unitTopics.has(q.intent))) return
    switch (q.intent) {
      case 'monthlyTrends':
        return attendanceComparison(data, stats, now, 'month', q)
      case 'week':
      case 'month':
      case 'quarter':
      case 'year':
      case 'days':
        return attendanceComparison(data, stats, now, q.intent, q)
      case 'sundays': {
        const n = q.count ?? 4
        const days = stats.sundays.slice(0, n)
        const title = n === 1 ? 'Latest recorded Sunday' : 'Latest ' + n + ' recorded Sundays'
        const evidence = days.map((day) => date(day.date) + ' · ' + day.total + ' people').join('\n')
        if (days.length < n)
          return {
            title,
            answer: 'Only ' + days.length + ' recorded Sundays are available. Try a shorter period.',
            evidence:
              evidence || 'There are no confirmed Sunday registers through ' + date(through) + '.',
          }
        const attendees = (list: typeof days) =>
          data.members.filter((m) => expectedAttendance(m) && list.some((d) => d.ids.has(m.id))).length
        const previous = stats.sundays.slice(n, n * 2)
        const comparison =
          previous.length === n
            ? ' The preceding period had ' +
              attendees(previous) +
              ' distinct eligible members (' +
              date(previous[n - 1].date) +
              ' – ' +
              date(previous[0].date) +
              ').'
            : ''
        return {
          title,
          answer: attendees(days) + ' distinct eligible members attended at least once.' + comparison,
          evidence:
            evidence +
            '\nDaily totals include visitors. Each person counts once per Sunday. Dates without confirmed attendance are skipped.',
        }
      }
      case 'fellowships': {
        if (!isEnabled(data.orgSettings, 'fellowship')) return
        const title = 'Fellowship consistency'
        const days = (source?.history ?? sundayHistory(data, stats, now)).slice(-6)
        const evidence =
          'Share of current eligible members present on at least four of six Sundays, among groups with at least five members registered by ' +
          date(days[0].date) +
          '. Through ' +
          date(days[5].date) +
          '.'
        if (days.some((d) => !d.scheduled || d.scheduled !== d.recorded))
          return { title, answer: 'This comparison needs six complete Sunday registers.', evidence }
        const groups = new Map<string, { name: string; size: number; consistent: number }>()
        const recorded = new Map(stats.sundays.map((d) => [d.date, d.ids]))
        for (const m of data.members) {
          if (!expectedAttendance(m) || !m.fellowship || m.registrationDate > days[0].date) continue
          const consistent = days.filter((d) => recorded.get(d.date)?.has(m.id)).length >= 4
          for (const name of unitNames(m, 'fellowship')) {
            const row = groups.get(name) ?? { name, size: 0, consistent: 0 }
            row.size++
            if (consistent) row.consistent++
            groups.set(name, row)
          }
        }
        const visible = [...groups.values()]
          .filter((g) => g.size >= 5)
          .sort((a, b) => b.consistent / b.size - a.consistent / a.size || a.name.localeCompare(b.name))
        if (visible.length < 2)
          return {
            title,
            answer: 'At least two eligible fellowships are needed for a comparison.',
            evidence,
          }
        const best = visible[0]
        const leaders = visible.filter((g) => g.consistent * best.size === best.consistent * g.size)
        return {
          title,
          answer:
            'Highest consistency · ' +
            pct(best.consistent, best.size) +
            '\n' +
            leaders.map((g) => g.name + ' · ' + g.consistent + ' of ' + g.size).join('\n'),
          evidence,
        }
      }
      case 'branches':
      case 'departments': {
        if (!isEnabled(data.orgSettings, q.intent === 'branches' ? 'branch' : 'department')) return
        const title = q.intent === 'branches' ? 'Branch participation' : 'Department participation'
        if (!source && q.intent === 'branches') return
        const groups = source ?? participationGroups(data, stats, sundayHistory(data, stats, now))
        const rows = groups[q.intent].filter((row) => row.eligible >= 5)
        const evidence =
          'Comparing ' +
          q.intent +
          ' with at least five current eligible members. ' +
          groups.coverageNote +
          (groups.comparable
            ? '\n' +
              date(groups.priorDates[3]) +
              ' – ' +
              date(groups.priorDates[0]) +
              ' versus ' +
              date(groups.recentDates[3]) +
              ' – ' +
              date(groups.recentDates[0]) +
              '. Counts use current assignments.'
            : '')
        if (!groups.comparable)
          return {
            title,
            answer: 'There are too few complete Sunday registers for a reliable comparison.',
            evidence,
          }
        if (!rows.length)
          return {
            title,
            answer: 'No ' + q.intent + ' with at least five eligible members are available.',
            evidence,
          }
        const declines = rows.filter((row) => row.recent < row.prior)
        const displayed = q.intent === 'departments' && declines.length ? declines : rows
        return {
          title,
          answer:
            (declines.length ? 'Largest drops first. ' : 'No declines in the groups shown. ') +
            'Distinct participants, previous → recent.\n' +
            displayed
              .slice(0, 5)
              .map((r) => r.name + ' · ' + r.prior + ' → ' + r.recent + ' of ' + r.eligible)
              .join('\n') +
            (displayed.length > 5 ? '\nOpen Intelligence for all groups.' : ''),
          evidence,
        }
      }
      case 'visitors':
      case 'retention': {
        const count = (q.count ?? 30) as RetentionWindow
        let totals = windows.get(count)
        if (!totals) {
          totals = retention(data, through, count)
          windows.set(count, totals)
        }
        const visitors = q.intent === 'visitors'
        const result = visitors ? totals.visitors : totals.members
        const group = visitors ? 'visitors' : 'new members'
        return {
          title: visitors ? 'First-time visitor returns' : 'New member retention',
          answer: result.total
            ? result.retained +
              ' of ' +
              result.total +
              ' ' +
              group +
              ' (' +
              pct(result.retained, result.total) +
              ') ' +
              (visitors
                ? 'returned on a later date within ' + count + ' days of their first recorded visit.'
                : 'attended on a later date within ' + count + ' days of joining.')
            : 'No ' + group + ' have a complete ' + count + '-day window with recorded services.',
          evidence:
            'All complete ' +
            count +
            '-day windows through ' +
            date(through) +
            '. Excluded · ' +
            result.pending +
            ' pending, ' +
            result.uncovered +
            ' without service coverage, ' +
            result.unanchored +
            ' without a first visit.',
        }
      }
      case 'engagement': {
        const { declining, improving } = stats.engagementTotals
        const comparable = stats.engagement.filter((row) => row.previous !== null).length
        return {
          title: 'Changes in engagement',
          answer: comparable
            ? declining +
              ' declining and ' +
              improving +
              ' improving among ' +
              comparable +
              ' eligible members with 18 recorded Sundays.'
            : 'A change comparison needs 18 recorded Sundays since joining.',
          evidence:
            'A decline means at least eight visits over the preceding twelve Sundays and one or two in the latest six. Review absences separately.',
        }
      }
      case 'absence':
        return {
          title: 'Extended absence',
          answer:
            stats.sundays.length < 6 || !stats.engagementTotals.scored
              ? 'No eligible members have six recorded Sundays yet.'
              : stats.counts[2] +
                ' of ' +
                stats.engagementTotals.scored +
                ' eligible members missed the last six recorded Sundays.',
          evidence:
            'Check leave, relocation and service changes before assigning follow-up. ' +
            stats.sundays
              .slice(0, 6)
              .map((d) => date(d.date))
              .join(' · '),
        }
      case 'care': {
        const overdue = stats.open.filter((t) => t.due < now).length
        const waiting = stats.open.filter(needsAcknowledgement).length
        return {
          title: 'Pastoral follow-up',
          answer:
            overdue +
            ' of ' +
            stats.open.length +
            ' open assignments are past due. ' +
            waiting +
            (waiting === 1 ? ' escalation awaits' : ' escalations await') +
            ' supervisor review.',
          evidence:
            'Current assignments as of ' +
            date(now) +
            '. Escalations may overlap with overdue cases. Open Follow-up for authorized case review.',
        }
      }
      case 'forecast': {
        if (!source) return
        const f = source.forecast
        return {
          title: 'Sunday forecast · ' + date(f.date),
          answer:
            f.estimate === null
              ? 'A reliable attendance estimate is unavailable.'
              : f.estimate + ' people expected. Planning range · ' + f.low + '–' + f.high + ' people.',
          evidence:
            (f.estimate === null
              ? ''
              : f.method +
                ' · ' +
                f.sampleSize +
                ' complete Sundays · mean absolute error of ' +
                f.mae +
                ' people across ' +
                f.backtests +
                ' historical forecasts. ') + f.note,
        }
      }
      case 'priorities':
        if (!source) return
        return {
          title: 'Leadership priorities',
          answer: source.priorities
            .map((p, i) => i + 1 + '. ' + p.title + '\n' + p.evidence + ' ' + p.action)
            .join('\n\n'),
          evidence:
            'Up to three recommendations based on confirmed registers through ' +
            date(through) +
            ' and current follow-up work. Review the context before taking action.',
        }
    }
  }

  function explain(q: Question): Answer | undefined {
    const result = respond(q)
    if (!result) return
    const action: NextStep =
      q.intent === 'care'
        ? { page: 'Follow-up', section: 'overdue', label: 'Review overdue cases' }
        : ['engagement', 'absence'].includes(q.intent)
          ? { page: 'Reports', section: 'engagement', label: 'Review engagement' }
          : ['visitors', 'retention'].includes(q.intent)
            ? { page: 'Reports', section: 'retention', label: 'Explore return visits' }
            : ['priorities', 'forecast', 'departments', 'branches', 'fellowships'].includes(q.intent)
              ? { page: 'Reports', section: 'intelligence', label: 'Review attendance intelligence' }
              : manager
                ? { page: 'Reports', section: 'compare', label: 'Compare periods' }
                : { page: 'Reports', label: 'Review participation' }
    return { ...result, action }
  }
  const sections: Answer[] = suggestions.flatMap(([title, q]) => {
    const section = explain(q)
    return section ? [{ ...section, title }] : []
  })
  // Only the administrator snapshot includes card history and contact fields.
  // Keep operational prompts exact, with no names or ad-hoc filters.
  if (data.user.role === 'admin' || data.user.role === 'system') {
    const members = stats.members
    if (data.cardPrints)
      sections.push({
        title: 'How many cards are ready for collection?',
        answer: distributionStatuses
          .map(
            (status) => status + ' · ' + members.filter((m) => currentCard(data, m) === status).length,
          )
          .join('\n'),
        evidence:
          'Current credentials for ' +
          members.length +
          ' registered members. Check card distribution before issuing a replacement.',
        action: { page: 'Members', label: 'Open member directory' },
      })
    sections.push({
      title: 'How many members are missing phone numbers?',
      answer:
        members.filter((m) => !m.phone?.trim()).length +
        ' of ' +
        members.length +
        ' current members have no primary phone.',
      evidence:
        'Visitors, transfers and exits are excluded. Confirm details privately before updating a record.',
      action: { page: 'Members', label: 'Review directory quality' },
    })
    const from = dayOffset(now, -30)
    const services = data.events.filter((e) => e.date >= from && e.date < now)
    const open = services.filter((s) => s.register?.status !== 'closed')
    sections.push({
      title: 'How many services need reconciliation?',
      answer:
        open.length +
        ' of ' +
        services.length +
        ' services in the last 30 complete days have no recorded closure.',
      evidence:
        date(from) +
        ' – ' +
        date(through) +
        '. Includes historical registers that predate closure tracking. Check outstanding stations before closing.',
      action: { page: 'Services', label: 'Review service registers' },
    })
    if (data.portalPending !== undefined)
      sections.push({
        title: 'How many member requests are pending?',
        answer: data.portalPending + ' member portal requests await review.',
        evidence:
          'Current queue for registrations, profile updates, lost cards and pastoral contact. Attendance corrections have a separate queue.',
        action: { page: 'Activity log', label: 'Review pending requests' },
      })
  }
  const normalize = (value: string) => value.toLowerCase().trim().replace(/\?$/, '').replace(/\s+/g, ' ')
  function answer(text: string) {
    const exact = sections.find((s) => normalize(s.title) === normalize(text))
    if (exact) return exact
    const q = interpretQuestion(text)
    return q && explain(q)
  }
  return {
    sections,
    answer,
    download: [
      'Leadership summary · ' + date(now),
      'Scope · ' + scope + ' · confirmed attendance through ' + date(through),
      '',
      ...sections.flatMap((s) => [s.title, s.answer, s.evidence, '']),
    ].join('\n'),
  }
}
