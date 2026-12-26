import type { LeadershipReport, ReportPeriod, SavedReport } from '../../shared/leadership'
import { displayDate, pct } from './analytics'

export function reportRange({ start, end }: ReportPeriod) {
  return displayDate(start, start.slice(0, 4) !== end.slice(0, 4)) + ' – ' + displayDate(end, true)
}
export function reportTitle({ kind }: ReportPeriod) {
  return (kind === 'weekly' ? 'Weekly' : 'Monthly') + ' leadership report'
}
export function generatedAt(saved: SavedReport) {
  return (
    new Date(saved.generatedAt).toLocaleString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Africa/Lagos',
    }) +
    ' WAT · Version ' +
    saved.version
  )
}
function comparison({ current, prior, previous }: LeadershipReport) {
  if (!current.scheduled) return 'No services were scheduled for this period.'
  if (!current.recorded) return 'No confirmed check-ins are available for the scheduled services.'
  if (!prior.recorded)
    return 'No recorded services in the previous period. A comparison needs attendance in both periods.'
  const baseline = ' in the previous period (' + reportRange(previous) + ').'
  if (current.scheduled !== current.recorded || prior.scheduled !== prior.recorded)
    return (
      'Some services have no check-ins. Treat the totals as incomplete. There were ' +
      prior.checkIns +
      ' check-ins' +
      baseline
    )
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
  const actions: string[] = []
  if (!current.recorded || current.scheduled > current.recorded)
    actions.push(
      'Check the service schedule and reconcile offline stations before interpreting attendance.',
    )
  else if (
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
  const summary = comparison(report)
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
    { title: 'Sunday participation', detail: engagement, note: dateHint },
    {
      title: '30-day returns',
      detail:
        'New members · ' +
        returns(retention.members) +
        '\nFirst-time visitors · ' +
        returns(retention.visitors),
      note:
        'Full windows through ' +
        displayDate(report.period.end, true) +
        ' · ' +
        (retention.members.pending + retention.visitors.pending) +
        ' still open',
    },
    {
      title: 'Follow-up at publication',
      detail: followUp,
      note: 'All assignments as of ' + displayDate(care.asOf, true),
    },
  ]
  const metrics = [
    {
      title: 'Check-ins',
      value: current.recorded ? current.checkIns : '—',
      note: current.recorded + ' of ' + current.scheduled + ' services recorded',
    },
    {
      title: 'Distinct people',
      value: current.recorded ? current.distinct : '—',
      note: 'Includes visitors',
    },
    {
      title: 'Member reach',
      value: current.recorded ? pct(current.reached, current.eligible) : '—',
      note: current.reached + ' of ' + current.eligible + ' eligible members',
    },
    {
      title: 'New registrations',
      value: current.newMembers + current.newVisitors,
      note: current.newMembers + ' new members · ' + current.newVisitors + ' first-time visitors',
    },
  ]
  const footnote =
    'Figures use confirmed check-ins and membership status at publication. Returns count a later visit within 30 days of joining or a first recorded visit. Review patterns in context.'
  return { summary, metrics, observations, actions: actions.slice(0, 3), footnote }
}

export function reportText(saved: SavedReport, church: string) {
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
