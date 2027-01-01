import { useEffect, useMemo, useState } from 'react'
import { Bookmark, FileSpreadsheet, Printer } from 'lucide-react'
import {
  calendarComparison,
  comparisonError,
  customComparison,
  type Departures,
  type Range,
} from '../../../shared/comparison'
import { Button, useChurch } from '../../components/common'
import { csv, dayOffset, displayDate, download, today } from '../../lib/analytics'
import { api, message } from '../../lib/api'
import { participationRows, periodAttendance } from '../../lib/participation'
import { ReportPeople } from './ReportPeople'
import { printReport, useReportExport } from './useReportExport'
import {
  availableGroups,
  columns,
  compare,
  comparisonSheets,
  defaultView,
  groups,
  movementRows,
  parseViews,
  periods,
  serviceTypes,
  type Column,
  type Comparison,
  type Group,
  type View,
} from './comparison'

const span = (range: Range) => displayDate(range.start, true) + ' – ' + displayDate(range.end, true)
const columnKeys = Object.keys(columns) as Column[]
const caption = (v: View) =>
  [
    v.dates ? span(v.dates) : periods[v.period] + (v.through ? ' through ' + v.through : ''),
    v.type,
    groups[v.dimension],
  ].join(' · ')
const signature = (v: View) => JSON.stringify([caption(v), v.columns])

function SavedViews({
  storageKey,
  allowed,
  view,
  change,
  invalid,
}: {
  storageKey: string
  allowed: Group[]
  view: View
  change: (v: View) => void
  invalid: boolean
}) {
  const { notify } = useChurch()
  const [saved, setSaved] = useState<View[]>(() => {
    try {
      return parseViews(localStorage.getItem(storageKey) ?? '[]', allowed, today())
    } catch {
      return []
    }
  })
  const list = saved.filter((item) => allowed.includes(item.dimension))
  const index = list.findIndex((item) => signature(item) === signature(view))
  function write() {
    const next = index < 0 ? [...list, view] : list.filter((_, i) => i !== index)
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
      setSaved(next)
      notify(index < 0 ? 'Filters and columns saved on this device.' : 'Saved view removed.')
    } catch {
      notify('This browser could not save the report settings.')
    }
  }
  return (
    <>
      <select
        aria-label="Saved comparison views"
        value={index}
        onChange={(e) => {
          const item = list[Number(e.target.value)]
          if (item) change(item)
        }}
      >
        <option value="-1" disabled>
          Saved views on this device ({list.length})
        </option>
        {list.map((item, i) => (
          <option key={i} value={i}>
            {i + 1}. {caption(item)} · {item.columns.map((c) => columns[c]).join(', ')}
          </option>
        ))}
      </select>
      <Button variant="outline" disabled={invalid || (index < 0 && list.length >= 12)} onClick={write}>
        <Bookmark />
        {index >= 0 ? 'Remove saved view' : 'Save view'}
      </Button>
      {list.length >= 12 && <small>Remove a saved view before saving another.</small>}
    </>
  )
}

export default function ComparePanel() {
  const { station } = useChurch()
  const data = station.data!
  const allowed = availableGroups(data)
  const id = JSON.stringify([
    'gather.compare.v1',
    data.workspace?.workspaceId,
    data.user.id,
    data.user.role,
  ])
  if (!allowed.length) return null
  return <ViewControls key={id} allowed={allowed} storageKey={id} />
}

function ViewControls({ allowed, storageKey }: { allowed: Group[]; storageKey: string }) {
  const { station, stats } = useChurch()
  const data = station.data!
  const day = today()
  const [selection, set] = useState<View>(defaultView)
  const view = useMemo(
    () =>
      allowed.includes(selection.dimension) ? selection : { ...selection, dimension: 'zone' as const },
    [selection, allowed],
  )
  const { dates, period, through } = view
  const invalid = dates
    ? comparisonError(dates, day)
    : through !== undefined &&
        (through < '0003-01-01' ||
          through >= day ||
          comparisonError({ start: through, end: through }, day))
      ? 'Choose a completed date before today.'
      : ''
  const report = useMemo(() => {
    if (invalid) return null
    const windows =
      period === 'custom'
        ? customComparison(dates!)
        : calendarComparison(period, through ? dayOffset(through, 1) : day)
    return compare(data, stats.confirmedByEvent, windows, view, day, station.pending.length)
  }, [day, dates, invalid, period, through, view, data, stats.confirmedByEvent, station.pending.length])
  return (
    <>
      <section className="surface compare-tools" aria-label="Comparison controls">
        <div className="toolbar">
          <label>
            Compare
            <select
              value={period}
              onChange={(e) => {
                const next = e.target.value as View['period']
                set({
                  ...view,
                  period: next,
                  through: next === 'custom' ? undefined : through,
                  dates:
                    next === 'custom'
                      ? report
                        ? { start: report.current.start, end: report.current.end }
                        : calendarComparison('monthly', day).current
                      : undefined,
                })
              }}
            >
              {Object.entries(periods).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {!dates && (
            <label>
              Ending by
              <input
                type="date"
                min="0003-01-01"
                max={dayOffset(day, -1)}
                value={through ?? dayOffset(day, -1)}
                onChange={(e) =>
                  set({
                    ...view,
                    through: e.target.value === dayOffset(day, -1) ? undefined : e.target.value,
                  })
                }
              />
            </label>
          )}
          {dates &&
            (['start', 'end'] as const).map((key) => (
              <label key={key}>
                {key === 'start' ? 'Start date' : 'End date'}
                <input
                  type="date"
                  value={dates[key]}
                  max={day}
                  onChange={(e) => set({ ...view, dates: { ...dates, [key]: e.target.value } })}
                />
              </label>
            ))}
          <label>
            Service type
            <select
              value={view.type}
              onChange={(e) => set({ ...view, type: e.target.value as View['type'] })}
            >
              {serviceTypes.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <label>
            Group by
            <select
              value={view.dimension}
              onChange={(e) => set({ ...view, dimension: e.target.value as Group })}
            >
              {allowed.map((g) => (
                <option key={g} value={g}>
                  {groups[g]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="toolbar">
          <SavedViews
            storageKey={storageKey}
            allowed={allowed}
            view={view}
            change={set}
            invalid={!!invalid}
          />
          <details>
            <summary>Group columns ({view.columns.length})</summary>
            <div className="actions">
              {columnKeys.map((c) => (
                <label key={c}>
                  <input
                    type="checkbox"
                    checked={view.columns.includes(c)}
                    disabled={view.columns.includes(c) && view.columns.length === 1}
                    onChange={(e) =>
                      set({
                        ...view,
                        columns: columnKeys.filter((key) =>
                          key === c ? e.target.checked : view.columns.includes(key),
                        ),
                      })
                    }
                  />
                  {columns[c]}
                </label>
              ))}
            </div>
          </details>
        </div>
        <p className="report-range" role={invalid ? 'alert' : undefined}>
          {invalid ||
            (dates
              ? 'Dates are inclusive in WAT. The previous period has the same number of days.'
              : 'Compare the two latest full calendar periods ending by the chosen date in WAT. Weeks start on Monday.')}
        </p>
      </section>
      {report && (
        <ComparisonDocument
          report={report}
          view={view}
          key={report.current.start + report.current.end + report.prior.start}
        />
      )}
    </>
  )
}

function Heatmap({ report, view }: { report: Comparison; view: View }) {
  const { station, stats } = useChurch()
  const { days, start } = report.current
  const data = station.data!
  const [selected, select] = useState('')
  const active =
    days.find((d) => d.date === selected) ??
    days.find((d) => d.recorded) ??
    days.find((d) => d.scheduled)
  const first = (new Date(start).getUTCDay() + 6) % 7
  const peak = Math.max(...days.map((d) => d.checkIns), 1)
  const weeks = Math.ceil((days.length + first) / 7)
  return (
    <section className="heat-chart">
      <h3>Daily check-ins</h3>
      <p>
        Darker green means more check-ins. Outlined dates have incomplete records. Grey dates have no
        scheduled service.
      </p>
      <div className="heat-scroll">
        <div
          className="heat-body"
          style={{ gridTemplateColumns: 'auto repeat(' + weeks + ', minmax(var(--day-size,20px),1fr))' }}
        >
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d, i) => (
            <small key={d} style={{ gridColumn: 1, gridRow: i + 2 }}>
              {d}
            </small>
          ))}
          {Array.from({ length: weeks }, (_, i) => {
            const date = dayOffset(start, Math.max(i * 7 - first, 0))
            const prev = dayOffset(start, Math.max((i - 1) * 7 - first, 0))
            if (i && date.slice(5, 7) === prev.slice(5, 7)) return null
            return (
              <small key={date} style={{ gridColumn: i + 2, gridRow: 1 }}>
                {displayDate(date).split(' ')[1]}
              </small>
            )
          })}
          {days.map((d, i) => {
            const description =
              displayDate(d.date, true) +
              ' · ' +
              d.checkIns +
              ' check-ins · ' +
              d.recorded +
              ' of ' +
              d.scheduled +
              ' services recorded'
            const level = Math.ceil((d.checkIns / peak) * 4)
            return (
              <button
                key={d.date}
                className={'heat-' + level}
                title={description}
                aria-label={description}
                aria-pressed={d.date === active?.date}
                disabled={!d.scheduled}
                data-incomplete={d.recorded < d.scheduled}
                style={{ gridRow: ((i + first) % 7) + 2, gridColumn: Math.floor((i + first) / 7) + 2 }}
                onClick={() => select(d.date)}
              />
            )
          })}
        </div>
      </div>
      {active ? (
        <div className="heat-selection" aria-live="polite">
          <span>
            {displayDate(active.date, true)} · {active.recorded} of {active.scheduled} services recorded
          </span>
          <ReportPeople
            title="Daily attendance"
            label={active.checkIns + ' check-ins on ' + active.date}
            context={displayDate(active.date, true) + ' · ' + view.type}
            disabled={!active.checkIns}
            people={() =>
              participationRows(
                data.members,
                periodAttendance(
                  data.events.filter(
                    (e) =>
                      e.date === active.date && (view.type === 'All services' || view.type === e.type),
                  ),
                  stats.confirmedByEvent,
                ).visits,
              )
            }
          >
            {active.checkIns} check-ins
          </ReportPeople>
        </div>
      ) : (
        <p>No services scheduled for these dates.</p>
      )}
    </section>
  )
}

function Breakdown({ report, view }: { report: Comparison; view: View }) {
  const { current, prior } = report
  const title = groups[view.dimension]
  const maximum = Math.max(1, report.breakdown[0]?.attending ?? 0)
  return (
    <section className="compare-breakdown">
      <h3>Attendance by {title.toLowerCase()}</h3>
      <div className="scroll-table">
        <table>
          <thead>
            <tr>
              <th>{title}</th>
              {view.columns.map((c) => (
                <th key={c}>{columns[c]}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.breakdown.map((row) => (
              <tr key={row.name}>
                <th scope="row">
                  {row.name}
                  {view.columns.includes('attending') && !!row.attending && (
                    <i aria-hidden style={{ width: (100 * row.attending) / maximum + '%' }} />
                  )}
                </th>
                {view.columns.map((c) => {
                  const value = row.values[c]
                  if (c === 'change' || value === '—' || value === 0)
                    return (
                      <td key={c}>
                        {c === 'change' && Number(value) > 0 ? '+' : ''}
                        {value}
                      </td>
                    )
                  const who = () => {
                    if (c === 'eligible' || c === 'reach')
                      return participationRows(
                        row.people.filter((m) => report.eligible.has(m.id)),
                        current.visits,
                        true,
                      )
                    const people =
                      c === 'repeat' ? row.people.filter((m) => prior.visits.has(m.id)) : row.people
                    return participationRows(people, c === 'previous' ? prior.visits : current.visits)
                  }
                  return (
                    <td key={c}>
                      <ReportPeople
                        title={row.name + ' · ' + columns[c]}
                        label={[row.name, columns[c], value].join(' ')}
                        context={view.type + ' · ' + span(c === 'previous' ? prior : current)}
                        people={who}
                        initial={c === 'reach' ? 'Attended' : undefined}
                      >
                        {value}
                      </ReportPeople>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!report.breakdown.length && <p>No matching people for these periods.</p>}
      <p>
        Attended counts distinct people, including visitors. Change compares people with the previous
        period. Participation is the share of currently eligible members registered by the end date who
        attended. Current group assignments apply to both periods and can overlap.
      </p>
    </section>
  )
}

function ComparisonDocument({ report, view }: { report: Comparison; view: View }) {
  const { station, church, go } = useChurch()
  const data = station.data!
  const { current, prior, warning, insight } = report
  const [movement, setMovement] = useState<{ data?: Departures; error?: string }>({})
  const [retry, reload] = useState(0)
  const revision = useMemo(() => [report, movement], [report, movement])
  const { busy, run } = useReportExport('Attendance comparison', revision)
  useEffect(() => {
    let stale = false
    setMovement({})
    const params = new URLSearchParams({ start: current.start, end: current.end, prior: prior.start })
    api<Departures>('reports/movement?' + params)
      .then((data) => {
        if (!stale) setMovement({ data })
      })
      .catch((error) => {
        if (!stale) setMovement({ error: message(error) })
      })
    return () => {
      stale = true
    }
  }, [current.start, current.end, prior.start, data, retry])
  const filename = 'comparison-' + current.start + '-to-' + current.end
  const context = view.type + ' · ' + span(current) + ' vs ' + span(prior)
  const registrations = ['newMembers', 'newVisitors', 'transfersIn'] as const
  const cards = [
    {
      label: 'Check-ins',
      value: current.count,
      note: current.coverage + ' services recorded',
      people: () => participationRows(data.members, current.visits),
    },
    {
      label: 'Previous check-ins',
      value: prior.count,
      note: prior.coverage + ' services recorded',
      people: () => participationRows(data.members, prior.visits),
    },
    {
      label: 'Distinct attendees',
      value: current.visits.size,
      note: current.average + ' check-ins per service',
      people: () => participationRows(data.members, current.visits),
    },
    {
      label: 'Previous attendees',
      value: prior.visits.size,
      note: prior.average + ' check-ins per service',
      people: () => participationRows(data.members, prior.visits),
    },
  ]
  async function save(format: 'Excel' | 'CSV' | 'Print') {
    await run(format, report.breakdown.length, async (valid) => {
      if (format === 'Print') return printReport(filename)
      const sheets = comparisonSheets(report, view, church, movement.data)
      if (format === 'CSV')
        return download(filename + '.csv', '\uFEFF' + sheets.map((s) => csv(s.rows)).join('\r\n\r\n'))
      const { serviceWorkbook } = await import('../../lib/service-workbook')
      const file = await serviceWorkbook(sheets)
      if (valid()) download(filename + '.xlsx', file)
    })
  }
  return (
    <>
      <div className="actions compare-exports">
        {(['CSV', 'Excel', 'Print'] as const).map((format) => (
          <Button
            key={format}
            variant={format === 'Print' ? 'default' : 'outline'}
            disabled={busy || (!movement.data && !movement.error)}
            onClick={() => void save(format)}
          >
            {format === 'Print' ? (
              <>
                <Printer />
                Print or save PDF
              </>
            ) : (
              <>
                <FileSpreadsheet />
                Export {format}
              </>
            )}
          </Button>
        ))}
      </div>
      <article className="surface leadership-paper compare-paper" aria-label="Attendance comparison">
        <header style={{ borderColor: data.branding?.accent }}>
          <div>
            <p>{church}</p>
            <h2>Attendance comparison</h2>
            <span>{context}</span>
          </div>
          {data.branding?.logo && <img src={data.branding.logo} alt="" width={52} height={52} />}
        </header>
        <div className="paper-metrics">
          {cards.map((card) => (
            <div key={card.label}>
              <h3>
                <ReportPeople
                  title={card.label}
                  label={card.label + ' ' + card.value}
                  context={context}
                  people={card.people}
                  disabled={!card.value}
                >
                  {card.label}
                </ReportPeople>
              </h3>
              <strong>{card.value}</strong>
              <small>{card.note}</small>
            </div>
          ))}
        </div>
        <section className="paper-next">
          <h3>{warning ? 'Check the records' : 'Attendance movement'}</h3>
          <p>{insight}</p>
          {!warning && (
            <div className="movement-counts">
              {(
                [
                  ['Both periods', report.returning],
                  ['Current only', report.onlyCurrent],
                  ['Previous only', report.onlyPrior],
                ] as const
              ).map(([label, list]) => (
                <ReportPeople
                  key={label}
                  title={label}
                  label={label + ' ' + list.length}
                  context={context}
                  disabled={!list.length}
                  people={() =>
                    list.map((member) => ({
                      member,
                      detail:
                        (current.visits.get(member.id) ?? 0) +
                        ' current · ' +
                        (prior.visits.get(member.id) ?? 0) +
                        ' previous check-ins',
                    }))
                  }
                >
                  {label} · {list.length}
                </ReportPeople>
              ))}
            </div>
          )}
          <div className="actions">
            {report.missing.length > 0 && (
              <Button
                size="sm"
                variant="link"
                onClick={() => go('Reports', 'service/' + encodeURIComponent(report.missing[0].id))}
              >
                Review latest missing register
              </Button>
            )}
            <Button size="sm" variant="link" onClick={() => go('Reports', 'engagement')}>
              Review engagement
            </Button>
          </div>
        </section>
        <Heatmap report={report} view={view} />
        <Breakdown report={report} view={view} />
        <section className="movement-table">
          <h3>Membership activity</h3>
          <p>
            Church-wide, independent of service filters. Counts use registrations and dated departures.
            People can appear in more than one row.
          </p>
          <div className="scroll-table">
            <table>
              <thead>
                <tr>
                  <th>Activity</th>
                  <th>Current</th>
                  <th>Previous</th>
                </tr>
              </thead>
              <tbody>
                {movementRows(report, movement.data).map(([label, value, previous], index) => (
                  <tr key={label}>
                    <th scope="row">{label}</th>
                    {[current, prior].map((period, i) => {
                      const key = registrations[index]
                      const count = i === 0 ? value : previous
                      return (
                        <td key={period.start}>
                          {key && count ? (
                            <ReportPeople
                              title={String(label)}
                              label={[label, i === 0 ? 'current' : 'previous', count].join(' ')}
                              context={'Church-wide · ' + span(period)}
                              people={() => period[key].map((member) => ({ member }))}
                            >
                              {count}
                            </ReportPeople>
                          ) : (
                            count
                          )}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {movement.error ? (
            <p role="alert">
              Departure totals unavailable. {movement.error}{' '}
              <Button size="sm" variant="link" onClick={() => reload((n) => n + 1)}>
                Retry
              </Button>
            </p>
          ) : (
            !movement.data && <p role="status">Loading departures…</p>
          )}
        </section>
        <p className="paper-footnote">
          Averages use services with confirmed check-ins. Anonymous headcounts and pending scans are
          excluded. A dash means the measure is unavailable. All dates use WAT.
        </p>
      </article>
    </>
  )
}
