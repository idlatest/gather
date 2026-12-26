import { isEnabled } from '../../shared/organization'
import type { OrgSettings } from '../../shared/types'
import type { IntelligenceReport, GroupComparison } from '../../shared/intelligence'
import { displayDate } from './analytics'

export function intelligenceText(report: IntelligenceReport, church: string, settings?: OrgSettings) {
  const { forecast: f, engagement, priorities, history, through } = report
  const date = (d: string) => displayDate(d, true)
  const groups = (title: string, rows: GroupComparison[]) => {
    const groups = report.comparable ? rows.filter((row) => row.eligible >= 5) : []
    return [
      '',
      title,
      ...groups.map(
        (g) => g.name + ' · ' + g.prior + ' → ' + g.recent + ' of ' + g.eligible + ' eligible members',
      ),
      ...(!groups.length ? ['No comparable groups to show.'] : []),
    ]
  }
  return [
    church + ' · Leadership briefing',
    'Church-wide · ' + date(report.today) + ' · Lagos time',
    'Confirmed attendance through ' + date(through) + '. Follow-up counts reflect the current queue.',
    '',
    'Sunday attendance forecast · ' + date(f.date),
    ...(f.estimate === null
      ? ['Estimate unavailable.']
      : [
          f.estimate + ' people · Planning range ' + f.low + '–' + f.high,
          f.method +
            ' · ' +
            f.sampleSize +
            ' Sundays · Mean absolute error ' +
            f.mae +
            ' people over ' +
            f.backtests +
            ' historical forecasts.',
          'Use the range for planning. Actual attendance may fall outside it.',
        ]),
    f.note,
    '',
    'Recommended actions',
    ...priorities.flatMap((p, i) => [i + 1 + '. ' + p.title, p.evidence, p.action, '']),
    'Participation',
    !engagement.scored
      ? 'No members have six recorded Sundays yet.'
      : 'Six recorded Sundays · ' +
        engagement.absent +
        ' absent among ' +
        engagement.scored +
        ' eligible members with sufficient history.',
    !engagement.comparable
      ? 'No members have eighteen recorded Sundays yet.'
      : 'Eighteen recorded Sundays · ' +
        engagement.declining +
        ' declining and ' +
        engagement.improving +
        ' improving among ' +
        engagement.comparable +
        ' eligible members.',
    '',
    'Group comparison · Distinct participants by current membership assignment',
    report.coverageNote,
    'Previous dates · ' + report.priorDates.map(date).join(', '),
    'Recent dates · ' + report.recentDates.map(date).join(', '),
    'Only groups with at least five eligible members are included.',
    ...groups('Committees', report.committees ?? []),
    ...groups('Zones', report.zones ?? []),
    ...(isEnabled(settings, 'fellowship') ? groups('Fellowships', report.fellowships ?? []) : []),
    ...(isEnabled(settings, 'branch') ? groups('Branches', report.branches) : []),
    ...(isEnabled(settings, 'department') ? groups('Departments', report.departments) : []),
    '',
    'Sunday registers · Unique people including visitors',
    ...history.map(
      (row) =>
        date(row.date) +
        ' · ' +
        (row.recorded ? row.total + ' people' : 'No data') +
        ' · ' +
        row.recorded +
        ' of ' +
        row.scheduled +
        ' registers recorded',
    ),
  ].join('\n')
}
