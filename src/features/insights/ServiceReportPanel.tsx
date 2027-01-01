import { useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { ReportPeople } from './ReportPeople'
import { printReport, useReportExport } from './useReportExport'
import { ArrowDownRight, Download, FileSpreadsheet, Printer, RefreshCw } from 'lucide-react'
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

function Register({
  rows,
  leader,
  printing,
}: {
  rows: RegisterEntry[]
  leader: boolean
  printing?: boolean
}) {
  const { station, open } = useChurch()
  function viewProfile(number: string) {
    const member = station.data?.members.find((m) => m.publicId === number)
    if (member) open({ type: 'member', member })
  }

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
                {printing || !entry.number ? (
                  <b>{entry.name}</b>
                ) : (
                  <button
                    type="button"
                    className="register-profile"
                    aria-label={'View profile for ' + entry.name + ' · ' + entry.number}
                    onClick={() => viewProfile(entry.number)}
                  >
                    {entry.name}
                  </button>
                )}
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
  const { church, data } = useChurch()
  const { service, rows, breakdowns, leader, plan } = report
  const [filter, setFilter] = useState(initialFilter)
  const revision = useMemo(() => [report, filter, church], [report, filter, church])
  const { saving, run } = useReportExport('Service attendance', revision)
  const registerHeading = useRef<HTMLHeadingElement>(null)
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
  const metrics = [
    ['Total present', report.total, 'attendees'],
    ['Members present', report.members, 'present'],
    ['Visitors', report.visitors, 'visitors'],
    [report.missing, report.absent, 'absent'],
  ] as const

  function registerLink(label: string, count: number | null, status: string, group?: string) {
    if (!count || printing || summaryOnly || (group && group !== 'Zone' && group !== 'Committee'))
      return <span>{label}</span>
    const view = () => {
      setFilter({
        ...initialFilter,
        status,
        zone: group === 'Zone' ? label : '',
        committee: group === 'Committee' ? label : '',
      })
      registerHeading.current?.focus({ preventScroll: true })
      window.requestAnimationFrame?.(() => registerHeading.current?.scrollIntoView?.({ block: 'start' }))
    }
    return (
      <button
        type="button"
        className="register-link"
        aria-label={[group, label, count, 'View in attendance register'].filter(Boolean).join(' · ')}
        onClick={view}
      >
        {label}
        <ArrowDownRight size={15} aria-hidden />
      </button>
    )
  }

  function exportFile(format: 'CSV' | 'Excel' | 'Print') {
    return run(format, filtered.length, async (current) => {
      if (format === 'Print') return printReport(filename)
      const sheets = serviceSheets(report, church, filter)
      if (format === 'CSV')
        return download(filename + '.csv', '\uFEFF' + sheets.map((s) => csv(s.rows)).join('\r\n\r\n'))
      const { serviceWorkbook } = await import('../../lib/service-workbook')
      const workbook = await serviceWorkbook(sheets)
      if (current()) download(filename + '.xlsx', workbook)
    })
  }
  return (
    <>
      <header className="service-heading">
        <div>
          <p>
            {data.branding?.logo && (
              <img
                alt=""
                src={data.branding.logo}
                width={34}
                height={34}
                style={{ display: 'inline-block', objectFit: 'contain', marginRight: 8 }}
              />
            )}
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
            <Button variant="outline" disabled={!!saving} onClick={() => void exportFile('CSV')}>
              <Download /> Export CSV
            </Button>
            <Button variant="outline" disabled={!!saving} onClick={() => void exportFile('Excel')}>
              <FileSpreadsheet />
              {saving === 'Excel' ? 'Preparing Excel…' : 'Export Excel'}
            </Button>
            <Button disabled={!!saving} onClick={() => void exportFile('Print')}>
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
        {metrics.map(([label, count, status]) => (
          <div key={status}>
            <h3>{registerLink(label, count, status)}</h3>
            <strong>{count ?? '—'}</strong>
            {status === 'attendees' && (
              <small>
                {report.qr} QR · {report.manual} manual
              </small>
            )}
          </div>
        ))}
      </div>
      {plan && (
        <section className="service-plan" aria-label="Attendance target">
          <h3>Attendance target · {plan.goal}</h3>
          {plan.actuals.map(({ label, count, percent, delta }) => (
            <div key={label}>
              <span>{label}</span>
              <span className="paper-track" aria-hidden>
                <i style={{ width: Math.min(100, (count * 100) / plan.goal) + '%' }} />
              </span>
              <strong>
                {count} of {plan.goal} · {percent}
              </strong>
              <span>
                {delta === 0
                  ? 'Target met'
                  : Math.abs(delta) + (delta > 0 ? ' above target' : ' below target')}
              </span>
            </div>
          ))}
        </section>
      )}
      <p className="service-notes">
        {!!report.total && !printing && (
          <b>
            {summaryOnly
              ? 'Change Register status from Summary only to view names.'
              : 'Select a count with an arrow to replace the register filters and see who is included.'}{' '}
          </b>
        )}
        {report.notes.join(' ')}
      </p>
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
                      {registerLink(label, count, 'attendees', title)}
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
        <h3 tabIndex={-1} ref={registerHeading}>
          {summaryOnly ? 'Summary only' : 'Attendance register'}
        </h3>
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
            <ReportPeople
              title="Selected service register"
              label="Select people from this register"
              context={service.name + ' · ' + displayDate(service.date, true) + ' · ' + scope}
              disabled={!filtered.length}
              people={() => {
                const members = new Map(
                  data.members.filter((m) => m.publicId).map((m) => [m.publicId, m]),
                )
                return filtered.flatMap((row) => {
                  const member = members.get(row.number)
                  return member
                    ? [
                        {
                          member,
                          category: row.status,
                          detail: [row.time, row.method].filter(Boolean).join(' · '),
                        },
                      ]
                    : []
                })
              }}
            >
              Select people
            </ReportPeople>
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
              <Register rows={filtered} leader={leader} printing />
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
