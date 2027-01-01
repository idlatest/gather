import { useReportExport } from './useReportExport'
import { useMemo, useState } from 'react'
import { FileDown, Users, UserRoundPlus } from 'lucide-react'
import { retention, type RetentionTotals, type RetentionWindow } from '../../../shared/retention'
import type { Bootstrap } from '../../../shared/types'
import { Button, Paginated, PanelTitle } from '../../components/common'
import { csv, displayDate, download, pct } from '../../lib/analytics'
import { retentionPeople } from '../../lib/participation'
import { ReportPeople } from './ReportPeople'

const groups = { members: 'New members', visitors: 'First-time visitors' }
type Group = keyof typeof groups
const months = new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })

type WindowProps = { data: Bootstrap; through: string; days: RetentionWindow }
function returnContext(through: string, days: RetentionWindow) {
  return days + '-day return window · Through ' + displayDate(through, true)
}
function ReturnRate({
  group,
  totals,
  days,
  data,
  through,
}: WindowProps & { group: Group; totals: RetentionTotals }) {
  const { total, retained, pending, uncovered, unanchored } = totals
  const Icon = group === 'members' ? Users : UserRoundPlus
  const anchor = group === 'members' ? 'joining' : 'the first recorded visit'
  return (
    <article className={'return-rate ' + group}>
      <h3>
        <Icon size={18} />
        <ReportPeople
          title={groups[group]}
          label={groups[group] + ' · ' + retained + ' of ' + total + ' returned'}
          context={returnContext(through, days)}
          people={() => retentionPeople(data, through, days, group)}
          disabled={!(total + pending + uncovered + unanchored)}
        >
          {groups[group]}
        </ReportPeople>
      </h3>
      <div>
        <b>{pct(retained, total)}</b>
        <span>
          {total
            ? retained + ' of ' + total + ' attended within ' + days + ' days of ' + anchor
            : 'No complete windows with attendance data yet.'}
        </span>
      </div>
      <small>
        {pending} still in the return window · {uncovered} without service records
      </small>
      {unanchored > 0 && <small>{unanchored} without a recorded first visit</small>}
    </article>
  )
}

function exportReport(
  report: ReturnType<typeof retention>,
  through: string,
  days: RetentionWindow,
  scope: string,
) {
  const summary = (month: string, group: Group, row: RetentionTotals) => [
    groups[group],
    month,
    row.retained,
    row.total,
    pct(row.retained, row.total),
    row.pending,
    row.uncovered,
    row.unanchored,
  ]
  const rows = [
    ['Through (WAT)', through],
    ['Return window in days', days],
    ['Scope', scope],
    ['New members', 'Grouped by registration month'],
    ['First-time visitors', 'Grouped by first recorded visit month'],
    [
      'Grouping',
      'Converted visitors can appear once in each group. Do not add the two groups together.',
    ],
    ['Observed', 'Full window with at least one recorded service day after the start date'],
    [],
    [
      'Group',
      'Start month',
      'Returned',
      'Observed',
      'Rate',
      'Pending',
      'Missing service records',
      'Missing first visit',
    ],
    summary('All months', 'members', report.members),
    summary('All months', 'visitors', report.visitors),
    ...report.cohorts.flatMap((row) => [
      summary(row.month, 'members', row.members),
      summary(row.month, 'visitors', row.visitors),
    ]),
  ]
  download('retention-' + days + '-days-' + through + '.csv', csv(rows))
}

export function RetentionPanel({ data, through }: { data: Bootstrap; through: string }) {
  const [days, setDays] = useState<RetentionWindow>(30)
  const [group, setGroup] = useState<Group>('members')
  const allowed = ['system', 'admin', 'pastor', 'leader'].includes(data.user.role)
  const report = useMemo(
    () => (allowed ? retention(data, through, days) : null),
    [data, through, days, allowed],
  )
  const { busy, run } = useReportExport('Retention', report)
  if (!report) return null
  const scope = data.user.role === 'leader' ? 'Assigned unit only' : 'Church-wide'
  const cohorts = report.cohorts.filter(
    (row) => row[group].total + row[group].pending + row[group].uncovered > 0,
  )
  const missing = report.members.uncovered + report.visitors.uncovered
  return (
    <>
      <section className="surface retention-panel" aria-label="Return visits">
        <div className="toolbar">
          <div>
            <h2>Return visits</h2>
            <small>
              {scope} · Confirmed through {displayDate(through, true)} WAT
            </small>
          </div>
          <label>
            Return window
            <select value={days} onChange={(e) => setDays(+e.target.value as RetentionWindow)}>
              {[30, 60, 90].map((value) => (
                <option key={value} value={value}>
                  {value} days
                </option>
              ))}
            </select>
          </label>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() =>
              void run('CSV', report.cohorts.length * 2 + 2, () =>
                exportReport(report, through, days, scope),
              )
            }
          >
            <FileDown />
            Export retention CSV
          </Button>
        </div>
        <div className="return-rates" aria-live="polite">
          <ReturnRate
            group="members"
            totals={report.members}
            days={days}
            data={data}
            through={through}
          />
          <ReturnRate
            group="visitors"
            totals={report.visitors}
            days={days}
            data={data}
            through={through}
          />
        </div>
        <div className="return-notes">
          <p>
            Each person counts once per group. A return requires a check-in on a later date. Rates
            include only complete windows with at least one recorded service day after the start date.
          </p>
          {missing > 0 && (
            <p>
              <b>Check attendance coverage.</b> Some windows lack service records. Reconcile pending
              scans before comparing months.
            </p>
          )}
          {report.visitors.unanchored > 0 && (
            <p>
              Check whether visitor registrations have a matching first check-in. A registration alone
              does not establish a visit.
            </p>
          )}
        </div>
      </section>
      <section className="surface retention-panel" aria-label="Monthly return rates">
        <PanelTitle title="Returns by month">
          <div className="tabs" role="group" aria-label="Compare groups">
            {(['members', 'visitors'] as const).map((key) => (
              <button key={key} aria-pressed={group === key} onClick={() => setGroup(key)}>
                {groups[key]}
              </button>
            ))}
          </div>
        </PanelTitle>
        <p className="return-caption">
          {group === 'members' ? 'Grouped by joining month' : 'Grouped by month of first recorded visit'}{' '}
          · {days}-day return window
        </p>
        <Paginated
          key={group}
          items={cohorts}
          limit={8}
          empty={
            group === 'members'
              ? 'No new member registrations through this date.'
              : 'No first visits recorded through this date.'
          }
          render={(items) => (
            <ul className={'return-months ' + group}>
              {items.map((row) => {
                const { total, retained, pending, uncovered } = row[group]
                const month = months.format(new Date(row.month + '-01T00:00:00Z'))
                return (
                  <li key={row.month}>
                    <ReportPeople
                      title={groups[group] + ' · ' + month}
                      label={
                        month + ' · ' + groups[group] + ' · ' + retained + ' of ' + total + ' returned'
                      }
                      context={returnContext(through, days)}
                      people={() => retentionPeople(data, through, days, group, { month: row.month })}
                    >
                      <time dateTime={row.month}>{month}</time>
                    </ReportPeople>
                    <span className="return-bar" aria-hidden="true">
                      {total > 0 && <i style={{ width: (retained / total) * 100 + '%' }} />}
                    </span>
                    <b>{pct(retained, total)}</b>
                    <div>
                      {total ? retained + ' of ' + total + ' returned' : 'No complete data'}
                      {(pending > 0 || uncovered > 0) && (
                        <small>
                          {pending} pending · {uncovered} without records
                        </small>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        />
        <div className="return-notes">
          <p>
            A first-time visitor who joins can appear in both groups if the original registration is on
            file. Leave and transfers preserve past participation.
          </p>
          {data.user.role === 'leader' && (
            <p>
              Only records visible to your unit are counted. Attendance outside that scope may change the
              church-wide result.
            </p>
          )}
        </div>
      </section>
    </>
  )
}
