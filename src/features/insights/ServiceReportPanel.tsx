import { useEffect, useMemo, useState } from 'react'
import { flushSync } from 'react-dom'
import { Download, FileSpreadsheet, Printer, RefreshCw } from 'lucide-react'
import { Button, Empty, Paginated, SearchBox, useChurch } from '../../components/common'
import { csv, displayDate, download, eventOrder, today } from '../../lib/analytics'
import { ServiceCharts } from './ReportCharts'
import {
  canReport,
  filterRegister,
  initialFilter,
  registerOptions,
  registerScope,
  serviceReport,
  serviceSheets,
  type RegisterEntry,
  type ServiceReport,
} from '../../lib/service-report'

export default function ServiceReportPanel({ serviceId }: { serviceId?: string }) {
  const { station, go, stats } = useChurch()
  const data = station.data!
  const day = today()
  const services = useMemo(
    () => data.events.filter((s) => s.date <= day).sort(eventOrder),
    [data.events, day],
  )
  const active = serviceId
    ? services.find((s) => encodeURIComponent(s.id) === serviceId)
    : (services.find((s) => stats.confirmedByEvent.has(s.id)) ?? services[0])
  const report = useMemo(
    () => active && serviceReport(data, active.id, station.pending, day),
    [data, active, station.pending, day],
  )
  if (!canReport(data)) return null
  if (!services.length) return <Empty>No services scheduled for today or earlier.</Empty>
  return (
    <section className="surface service-report" aria-label="Service attendance report">
      <div className="toolbar service-tools">
        <select
          className="grow-select"
          aria-label="Report service"
          value={active?.id ?? ''}
          onChange={(e) => go('Reports', 'service/' + encodeURIComponent(e.target.value))}
        >
          {!active && <option value="">Choose a service</option>}
          {services.map((s) => (
            <option key={s.id} value={s.id}>
              {[s.name, s.unit, displayDate(s.date, true), s.time + ' WAT'].filter(Boolean).join(' · ')}
            </option>
          ))}
        </select>
        <Button variant="outline" disabled={station.busy} onClick={() => void station.sync(true)}>
          <RefreshCw className={station.busy ? 'spin' : ''} /> Refresh report
        </Button>
      </div>
      {report ? (
        <ServiceDocument key={report.service.id} report={report} />
      ) : (
        <Empty>This service is unavailable. Choose another service.</Empty>
      )}
    </section>
  )
}

// Build the full register only for printing, including the browser's own print shortcut.
function usePrinting() {
  const [printing, setPrinting] = useState(false)
  useEffect(() => {
    const media = window.matchMedia?.('print')
    const before = () => flushSync(() => setPrinting(true))
    const after = () => setPrinting(false)
    const changed = () => setPrinting(media.matches)
    if (media?.matches) setPrinting(true)
    media?.addEventListener('change', changed)
    window.addEventListener('beforeprint', before)
    window.addEventListener('afterprint', after)
    return () => {
      media?.removeEventListener('change', changed)
      window.removeEventListener('beforeprint', before)
      window.removeEventListener('afterprint', after)
    }
  }, [])
  return printing
}

function Register({ rows, leader }: { rows: RegisterEntry[]; leader: boolean }) {
  return (
    <div className="scroll-table">
      <table aria-label="Attendance register">
        <thead>
          <tr>
            <th>Name and number</th>
            {!leader && (
              <>
                <th>Zone</th>
                <th>Committee</th>
              </>
            )}
            <th>Status</th>
            <th>Check-in (WAT)</th>
            <th>Method</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((entry, index) => (
            <tr key={entry.number || index}>
              <td>
                <b>{entry.name}</b>
                <small>{entry.number}</small>
              </td>
              {!leader && (
                <>
                  <td>{entry.zone}</td>
                  <td>{entry.committees.join(', ')}</td>
                </>
              )}
              <td>
                <span className={'badge ' + (entry.method ? 'green' : 'amber')}>{entry.status}</span>
              </td>
              <td>{entry.time || '—'}</td>
              <td>{entry.method || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function ServiceDocument({ report }: { report: ServiceReport }) {
  const { church, notify } = useChurch()
  const { service, rows, breakdowns, leader } = report
  const [filter, setFilter] = useState(initialFilter)
  const [saving, setSaving] = useState(false)
  const printing = usePrinting()
  const summaryOnly = filter.status === 'summary'
  const filtered = useMemo(() => filterRegister(rows, filter), [rows, filter])
  const zones = useMemo(() => [...new Set(rows.map((r) => r.zone))].sort(), [rows])
  const committees = useMemo(() => [...new Set(rows.flatMap((r) => r.committees))].sort(), [rows])
  const filename =
    'attendance-' +
    service.date +
    '-' +
    service.time.replace(':', '') +
    '-' +
    service.name
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .slice(0, 60)
      .toLowerCase() +
    '-' +
    filter.status
  const scope = registerScope(report, filter)

  function exportCsv() {
    const sections = serviceSheets(report, church, filter).map((s) => csv(s.rows))
    download(filename + '.csv', '\uFEFF' + sections.join('\r\n\r\n'))
  }
  async function exportWorkbook() {
    setSaving(true)
    try {
      const { serviceWorkbook } = await import('../../lib/service-workbook')
      download(filename + '.xlsx', await serviceWorkbook(serviceSheets(report, church, filter)))
    } catch {
      notify('Unable to prepare Excel file. Try exporting CSV.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <header className="service-heading">
        <div>
          <p>
            {church} · {report.scope}
          </p>
          <h2>{service.name}</h2>
          <span>
            {[displayDate(service.date, true), service.time + ' WAT', service.type, service.unit]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </div>
        <div className="service-exports">
          <div className="actions">
            <Button variant="outline" onClick={exportCsv}>
              <Download /> Export CSV
            </Button>
            <Button variant="outline" disabled={saving} onClick={exportWorkbook}>
              <FileSpreadsheet />
              {saving ? 'Preparing Excel…' : 'Export Excel'}
            </Button>
            <Button onClick={() => window.print()}>
              <Printer /> Print or save PDF
            </Button>
          </div>
          <small>
            {summaryOnly
              ? 'Summary only · No names'
              : filtered.length
                ? 'Includes ' +
                  filtered.length +
                  ' register ' +
                  (filtered.length === 1 ? 'entry' : 'entries') +
                  ' with names'
                : 'No matching register entries'}
          </small>
        </div>
      </header>
      <div className="paper-metrics">
        <div>
          <h3>Total present</h3>
          <strong>{report.total}</strong>
          <small>
            {report.qr} QR · {report.manual} manual
          </small>
        </div>
        <div>
          <h3>Members present</h3>
          <strong>{report.members}</strong>
        </div>
        <div>
          <h3>Visitors</h3>
          <strong>{report.visitors}</strong>
        </div>
        <div>
          <h3>{report.missing}</h3>
          <strong>{report.absent ?? '—'}</strong>
        </div>
      </div>
      <p className="service-notes">{report.notes.join(' ')}</p>
      <ServiceCharts report={report} />
      {!!breakdowns.length && (
        <section className="service-breakdowns">
          <h3>Attendance breakdown</h3>
          <div>
            {breakdowns.map(({ title, counts }) => (
              <section key={title}>
                <h4>{title}</h4>
                <ul>
                  {counts.map(([label, count]) => (
                    <li key={label}>
                      <span>{label}</span>
                      <b>{count}</b>
                      <span className="paper-track" aria-hidden>
                        <i style={{ width: (100 * count) / report.total + '%' }} />
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </section>
      )}
      <div className="register-heading">
        <h3>{summaryOnly ? 'Summary only' : 'Attendance register'}</h3>
        <small aria-live="polite">
          {summaryOnly
            ? 'Member names and numbers are excluded from exports.'
            : scope + ' · ' + filtered.length + ' of ' + rows.length + ' entries'}
        </small>
      </div>
      <div className="toolbar register-tools">
        <select
          aria-label="Register status"
          value={filter.status}
          onChange={(e) => setFilter({ ...filter, status: e.target.value })}
        >
          {Object.entries(registerOptions(report)).map(([key, label]) => (
            <option key={key} value={key} disabled={key === 'absent' && report.absent === null}>
              {label}
            </option>
          ))}
        </select>
        {!summaryOnly && (
          <>
            {!leader && (
              <>
                <select
                  aria-label="Register zone"
                  value={filter.zone}
                  onChange={(e) => setFilter({ ...filter, zone: e.target.value })}
                >
                  <option value="">All zones</option>
                  {zones.map((zone) => (
                    <option key={zone}>{zone}</option>
                  ))}
                </select>
                <select
                  aria-label="Register committee"
                  value={filter.committee}
                  onChange={(e) => setFilter({ ...filter, committee: e.target.value })}
                >
                  <option value="">All committees</option>
                  {committees.map((name) => (
                    <option key={name}>{name}</option>
                  ))}
                </select>
              </>
            )}
            <SearchBox
              value={filter.search}
              onChange={(search) => setFilter({ ...filter, search })}
              placeholder="Search register"
            />
          </>
        )}
        {(filter.status !== 'all' || filter.zone || filter.committee || filter.search) && (
          <Button variant="ghost" size="sm" onClick={() => setFilter(initialFilter)}>
            Reset filters
          </Button>
        )}
      </div>
      {!summaryOnly && (
        <>
          <p className="register-hint">
            Filters apply to the register in every export. The summary covers the whole service within
            your scope.
          </p>
          {printing ? (
            <div className="service-print-register">
              <Register rows={filtered} leader={leader} />
            </div>
          ) : (
            <Paginated
              key={JSON.stringify(filter)}
              limit={15}
              items={filtered}
              empty="No matching register entries."
              render={(items) => <Register rows={items} leader={leader} />}
            />
          )}
        </>
      )}
    </>
  )
}
