import { printReport, useReportExport } from './useReportExport'
import { useEffect, useState } from 'react'
import { CalendarClock, Download, Printer, RefreshCw, Users } from 'lucide-react'
import {
  leadershipDateError,
  type GeneratedReport,
  type ReportDocument,
  type SavedReport,
} from '../../../shared/leadership'
import { Button, Dialog, Empty, useChurch } from '../../components/common'
import { api, message } from '../../lib/api'
import { leadershipPeople } from '../../lib/leadership-people'
import { ReportPeople } from './ReportPeople'
import { dayOffset, download, today } from '../../lib/analytics'
import {
  generatedAt,
  reportDetails,
  reportFilename,
  reportRange,
  reportText,
  reportTitle,
} from '../../lib/report-text'

function Document({ saved }: { saved: ReportDocument }) {
  const { church, go, station, stats, data } = useChurch()
  const { report } = saved
  const { current, period } = report
  const lists = leadershipPeople(station.data!, stats.confirmedByEvent, report)
  const { summary, metrics, observations, actions, footnote } = reportDetails(report)
  return (
    <article className="surface leadership-paper" aria-label={reportTitle(period)}>
      <header style={{ borderColor: data.branding?.accent }}>
        {data.branding?.logo && <img src={data.branding.logo} alt="" width={48} height={48} />}
        <div>
          <p>{church}</p>
          <h2>{reportTitle(period)}</h2>
          <span>{reportRange(period)}</span>
        </div>
        <small>Generated {generatedAt(saved)}</small>
      </header>
      <div className="paper-metrics">
        {metrics.map((m) => (
          <div key={m.title}>
            <h3>
              {lists && m.value !== '—' && m.value !== 0 ? (
                <ReportPeople
                  title={m.title}
                  label={[m.title, m.value, m.note].join(' ')}
                  context={
                    reportRange(period) + ' · ' + m.value + ' ' + m.title.toLowerCase() + ' · ' + m.note
                  }
                  people={lists[m.key]}
                  initial={m.key === 'reach' ? 'Attended' : undefined}
                >
                  {m.title}
                </ReportPeople>
              ) : (
                m.title
              )}
            </h3>
            <strong>{m.value}</strong>
            <small>{m.note}</small>
          </div>
        ))}
      </div>
      {period.kind === 'custom' && !lists && (
        <p className="callout warning actions" role="status">
          The workspace and report totals differ. Sync and apply the dates again to view people.
        </p>
      )}
      <section className="paper-section">
        <h3>Attendance comparison</h3>
        <p>{summary}</p>
        {current.byType.length > 0 && (
          <ul className="paper-bars">
            {current.byType.map((row) => (
              <li key={row.type}>
                <span>{row.type}</span>
                <span className="paper-track" aria-hidden>
                  <i style={{ width: (100 * row.checkIns) / Math.max(1, current.checkIns) + '%' }} />
                </span>
                <span>
                  {row.recorded} of {row.scheduled} recorded
                </span>
                <b>{row.checkIns} check-ins</b>
              </li>
            ))}
          </ul>
        )}
      </section>
      <div className="paper-observations">
        {observations.map((item) => (
          <div key={item.title}>
            <h3>{item.title}</h3>
            <p>{item.detail}</p>
            <small>{item.note}</small>
          </div>
        ))}
      </div>
      <section className="paper-next">
        <h3>Suggested actions</h3>
        <ol>
          {actions.map((action) => (
            <li key={action}>{action}</li>
          ))}
        </ol>
        <div className="actions">
          <Button variant="link" size="sm" onClick={() => go('Reports', 'engagement')}>
            Review participation
          </Button>
          <Button variant="link" size="sm" onClick={() => go('Follow-up')}>
            Open follow-up queue
          </Button>
        </div>
      </section>
      <p className="paper-footnote">{footnote}</p>
    </article>
  )
}

function ReportActions({ saved }: { saved: ReportDocument }) {
  const { church } = useChurch()
  const filename = reportFilename(saved)
  const { busy, run } = useReportExport('Leadership', saved)
  async function excel(current: () => boolean) {
    const { serviceWorkbook } = await import('../../lib/service-workbook')
    const { report } = saved
    const { metrics, summary, observations, actions, footnote } = reportDetails(report)
    const file = await serviceWorkbook([
      {
        name: 'Summary',
        rows: [
          [church, reportTitle(report.period), reportRange(report.period)],
          ['Generated', generatedAt(saved), ''],
          ...metrics.map((m) => [m.title, m.value, m.note]),
          ['Comparison', summary, reportRange(report.previous)],
          ...observations.map((o) => [o.title, o.detail, o.note]),
          ...actions.map((action) => ['Suggested action', action, '']),
          ['Notes', footnote, ''],
        ],
      },
      {
        name: 'Services',
        rows: [
          ['Period', 'Service type', 'Scheduled', 'Recorded', 'Check-ins'],
          ...[report.current, report.prior].flatMap((part, i) =>
            part.byType.map((row) => [
              i ? 'Previous' : 'Current',
              row.type,
              row.scheduled,
              row.recorded,
              row.checkIns,
            ]),
          ),
        ],
      },
    ])
    if (current()) download(filename + '.xlsx', file)
  }
  return (
    <>
      <Button
        variant="outline"
        disabled={busy}
        onClick={() =>
          void run('Text', 1, () =>
            download(filename + '.txt', reportText(saved, church), 'text/plain;charset=utf-8'),
          )
        }
      >
        <Download />
        Download report
      </Button>
      <Button variant="outline" disabled={busy} onClick={() => void run('Excel', 1, excel)}>
        <Download />
        Export Excel
      </Button>
      <Button disabled={busy} onClick={() => void run('Print', 1, () => printReport(filename))}>
        <Printer />
        Print or save PDF
      </Button>
    </>
  )
}

type RangeResult = { loading?: boolean; error?: string; report?: GeneratedReport }

export function LeadershipPanel() {
  const { admin, manageCare, notify, station } = useChurch()
  const [reports, setReports] = useState<SavedReport[]>()
  const [selected, setSelected] = useState('')
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [refresh, setRefresh] = useState<SavedReport>()
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState('')
  const day = today()
  const [custom, setCustom] = useState(false)
  const [dates, setDates] = useState(() => ({ start: dayOffset(day, -30), end: dayOffset(day, -1) }))
  const [range, setRange] = useState<RangeResult>({})
  useEffect(() => {
    if (!manageCare) return
    let alive = true
    setError('')
    api<{ reports: SavedReport[] }>('reports/leadership')
      .then((result) => {
        if (alive) setReports(result.reports)
      })
      .catch((error) => {
        if (alive) setError(message(error))
      })
    return () => {
      alive = false
    }
  }, [manageCare, retry, day])
  if (!manageCare) return null
  const archived = !error && reports ? (reports.find((r) => r.id === selected) ?? reports[0]) : undefined
  const active = custom ? range.report : archived
  const invalid = leadershipDateError(dates, day)
  async function applyDates(selection = dates) {
    if (range.loading || leadershipDateError(selection, day)) return
    setDates(selection)
    setCustom(true)
    setRange({ loading: true })
    try {
      const report = await api<GeneratedReport>(
        'reports/leadership/range?' + new URLSearchParams(selection),
      )
      setRange({ report })
    } catch (error) {
      setRange({ error: message(error) })
    }
  }
  async function regenerate(report: SavedReport) {
    if (saving) return
    setSaving(true)
    try {
      const next = await api<SavedReport>('reports/leadership/regenerate', {
        id: report.id,
        version: report.version,
      })
      setReports((list) => list?.map((r) => (r.id === next.id ? next : r)))
      setRefresh(undefined)
      notify('Leadership report updated')
      void station.reload()
    } catch (error) {
      setFailure(message(error))
      setRetry((n) => n + 1)
    } finally {
      setSaving(false)
    }
  }
  return (
    <>
      <section className="surface leadership-tools">
        <div className="toolbar">
          <div className="tabs" role="group" aria-label="Leadership report period">
            <button aria-pressed={!custom} onClick={() => setCustom(false)}>
              Saved reports
            </button>
            <button aria-pressed={custom} onClick={() => setCustom(true)}>
              Date range
            </button>
          </div>
          {active && <ReportActions saved={active} />}
        </div>
        {custom ? (
          <form
            className="toolbar leadership-dates"
            onSubmit={(event) => {
              event.preventDefault()
              void applyDates()
            }}
          >
            {(['start', 'end'] as const).map((key) => (
              <label key={key} className="inline-label">
                {key === 'start' ? 'Start date' : 'End date'}
                <input
                  type="date"
                  required
                  disabled={range.loading}
                  max={day}
                  value={dates[key]}
                  onChange={(event) => {
                    setDates({ ...dates, [key]: event.target.value })
                    setRange({})
                  }}
                />
              </label>
            ))}
            <Button type="submit" disabled={range.loading || !!invalid}>
              {range.loading ? 'Calculating…' : 'Apply dates'}
            </Button>
            {(invalid || range.error) && (
              <p role="alert" className="callout warning">
                {invalid || range.error}
              </p>
            )}
          </form>
        ) : error ? (
          <div className="callout warning" role="alert">
            {error}
            <Button size="sm" variant="outline" onClick={() => setRetry((n) => n + 1)}>
              Retry
            </Button>
          </div>
        ) : !reports ? (
          <p role="status">Opening leadership reports…</p>
        ) : !archived ? (
          <Empty>No completed reporting periods yet.</Empty>
        ) : (
          <div className="toolbar">
            <select
              className="grow-select"
              aria-label="Saved leadership report"
              value={archived.id}
              onChange={(e) => setSelected(e.target.value)}
            >
              {reports.map((saved) => (
                <option value={saved.id} key={saved.id}>
                  {saved.report.period.kind === 'weekly' ? 'Weekly' : 'Monthly'} ·{' '}
                  {reportRange(saved.report.period)}
                </option>
              ))}
            </select>
            <Button
              variant="outline"
              disabled={range.loading}
              onClick={() => {
                const { start, end } = archived.report.period
                void applyDates({ start, end })
              }}
            >
              <Users />
              View people for these dates
            </Button>
            {admin && (
              <Button
                variant="outline"
                onClick={() => {
                  setRefresh(archived)
                  setFailure('')
                }}
              >
                <RefreshCw />
                Regenerate
              </Button>
            )}
          </div>
        )}
        <div className="paper-schedule">
          <CalendarClock size={17} />
          {custom ? (
            <span>
              Both dates are included in Lagos time. Compare with the previous equal number of days.
              Select a figure with an arrow to view people. Custom reports are not archived.
            </span>
          ) : (
            <span>
              Gather saves weekly and monthly totals. Viewing people uses live records for the same
              dates, so late uploads can change the numbers.{' '}
              {admin
                ? 'Regenerate after late uploads or corrections.'
                : 'Ask an administrator to regenerate it after late uploads or corrections.'}
            </span>
          )}
        </div>
      </section>
      {active && <Document saved={active} />}
      {refresh && (
        <Dialog
          title="Regenerate report"
          onClose={() => {
            if (!saving) setRefresh(undefined)
          }}
        >
          <div className="stack">
            <strong>
              {reportTitle(refresh.report.period)} · {reportRange(refresh.report.period)}
            </strong>
            <p>
              Check that all stations have synced. This creates a new version with the latest confirmed
              attendance, current membership status and follow-up totals. Version {refresh.version} stays
              in the archive.
            </p>
            {failure && (
              <p className="callout warning" role="alert">
                {failure}
              </p>
            )}
            <div className="actions">
              <Button disabled={saving || !!failure} onClick={() => void regenerate(refresh)}>
                {saving ? 'Saving…' : 'Save new version'}
              </Button>
              <Button disabled={saving} variant="outline" onClick={() => setRefresh(undefined)}>
                {failure ? 'Close' : 'Cancel'}
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  )
}
