import {
  historyThrough,
  type LeadershipReport,
  type ReportDocument,
  type ReportPeriod,
} from '../../shared/leadership'
import { displayDate, pct } from './analytics'

export function reportRange({ start, end }: ReportPeriod) {
  if (start === end) return displayDate(end, true)
  return displayDate(start, start.slice(0, 4) !== end.slice(0, 4)) + ' – ' + displayDate(end, true)
}
export function reportTitle({ kind }: ReportPeriod) {
  return { weekly: 'Weekly', monthly: 'Monthly', custom: 'Custom' }[kind] + ' leadership report'
}
export function reportFilename(saved: ReportDocument) {
  const { start, end } = saved.report.period
  return 'leadership-' + ('id' in saved ? saved.id + '-v' + saved.version : start + '-to-' + end)
}
export function generatedAt(saved: ReportDocument) {
  return (
    new Date(saved.generatedAt).toLocaleString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Africa/Lagos',
    }) +
    ' WAT · ' +
    ('version' in saved ? 'Version ' + saved.version : 'Not archived')
  )
}
function comparison({ current, prior, previous }: LeadershipReport, partial: boolean) {
  if (!current.scheduled) return 'No services were scheduled for this period.'
  if (!current.recorded) return 'No confirmed check-ins are available for the scheduled services.'
  const baseline = ' in the previous period (' + reportRange(previous) + ').'
  if (!prior.recorded)
    return 'No recorded services' + baseline + ' A comparison needs attendance in both periods.'
  if (current.scheduled !== current.recorded || prior.scheduled !== prior.recorded)
    return (
      'Some services have no check-ins. Treat the totals as incomplete. There were ' +
      prior.checkIns +
      ' check-ins' +
      baseline
    )
  if (partial) return 'There were ' + prior.checkIns + ' check-ins' + baseline
  const change = current.checkIns - prior.checkIns
  const trend =
    change === 0
      ? 'Check-ins were unchanged at ' + current.checkIns
      : 'Check-ins ' +
        (change > 0 ? 'rose' : 'fell') +
        ' by ' +
        (Math.abs(change) * 100 < prior.checkIns
          ? 'less than 1%'
          : pct(Math.abs(change), prior.checkIns)) +
        ' from ' +
        prior.checkIns +
        ' to ' +
        current.checkIns
  return (
    trend +
    '. There were ' +
    current.recorded +
    ' recorded services this period and ' +
    prior.recorded +
    baseline
  )
}
export function reportDetails(report: LeadershipReport) {
  const { current, prior, care, engagement: e, retention } = report
  const through = historyThrough(report.period.end, care.asOf)
  const partial = through !== report.period.end
  const actions: string[] = []
  if (!current.recorded || current.scheduled > current.recorded)
    actions.push(
      'Check the service schedule and reconcile offline stations before interpreting attendance.',
    )
  else if (
    !partial &&
    prior.recorded &&
    prior.scheduled === prior.recorded &&
    current.checkIns * prior.recorded < prior.checkIns * current.recorded
  )
    actions.push(
      'Average check-ins per service fell. Compare service types and verify attendance records before drawing conclusions.',
    )
  if (care.awaitingReview)
    actions.push('Have a supervisor review and acknowledge pending escalations in Follow-up.')
  if (care.overdue)
    actions.push(
      'Review overdue follow-ups with the assigned officers and agree on a next contact date.',
    )
  if (e.absent + e.declining)
    actions.push(
      'Check for leave, relocation or changes of service before offering support. Confirm contact permission first.',
    )
  if (retention.visitors.unanchored)
    actions.push('Reconcile first-time visitor registrations with recorded visits.')
  if (!actions.length)
    actions.push('Confirm all stations have synced and review the next service schedule.')
  const returns = (group: typeof retention.members) =>
    group.total
      ? group.retained + ' of ' + group.total + ' (' + pct(group.retained, group.total) + ')'
      : 'No complete windows with data'
  const summary = (partial ? 'Today is still in progress. ' : '') + comparison(report, partial)
  const change = e.comparable
    ? e.declining +
      ' declining and ' +
      e.improving +
      ' improving among ' +
      e.comparable +
      ' members with 18 recorded Sundays.'
    : 'A change comparison needs 18 recorded Sundays since joining.'
  const engagement = e.scored
    ? e.consistent +
      ' of ' +
      e.scored +
      ' eligible members attended at least four of the latest six recorded Sundays. ' +
      e.absent +
      ' had no Sunday visit. ' +
      change
    : 'No eligible member has six recorded Sundays since joining.'
  const dateHint = e.dates.length
    ? 'Latest recorded Sunday · ' + displayDate(e.dates[0], true)
    : 'No Sunday history'
  const followUp =
    care.open +
    ' open · ' +
    care.overdue +
    ' overdue · ' +
    care.completed +
    ' completed' +
    (care.escalated === undefined
      ? ''
      : '\n' + care.escalated + ' escalated · ' + care.awaitingReview + ' awaiting acknowledgement')
  const observations = [
    {
      title: 'Sunday participation',
      detail: engagement,
      note: partial ? 'Through ' + displayDate(through, true) + ' · ' + dateHint : dateHint,
    },
    {
      title: '30-day returns',
      detail:
        'New members · ' +
        returns(retention.members) +
        '\nFirst-time visitors · ' +
        returns(retention.visitors),
      note:
        'Full windows through ' +
        displayDate(through, true) +
        ' · ' +
        (retention.members.pending + retention.visitors.pending) +
        ' still open',
    },
    {
      title: report.period.kind === 'custom' ? 'Current follow-up' : 'Follow-up at publication',
      detail: followUp,
      note: 'All assignments as of ' + displayDate(care.asOf, true),
    },
  ]
  const metrics = [
    {
      key: 'visits' as const,
      title: 'Check-ins',
      value: current.recorded ? current.checkIns : '—',
      note: current.recorded + ' of ' + current.scheduled + ' services recorded',
    },
    {
      key: 'distinct' as const,
      title: 'Distinct people',
      value: current.recorded ? current.distinct : '—',
      note: 'Includes visitors',
    },
    {
      key: 'reach' as const,
      title: 'Member reach',
      value: current.recorded ? pct(current.reached, current.eligible) : '—',
      note: current.reached + ' of ' + current.eligible + ' eligible members',
    },
    {
      key: 'registered' as const,
      title: 'New registrations',
      value: current.newMembers + current.newVisitors,
      note: current.newMembers + ' new members · ' + current.newVisitors + ' first-time visitors',
    },
  ]
  const footnote =
    'Figures use confirmed check-ins and membership status when the report was generated. Returns count a later visit within 30 days of joining or a first recorded visit. Review patterns in context.'
  return { summary, metrics, observations, actions: actions.slice(0, 3), footnote }
}

export function reportText(saved: ReportDocument, church: string) {
  const { report } = saved
  const { summary, metrics, observations, actions, footnote } = reportDetails(report)
  return [
    church,
    reportTitle(report.period),
    reportRange(report.period),
    'Generated ' + generatedAt(saved),
    '',
    summary,
    '',
    ...metrics.map((m) => [m.title, m.value, m.note].join(' · ')),
    '',
    ...report.current.byType.map((t) =>
      [t.type, t.recorded + ' of ' + t.scheduled + ' services recorded', t.checkIns + ' check-ins'].join(
        ' · ',
      ),
    ),
    ...observations.flatMap((item) => ['', item.title, item.detail, item.note]),
    '',
    'Suggested actions',
    ...actions.map((s, i) => i + 1 + '. ' + s),
    '',
    footnote,
  ].join('\n')
}
