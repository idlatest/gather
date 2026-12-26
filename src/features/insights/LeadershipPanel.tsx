import { useEffect, useState } from 'react'
import { CalendarClock, Download, Printer, RefreshCw } from 'lucide-react'
import type { SavedReport } from '../../../shared/leadership'
import { Button, Dialog, Empty, useChurch } from '../../components/common'
import { api, message } from '../../lib/api'
import { download, today } from '../../lib/analytics'
import { generatedAt, reportDetails, reportRange, reportText, reportTitle } from '../../lib/report-text'

function Document({ saved }: { saved: SavedReport }) {
  const { church, go } = useChurch()
  const { report } = saved
  const { current, period } = report
  const { summary, metrics, observations, actions, footnote } = reportDetails(report)
  return (
    <article className="surface leadership-paper" aria-label={reportTitle(period)}>
      <header>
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
            <h3>{m.title}</h3>
            <strong>{m.value}</strong>
            <small>{m.note}</small>
          </div>
        ))}
      </div>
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

export function LeadershipPanel() {
  const { admin, manageCare, church, notify, station } = useChurch()
  const [reports, setReports] = useState<SavedReport[]>()
  const [selected, setSelected] = useState('')
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [refresh, setRefresh] = useState<SavedReport>()
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState('')
  const day = today()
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
  if (error)
    return (
      <div className="callout warning" role="alert">
        {error}
        <Button size="sm" variant="outline" onClick={() => setRetry((n) => n + 1)}>
          Retry
        </Button>
      </div>
    )
  if (!reports) return <p role="status">Opening leadership reports…</p>
  const active = reports.find((r) => r.id === selected) ?? reports[0]
  if (!active) return <Empty>No completed reporting periods yet.</Empty>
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
          <select
            className="grow-select"
            aria-label="Saved leadership report"
            value={active.id}
            onChange={(e) => setSelected(e.target.value)}
          >
            {reports.map((saved) => (
              <option value={saved.id} key={saved.id}>
                {saved.report.period.kind === 'weekly' ? 'Weekly' : 'Monthly'} ·{' '}
                {reportRange(saved.report.period)}
              </option>
            ))}
          </select>
          {admin && (
            <Button
              variant="outline"
              onClick={() => {
                setRefresh(active)
                setFailure('')
              }}
            >
              <RefreshCw />
              Regenerate
            </Button>
          )}
          <Button
            variant="outline"
            onClick={() =>
              download(
                'leadership-' + active.id + '-v' + active.version + '.txt',
                reportText(active, church),
                'text/plain;charset=utf-8',
              )
            }
          >
            <Download />
            Download report
          </Button>
          <Button onClick={() => window.print()}>
            <Printer />
            Print or save PDF
          </Button>
        </div>
        <div className="paper-schedule">
          <CalendarClock size={17} />
          <span>
            Gather saves a report after each week and month ends in Lagos.{' '}
            {admin
              ? 'Regenerate after late uploads or corrections.'
              : 'Ask an administrator to regenerate it after late uploads or corrections.'}
          </span>
        </div>
      </section>
      <Document saved={active} />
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
