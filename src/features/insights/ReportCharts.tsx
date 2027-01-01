import { useState } from 'react'
import { displayDate, pct } from '../../lib/analytics'
import type { compareCheckIns } from '../../lib/report-charts'
import type { ServiceReport } from '../../lib/service-report'

type Column = {
  tick: string
  value: number | null
  detail: string
  prior?: number | null
  comparison?: string
}

const number = (n: number) => n.toLocaleString('en-GB')

function Columns({ label, columns, initial }: { label: string; columns: Column[]; initial: number }) {
  const [selection, select] = useState<number>()
  const index = selection !== undefined && columns[selection] ? selection : initial
  const active = columns[index]
  const peak = Math.max(1, ...columns.flatMap((c) => [c.value ?? 0, c.prior ?? 0]))
  const unit = 10 ** Math.max(0, Math.floor(Math.log10(peak / 4)))
  const step = Math.ceil(peak / (4 * unit)) * unit
  const bars = Math.min(4, Math.ceil(peak / step))
  const scale = bars * step
  return (
    <figure className="report-columns" aria-label={label}>
      <div className="report-plot">
        {Array.from({ length: bars + 1 }, (_, i) => (
          <div className="report-rule" key={i} style={{ bottom: (100 * i) / bars + '%' }} aria-hidden>
            <span>{number(step * i)}</span>
          </div>
        ))}
        {columns.map((c, i) => (
          <button
            type="button"
            key={c.tick}
            aria-label={[c.detail, c.comparison].filter(Boolean).join('. ')}
            aria-pressed={i === index}
            onFocus={() => select(i)}
            onMouseEnter={() => select(i)}
            onClick={() => select(i)}
          >
            {[c.value, c.prior].map(
              (value, series) =>
                value !== undefined && (
                  <span
                    key={series}
                    aria-hidden
                    className={series ? 'report-before' : 'report-now'}
                    style={{ height: (100 * (value ?? 0)) / scale + '%' }}
                  >
                    {value === null ? <i>–</i> : c.prior === undefined && <b>{number(value)}</b>}
                  </span>
                ),
            )}
            <small aria-hidden>{c.tick}</small>
          </button>
        ))}
      </div>
      <figcaption>
        <span>{active.detail}</span>
        {active.comparison && <span>{active.comparison}</span>}
      </figcaption>
    </figure>
  )
}

type Comparison = ReturnType<typeof compareCheckIns>
function periodDetail({ start, end, count, recorded, scheduled }: Comparison[number]['current']) {
  const date =
    start === end ? displayDate(start, true) : displayDate(start) + ' – ' + displayDate(end, true)
  return (
    date +
    ' · ' +
    (scheduled
      ? number(count) +
        (count === 1 ? ' check-in' : ' check-ins') +
        ' · ' +
        recorded +
        ' of ' +
        scheduled +
        ' recorded'
      : 'No services scheduled')
  )
}

export function CheckInComparison({ series, days }: { series: Comparison; days: number }) {
  const newest = series.findLastIndex((s) => s.current.recorded || s.prior.recorded)
  const cadence =
    days === 365 ? '30–31 day intervals' : days === 7 ? 'Daily' : days / series.length + '-day intervals'
  return (
    <section className="checkin-comparison">
      <div>
        <div>
          <h3>Check-ins over time</h3>
          {newest >= 0 && <small>{cadence} · Select a column to compare dates and coverage</small>}
        </div>
        {newest >= 0 && (
          <div className="report-key">
            <span>Selected period</span>
            <span>Previous period</span>
          </div>
        )}
      </div>
      {newest < 0 ? (
        <p>No confirmed check-ins in either period.</p>
      ) : (
        <Columns
          label="Check-ins by reporting interval"
          initial={newest}
          columns={series.map(({ current, prior }) => ({
            tick: displayDate(current.start),
            value: current.recorded ? current.count : null,
            detail: periodDetail(current),
            prior: prior.recorded ? prior.count : null,
            comparison: periodDetail(prior),
          }))}
        />
      )}
    </section>
  )
}

type ServiceSummary = Pick<ServiceReport, 'total' | 'members' | 'visitors' | 'arrivals'>
export function ServiceCharts({ report }: { report: ServiceSummary }) {
  const { total, members, visitors, arrivals } = report
  if (!total) return null
  const { interval, slots } = arrivals
  const peak = Math.max(0, ...slots.map((s) => s.count))
  const split = (members * 100) / total
  return (
    <section className="service-charts">
      <div>
        <h3>Check-in times</h3>
        {!arrivals.total ? (
          <small>No recorded arrival times for this service.</small>
        ) : (
          <>
            <small>
              {interval}-minute intervals · WAT
              {arrivals.total !== total &&
                ' · ' + arrivals.total + ' of ' + total + ' with recorded times'}
            </small>
            <Columns
              key={interval + slots[0].start}
              label="Check-ins by time"
              initial={slots.findIndex((s) => s.count === peak)}
              columns={slots.map(({ start, end, count }) => ({
                tick: start,
                value: count,
                detail:
                  start +
                  '–' +
                  end +
                  ' WAT · ' +
                  number(count) +
                  (count === 1 ? ' check-in' : ' check-ins') +
                  (count === peak ? ' · Peak' : ''),
              }))}
            />
          </>
        )}
      </div>
      <figure aria-label="Members and visitors present">
        <figcaption>
          <h3>Who attended</h3>
        </figcaption>
        <div className="service-mix">
          <div aria-hidden>
            <svg viewBox="0 0 120 120" fill="none" strokeWidth="16">
              <circle cx="60" cy="60" r="50" stroke="var(--report-secondary)" />
              <circle
                cx="60"
                cy="60"
                r="50"
                pathLength="100"
                stroke="var(--report-primary)"
                strokeDasharray={split + ' 100'}
              />
            </svg>
            <strong>{number(total)}</strong>
            <small>Present</small>
          </div>
          <div className="service-split">
            <span>
              Members{' '}
              <b>
                {number(members)} · {pct(members, total)}
              </b>
            </span>
            <span>
              Visitors{' '}
              <b>
                {number(visitors)} · {pct(visitors, total)}
              </b>
            </span>
          </div>
        </div>
      </figure>
    </section>
  )
}
