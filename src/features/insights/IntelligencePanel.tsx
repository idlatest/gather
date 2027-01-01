import { useReportExport } from './useReportExport'
import { isEnabled } from '../../../shared/organization'
import { useState } from 'react'
import { ArrowRight, Download, MessagesSquare } from 'lucide-react'
import type { IntelligenceReport } from '../../../shared/intelligence'
import { Button, Paginated, useChurch, type Page } from '../../components/common'
import { dayOffset, displayDate, download, pct } from '../../lib/analytics'
import { intelligenceText } from '../../lib/intelligence-text'

type Props = { report: IntelligenceReport; onAsk: (question: string) => void }
type Data = Pick<Props, 'report'>
type Sunday = IntelligenceReport['history'][number]
const count = (n: number) => n.toLocaleString('en-GB')
const complete = (s: Sunday) => s.scheduled > 0 && s.recorded === s.scheduled

function SundayPlot({ report }: Data) {
  const { forecast, history, today } = report
  const [selected, select] = useState('')
  const { estimate, low, high } = forecast
  // Keep each Sunday in its calendar position. Incomplete dates interrupt the line.
  const sundays = history.slice(-8)
  if (!sundays.length) return null
  const slots = Array.from({ length: 8 }, (_, i) => dayOffset(forecast.date, (i - 8) * 7))
  const points = slots.map((date) => {
    const row = sundays.find((s) => s.date === date)
    const value = row && date < today && complete(row) ? row.total : null
    const caption =
      date === today
        ? 'In progress today'
        : !row?.scheduled
          ? 'No service listed'
          : value === null
            ? row.recorded + ' of ' + row.scheduled + ' registers recorded'
            : count(value) + ' people'
    return { date, value, caption, predicted: false }
  })
  if (estimate !== null)
    points.push({
      date: forecast.date,
      value: estimate,
      caption: count(estimate) + ' expected',
      predicted: true,
    })
  if (points.every((p) => p.value === null)) return null
  const max = Math.max(1, high ?? 0, ...points.map((p) => p.value ?? 0))
  const scale = 10 ** Math.max(0, Math.floor(Math.log10(max / 4)))
  const step = Math.ceil(max / (4 * scale)) * scale
  const x = (i: number) => (100 * (i + 0.5)) / points.length
  const y = (n: number) => 100 - (100 * n) / (4 * step)
  const focus = points.find((p) => p.date === selected) ?? points.at(-1)!
  return (
    <figure className="sunday-chart" aria-label="Recorded Sunday attendance and planning range">
      <figcaption>
        <span>Recorded</span>
        {estimate !== null && <span>Forecast</span>}
        <output>
          {displayDate(focus.date, true)} · {focus.caption}
        </output>
      </figcaption>
      <div className="sunday-plot">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="sunday-grid" style={{ bottom: i * 25 + '%' }} aria-hidden>
            <span>{count(step * i)}</span>
          </div>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          {points.map((p, i) => {
            const previous = points[i - 1]
            if (p.value === null || previous?.value == null) return null
            return (
              <line
                key={p.date}
                x1={x(i - 1)}
                y1={y(previous.value)}
                x2={x(i)}
                y2={y(p.value)}
                stroke={p.predicted ? 'var(--projection)' : 'var(--green)'}
                strokeDasharray={p.predicted ? '5 4' : undefined}
                strokeWidth="2.5"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            )
          })}
        </svg>
        {points.map((point, i) => (
          <button
            key={point.date}
            aria-label={displayDate(point.date, true) + ' · ' + point.caption}
            aria-pressed={focus.date === point.date}
            className={point.predicted ? 'projected' : ''}
            onClick={() => select(point.date)}
            onFocus={() => select(point.date)}
            onMouseEnter={() => select(point.date)}
          >
            {point.predicted && low !== null && high !== null && (
              <i style={{ top: y(high) + '%', height: y(low) - y(high) + '%' }} />
            )}
            {point.value === null ? (
              <span className="sunday-gap" aria-hidden>
                —
              </span>
            ) : (
              <b aria-hidden style={{ top: y(point.value) + '%' }} />
            )}
            {(i === 0 || i === Math.floor(points.length / 2) || i === points.length - 1) && (
              <time aria-hidden dateTime={point.date}>
                {displayDate(point.date)}
              </time>
            )}
          </button>
        ))}
      </div>
    </figure>
  )
}

function Forecast({ report }: Data) {
  const f = report.forecast
  return (
    <section className="surface intelligence-forecast">
      <div className="intelligence-title">
        <div>
          <h2>Sunday attendance forecast</h2>
          <small>For {displayDate(f.date, true)} · Across Sunday services</small>
        </div>
      </div>
      {f.estimate !== null && (
        <div className="forecast-values">
          <div>
            <strong>{count(f.estimate)}</strong>
            <span>People expected</span>
          </div>
          {f.low !== null && f.high !== null && (
            <div>
              <strong>
                {count(f.low)}–{count(f.high)}
              </strong>
              <span>Planning range</span>
            </div>
          )}
        </div>
      )}
      {f.estimate === null && <p className="no-projection">No estimate yet. {f.note}</p>}
      <SundayPlot report={report} />
      <div className="forecast-method">
        {f.estimate !== null && (
          <>
            <strong>
              {f.method} · {f.sampleSize} Sundays of history
            </strong>
            {f.mae !== null && (
              <p>
                Average absolute error of {f.mae.toLocaleString('en-GB', { maximumFractionDigits: 1 })}{' '}
                people across {f.backtests} historical forecasts.
              </p>
            )}
            <p>{f.note}</p>
          </>
        )}
        <p>
          Each person counts once per Sunday, including visitors. Gaps indicate missing or incomplete
          records.
        </p>
        {!!report.history.length && (
          <details>
            <summary>Show figures</summary>
            <ul>
              {[...report.history].reverse().map((row) => (
                <li key={row.date}>
                  <time dateTime={row.date}>{displayDate(row.date, true)}</time>
                  <span>
                    {row.scheduled
                      ? row.recorded + ' of ' + row.scheduled + ' registers'
                      : 'No service listed'}
                  </span>
                  <b>{complete(row) ? count(row.total) + ' people' : '—'}</b>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </section>
  )
}

const links: Record<IntelligenceReport['priorities'][number]['target'], [string, Page, string?]> = {
  care: ['Open follow-up', 'Follow-up'],
  engagement: ['Review engagement', 'Reports', 'engagement'],
  retention: ['Review retention', 'Reports', 'retention'],
  attendance: ['Check attendance', 'Attendance'],
  services: ['View services', 'Services'],
  participation: ['Review participation', 'Reports'],
}

function Priorities({ report }: Data) {
  const { go } = useChurch()
  return (
    <section className="surface intelligence-actions">
      <h2>Recommended actions</h2>
      {report.priorities.length ? (
        <ol>
          {report.priorities.map((item, i) => {
            const [label, page, section] = links[item.target]
            return (
              <li key={item.title}>
                <span aria-hidden>{i + 1}</span>
                <div>
                  <h3>{item.title}</h3>
                  <p>{item.evidence}</p>
                  <p>{item.action}</p>
                  <Button variant="link" size="sm" onClick={() => go(page, section)}>
                    {label}
                    <ArrowRight />
                  </Button>
                </div>
              </li>
            )
          })}
        </ol>
      ) : (
        <p>No recommendations from the available records.</p>
      )}
    </section>
  )
}

function period(days: string[]) {
  return days.length ? displayDate(days.at(-1)!, true) + ' – ' + displayDate(days[0], true) : 'No dates'
}

function Comparison({ report }: Data) {
  const { data } = useChurch()
  const [selected, setSelected] = useState('')
  const options = [
    { kind: 'committee', label: 'Committee', title: 'Committees', rows: report.committees },
    { kind: 'zone', label: 'Zone', title: 'Zones', rows: report.zones },
    { kind: 'branch', label: 'Branch', title: 'Branches', rows: report.branches },
    { kind: 'department', label: 'Department', title: 'Departments', rows: report.departments },
    { kind: 'fellowship', label: 'Fellowship', title: 'Fellowships', rows: report.fellowships },
  ] as const
  const enabled = options.filter((o) => isEnabled(data.orgSettings, o.kind))
  const choice =
    enabled.find((o) => o.kind === selected) ??
    enabled.find((o) => o.rows?.some((r) => r.eligible >= 5)) ??
    enabled[0]
  const rows = report.comparable ? (choice.rows ?? []).filter((row) => row.eligible >= 5) : []
  const group = choice.label
  return (
    <section className="surface participation-comparison">
      <div className="intelligence-title">
        <div>
          <h2>{group} participation</h2>
          <small>Each eligible Sunday attendee counts once per group in each period.</small>
        </div>
        <div className="tabs" role="group" aria-label="Compare participation">
          {enabled.map((o) => (
            <button
              key={o.kind}
              aria-pressed={choice.kind === o.kind}
              onClick={() => setSelected(o.kind)}
            >
              {o.title}
            </button>
          ))}
        </div>
      </div>
      {report.comparable && (
        <div className="period-legend">
          <span>Recent · {period(report.recentDates)}</span>
          <span>Earlier · {period(report.priorDates)}</span>
        </div>
      )}
      <Paginated
        items={rows}
        key={group}
        limit={6}
        empty={
          report.comparable
            ? 'No ' + choice.title.toLowerCase() + ' meet the group size threshold.'
            : report.coverageNote ||
              'Check the last eight Sunday registers before comparing participation.'
        }
        render={(items) => (
          <ul className="participation-rows">
            {items.map(({ name, eligible, prior, recent }) => {
              const change = recent - prior
              return (
                <li key={name}>
                  <div>
                    <h3>{name}</h3>
                    <small>{count(eligible)} eligible</small>
                  </div>
                  <div className="participation-bars" aria-hidden>
                    <span>
                      <i style={{ width: (100 * recent) / eligible + '%' }} />
                    </span>
                    <span>
                      <i style={{ width: (100 * prior) / eligible + '%' }} />
                    </span>
                  </div>
                  <div>
                    <strong>
                      {count(recent)} recent · {pct(recent, eligible)}
                    </strong>
                    <small>
                      {count(prior)} earlier · {pct(prior, eligible)}
                    </small>
                  </div>
                  <b>
                    {change === 0
                      ? 'No change'
                      : count(Math.abs(change)) + (change > 0 ? ' more' : ' fewer')}
                  </b>
                </li>
              )
            })}
          </ul>
        )}
      />
      <p className="comparison-foot">
        Groups with fewer than five eligible members are hidden. Current assignments apply to both
        periods.
      </p>
    </section>
  )
}

export function IntelligencePanel({ report, onAsk }: Props) {
  const { data, manageCare, church } = useChurch()
  const { busy, run } = useReportExport('Intelligence', report)
  if (!manageCare || !['admin', 'system', 'pastor'].includes(data.user.role)) return null
  return (
    <section className="intelligence-panel" aria-label="Church intelligence">
      <div className="intelligence-tools">
        <p>Confirmed attendance through {displayDate(report.through, true)} WAT</p>
        <Button variant="outline" onClick={() => onAsk('What are the top three attendance trends?')}>
          <MessagesSquare />
          Ask about trends
        </Button>
        <Button
          disabled={busy}
          onClick={() =>
            void run('Text', 1, () =>
              download(
                'intelligence-' + report.today + '.txt',
                intelligenceText(report, church, data.orgSettings),
                'text/plain;charset=utf-8',
              ),
            )
          }
        >
          <Download />
          Download briefing
        </Button>
      </div>
      <div className="intelligence-grid">
        <Forecast report={report} />
        <Priorities report={report} />
      </div>
      <Comparison report={report} />
    </section>
  )
}
