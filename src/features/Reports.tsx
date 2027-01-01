import { useReportExport } from './insights/useReportExport'
import { isEnabled } from '../../shared/organization'
import { labels, unitKinds } from './organization/directory'
import { ReportPeople } from './insights/ReportPeople'
import {
  periodAttendance,
  participationBreakdown,
  participationGroups,
  participationRows,
  retentionPeople,
} from '../lib/participation'
import { compareCheckIns } from '../lib/report-charts'
import { CheckInComparison } from './insights/ReportCharts'
import { needsAcknowledgement } from '../../shared/care'
import { useIntelligence } from '../lib/use-intelligence'
import {
  MessagesSquare,
  ChartColumn,
  ChartSpline,
  Columns3,
  Activity,
  ClipboardList,
  FileText,
  Users,
} from 'lucide-react'
import { useState, lazy, Suspense } from 'react'
import { api, message } from '../lib/api'
import type { CorrectionRequest } from '../../shared/types'
import {
  Button,
  ExportButton,
  PageTitle,
  Paginated,
  PanelTitle,
  SearchBox,
  useChurch,
} from '../components/common'
import {
  csv,
  displayDate,
  displayTime,
  download,
  expectedAttendance,
  engagementSegment,
  eventOrder,
  membershipId,
  pct,
  segments,
  today,
  visitorReturn,
  dayOffset,
} from '../lib/analytics'
import { Trend, Engagement } from './Overview'

const Briefing = lazy(() => import('./Briefing').then((m) => ({ default: m.Briefing })))
const ComparePanel = lazy(() => import('./insights/ComparePanel'))
const ServiceReportPanel = lazy(() => import('./insights/ServiceReportPanel'))
const IntelligencePanel = lazy(() =>
  import('./insights/IntelligencePanel').then((m) => ({ default: m.IntelligencePanel })),
)
const EngagementPanel = lazy(() =>
  import('./insights/EngagementPanel').then((m) => ({ default: m.EngagementPanel })),
)
const RetentionPanel = lazy(() =>
  import('./insights/RetentionPanel').then((m) => ({ default: m.RetentionPanel })),
)
const LeadershipPanel = lazy(() =>
  import('./insights/LeadershipPanel').then((m) => ({ default: m.LeadershipPanel })),
)

const views = [
  { key: '', label: 'Participation', icon: ChartColumn },
  { key: 'service', label: 'Service attendance', icon: ClipboardList },
  { key: 'compare', label: 'Compare', icon: Columns3 },
  { key: 'engagement', label: 'Engagement', icon: Activity },
  { key: 'retention', label: 'Retention', icon: Users },
  { key: 'leadership', label: 'Leadership', icon: FileText },
  { key: 'intelligence', label: 'Intelligence', icon: ChartSpline },
]
export function Reports({ section = '', serviceId }: { section?: string; serviceId?: string }) {
  const { stats, station, manageCare, go } = useChurch()
  const data = station.data!
  const allowed = views.filter(
    (v) => manageCare || !v.key || v.key === 'service' || v.key === 'retention',
  )
  const selected = allowed.find((v) => v.key === section)?.key || ''
  const through = dayOffset(today(), -1)
  const [question, ask] = useState<string>()
  const intelligence = useIntelligence(
    data,
    manageCare && (selected === 'intelligence' || question !== undefined),
  )
  return (
    <>
      <ReportHeader onAsk={() => ask('')} />
      {question !== undefined && (
        <Suspense fallback={<div className="toast">Opening reports…</div>}>
          <Briefing initial={question} intelligence={intelligence} onClose={() => ask(undefined)} />
        </Suspense>
      )}
      <div className="tabs report-nav" role="group" aria-label="Report views">
        {allowed.map(({ key, label, icon: Icon }) => (
          <button key={key} aria-pressed={key === selected} onClick={() => go('Reports', key)}>
            <Icon />
            {label}
          </button>
        ))}
      </div>
      {station.pending.length > 0 && (
        <p className="callout warning">
          Reports exclude {station.pending.length} pending check-ins on this device. Sync all stations
          before sharing totals.
        </p>
      )}
      <Suspense fallback={<p role="status">Opening report…</p>}>
        {selected === 'service' ? (
          <ServiceReportPanel serviceId={serviceId} />
        ) : selected === 'compare' ? (
          <ComparePanel />
        ) : selected === 'engagement' ? (
          <EngagementPanel data={data} stats={stats} />
        ) : selected === 'retention' ? (
          <RetentionPanel data={data} through={through} />
        ) : selected === 'intelligence' ? (
          intelligence.report ? (
            <IntelligencePanel report={intelligence.report} onAsk={ask} />
          ) : intelligence.error ? (
            <div className="callout warning" role="alert">
              {intelligence.error}
              <Button variant="outline" size="sm" onClick={intelligence.retry}>
                Retry
              </Button>
            </div>
          ) : (
            <p role="status">Preparing intelligence report…</p>
          )
        ) : selected === 'leadership' ? (
          <LeadershipPanel />
        ) : (
          <Participation />
        )}
      </Suspense>
    </>
  )
}

function ReportHeader({ onAsk }: { onAsk: () => void }) {
  const { data } = useChurch()
  return (
    <PageTitle
      title="Reports"
      subtitle={
        data.user.role === 'leader'
          ? 'Your assigned unit · Confirmed attendance only'
          : 'Church-wide · Confirmed attendance only'
      }
    >
      <Button variant="outline" onClick={onAsk}>
        <MessagesSquare />
        Ask reports
      </Button>
    </PageTitle>
  )
}

function Participation() {
  const { stats, station, manageCare, admin, go } = useChurch()
  const data = station.data!
  const [period, setPeriod] = useState(30),
    [type, setType] = useState('All services'),
    [selection, setGroup] = useState('')
  const kinds =
    data.user.role === 'leader'
      ? [
          data.members.some((m) => m.fellowship === data.user.unit)
            ? ('fellowship' as const)
            : ('department' as const),
        ]
      : unitKinds.filter((kind) => (kind !== 'branch' || admin) && isEnabled(data.orgSettings, kind))
  const options = kinds.map((k) => labels[k])
  if (admin) options.push('Age group')
  const group = options.includes(selection) ? selection : options[0]
  const kind = kinds.find((k) => labels[k] === group) ?? 'age'
  const [end, setEnd] = useState(() => dayOffset(today(), -1))
  const start = dayOffset(end, 1 - period),
    previous = dayOffset(start, -period)
  const services = data.events
    .filter((s) => (type === 'All services' || s.type === type) && s.date >= previous && s.date <= end)
    .sort(eventOrder)
  const current = services.filter((s) => s.date >= start),
    prior = services.filter((s) => s.date < start)
  const { visits: present, count: currentCount } = periodAttendance(current, stats.confirmedByEvent)
  const { visits: previousPresent, count: previousCount } = periodAttendance(
    prior,
    stats.confirmedByEvent,
  )
  const all = data.members.filter((m) => expectedAttendance(m, end) && m.registrationDate <= end)
  const attending = all.filter((m) => present.has(m.id))
  const breakdown = participationBreakdown(all, kind, end, present, previousPresent)
  const returning = visitorReturn(data)
  const completed = data.tasks.length - stats.open.length
  const overdue = stats.open.filter((task) => task.due < today()).length
  const escalated = stats.open.filter((task) => task.escalation).length
  const awaiting = stats.open.filter(needsAcknowledgement).length
  const joined = all.filter((m) => m.registrationType === 'New Member' && m.registrationDate >= start)
  const joinedAttending = joined.filter((m) => present.has(m.id)).length
  const recorded = (list: typeof services) => list.filter((s) => stats.confirmedByEvent.has(s.id)).length
  const coverage = (list: typeof services) =>
    recorded(list) + ' of ' + list.length + ' services recorded'
  const range = (from: string, to: string) =>
    displayDate(from, true) + ' – ' + displayDate(to, true) + ' · ' + type
  const currentRange = range(start, end)
  const previousRange = range(previous, dayOffset(start, -1))
  const metrics = [
    {
      title: 'Check-ins',
      value: currentCount,
      hint: coverage(current),
      context: currentRange + ' · ' + currentCount + ' check-ins',
      people: () => participationRows(data.members, present),
      disabled: !currentCount,
    },
    {
      title: 'Previous period',
      value: previousCount,
      hint: coverage(prior),
      context: previousRange + ' · ' + previousCount + ' check-ins',
      people: () => participationRows(data.members, previousPresent),
      disabled: !previousCount,
    },
    {
      title: 'Participation',
      value: currentCount ? pct(attending.length, all.length) : '—',
      hint: attending.length + ' of ' + all.length + ' eligible members',
      context: currentRange,
      people: () => participationRows(all, present, true),
      initial: 'Attended',
      disabled: !currentCount || !all.length,
    },
    {
      title: 'New members attending',
      value: joinedAttending,
      hint: joined.length + ' joined',
      context: currentRange,
      people: () => participationRows(joined, present, true),
      initial: 'Attended',
      disabled: !joined.length,
    },
  ]
  const exporter = useReportExport('Participation', [start, end, type, group].join('|'))
  const rows = [
    ['Reporting period', start, end, type],
    ['Total check-ins', currentCount],
    ['Previous period', previous, dayOffset(start, -1), type],
    ['Previous period check-ins', previousCount],
    ['Eligible members reached', attending.length, all.length],
    ['New members attending', joinedAttending, joined.length],
    [],
    [group, 'Attended', 'Previously attended', 'Eligible', 'Rate'],
    ...breakdown.map(([unit, value]) => [
      unit,
      value.present,
      previousCount ? value.previous : '—',
      value.total,
      currentCount ? pct(value.present, value.total) : '—',
    ]),
    [],
    ['Date', 'Service', 'Type', 'Check-ins'],
    ...current.map((s) => [s.date, s.name, s.type, stats.confirmedByEvent.get(s.id)?.size || 0]),
    [],
    [
      'All-time first-time visitor returns within 30 days through yesterday',
      returning.returned,
      returning.mature,
    ],
    ...(manageCare
      ? [
          ['All-time completed follow-ups', completed, data.tasks.length],
          ['Currently overdue', overdue],
          ['Active escalations', escalated],
          ['Awaiting supervisor acknowledgement', awaiting],
        ]
      : []),
  ]
  return (
    <>
      <section className="surface">
        <div className="toolbar">
          <select aria-label="Report period" value={period} onChange={(e) => setPeriod(+e.target.value)}>
            {[7, 30, 90, 365].map((p) => (
              <option key={p} value={p}>
                {p} days
              </option>
            ))}
          </select>
          <label className="inline-label">
            Ending
            <input
              type="date"
              max={today()}
              value={end}
              onChange={(e) => {
                if (e.target.value && e.target.validity.valid && e.target.value <= today())
                  setEnd(e.target.value)
              }}
            />
          </label>
          <select aria-label="Service type" value={type} onChange={(e) => setType(e.target.value)}>
            {['All services', 'Sunday', 'Midweek', 'Special', 'Unit'].map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
          <ExportButton
            onClick={() =>
              void exporter.run('CSV', breakdown.length + current.length, () =>
                download('attendance-' + end + '.csv', csv(rows)),
              )
            }
          />
        </div>
        <p className="report-range">
          {displayDate(start, true)} – {displayDate(end, true)} · Compared with{' '}
          {displayDate(previous, true)} – {displayDate(dayOffset(start, -1), true)}
          {end === today() ? ' · Today is still in progress.' : ''}
        </p>
        <div className="report-metrics">
          {metrics.map(({ title, value, hint, ...props }) => (
            <ReportPeople key={title} title={title} label={[title, value, hint].join(' ')} {...props}>
              <span>{title}</span>
              <strong>{value}</strong>
              <small>{hint}</small>
            </ReportPeople>
          ))}
        </div>
        <CheckInComparison
          key={start + type + period}
          days={period}
          series={compareCheckIns(start, period, services, stats.confirmedByEvent)}
        />
      </section>
      <section className="surface">
        <PanelTitle title="Member participation">
          <select aria-label="Group by" value={group} onChange={(e) => setGroup(e.target.value)}>
            {options.map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
        </PanelTitle>
        <div className="scroll-table">
          <table>
            <thead>
              <tr>
                <th>{group}</th>
                <th>Attended</th>
                <th>Previous</th>
                <th>Eligible</th>
                <th>Participation</th>
              </tr>
            </thead>
            <tbody>
              {breakdown.map(([unit, totals]) => (
                <tr key={unit}>
                  <td>{unit}</td>
                  {(
                    [
                      ['Attended', totals.present, present],
                      ['Previous', previousCount ? totals.previous : null, previousPresent],
                      ['Eligible', totals.total, present],
                    ] as const
                  ).map(([column, value, visits]) => (
                    <td key={column}>
                      {value ? (
                        <ReportPeople
                          title={unit + ' · ' + column}
                          label={[unit, column, value].join(' ')}
                          context={column === 'Previous' ? previousRange : currentRange}
                          people={() =>
                            participationRows(
                              all.filter((member) =>
                                participationGroups(member, kind, end).includes(unit),
                              ),
                              visits,
                              column === 'Eligible',
                            )
                          }
                        >
                          {value}
                        </ReportPeople>
                      ) : (
                        (value ?? '—')
                      )}
                    </td>
                  ))}
                  <td>
                    <progress value={totals.present} max={totals.total} />{' '}
                    {currentCount ? pct(totals.present, totals.total) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="footnote">
          Each member counts once per group. Someone in two groups appears in both rows and once in the
          church total. Eligibility uses current membership and unit assignments, excluding leave,
          transfers, visitors and people with flexible attendance. A dash indicates missing attendance
          data. Check service coverage before interpreting changes.
        </p>
      </section>
      <section className="surface">
        <PanelTitle title="Service totals" />
        <Paginated
          key={start + type}
          limit={5}
          items={current}
          render={(items) => (
            <div className="padded">
              {items.map((s) => (
                <div className="mini-line" key={s.id}>
                  <span>
                    {s.name} · {displayDate(s.date, true)} · {s.time}
                  </span>
                  <ReportPeople
                    title={s.name}
                    label={[
                      s.name,
                      displayDate(s.date, true),
                      s.time,
                      stats.confirmedByEvent.get(s.id)?.size || 0,
                      'present',
                    ].join(' ')}
                    context={displayDate(s.date, true) + ' · ' + s.time + ' WAT'}
                    people={() =>
                      participationRows(
                        data.members,
                        periodAttendance([s], stats.confirmedByEvent).visits,
                      )
                    }
                    disabled={!stats.confirmedByEvent.get(s.id)?.size}
                  >
                    {stats.confirmedByEvent.get(s.id)?.size || 0} present
                  </ReportPeople>
                  <Button
                    size="sm"
                    variant="link"
                    onClick={() => go('Reports', 'service/' + encodeURIComponent(s.id))}
                  >
                    View report
                  </Button>
                </div>
              ))}
            </div>
          )}
        />
      </section>
      <h2>Current engagement</h2>
      <div className="dash-grid">
        <Trend />
        <Engagement
          renderCount={(index) => {
            const count = stats.counts[index]
            if (!count || !manageCare) return count
            const segment = segments[index]
            return (
              <ReportPeople
                title={segment.label + ' engagement'}
                label={segment.label + ' ' + count}
                context={segment.description + ' · Through ' + displayDate(stats.sundays[0].date, true)}
                people={() =>
                  stats.engagement
                    .filter(
                      (row) =>
                        row.pattern !== 'Insufficient history' &&
                        engagementSegment(row.pattern === 'New', row.recent) === index,
                    )
                    .map(({ member, recent }) => ({
                      member,
                      detail: recent + (recent === 1 ? ' Sunday attended' : ' Sundays attended'),
                    }))
                }
              >
                {count}
              </ReportPeople>
            )
          }}
        />
      </div>
      <section className="surface padded stack">
        <h2>All-time outcomes</h2>
        <p>
          Of{' '}
          <ReportPeople
            title="First-time visitors"
            label={returning.mature + ' first-time visitors'}
            context="Complete 30-day windows through yesterday"
            people={() =>
              retentionPeople(data, dayOffset(today(), -1), 30, 'visitors', { scope: 'observed' })
            }
            disabled={!returning.mature}
          >
            {returning.mature}
          </ReportPeople>{' '}
          first-time visitors with 30 days of recorded coverage through yesterday,{' '}
          <ReportPeople
            title="Returning visitors"
            label={returning.returned + ' returned'}
            context="Complete 30-day windows through yesterday"
            people={() =>
              retentionPeople(data, dayOffset(today(), -1), 30, 'visitors', { scope: 'returned' })
            }
            disabled={!returning.returned}
          >
            {returning.returned}
          </ReportPeople>{' '}
          returned on a different day within the first month ({pct(returning.returned, returning.mature)}
          ).
        </p>
        {manageCare && (
          <p>
            {completed} of {data.tasks.length} assigned follow-ups are complete (
            {pct(completed, data.tasks.length)}). {overdue} overdue · {escalated} escalated · {awaiting}{' '}
            awaiting supervisor review.
          </p>
        )}
      </section>
    </>
  )
}
export function AuditLog() {
  const { data, go } = useChurch()
  const [showRequests, setShowRequests] = useState(!!data.correctionRequests?.length)
  const [query, setQuery] = useState('')
  const items = data.audit.filter((a) =>
    (a.action + ' ' + a.by + ' ' + a.detail).toLowerCase().includes(query.toLowerCase()),
  )
  return (
    <>
      <PageTitle title="Activity log" subtitle="Recent changes and access recorded by the server." />
      <section className="surface">
        <div className="toolbar">
          <SearchBox value={query} onChange={setQuery} placeholder="Search activity…" />
          <Button
            variant="outline"
            aria-expanded={showRequests}
            onClick={() => setShowRequests(!showRequests)}
          >
            Correction requests ({data.correctionRequests?.length ?? 0})
          </Button>
        </div>
        {showRequests && (
          <div className="padded stack">
            <h2>Pending correction requests</h2>
            {!data.correctionRequests?.length && <p>All requests have been reviewed.</p>}
            {data.correctionRequests?.map((request) => (
              <RequestReview key={request.id} request={request} />
            ))}
          </div>
        )}
        <Paginated
          key={query}
          items={items}
          render={(list) => (
            <div className="scroll-table">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Performed by</th>
                    <th>Action</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((item, i) => (
                    <tr key={i}>
                      <td>
                        {displayDate(
                          new Date(Date.parse(item.at) + 3600000).toISOString().slice(0, 10),
                          true,
                        )}
                        <small>{displayTime(item.at)}</small>
                      </td>
                      <td>{item.by}</td>
                      <td>{item.action}</td>
                      <td className="wrap-text">
                        {item.detail}
                        {item.action === 'Correction requested' && (
                          <Button
                            variant="link"
                            size="sm"
                            onClick={() => go('Attendance', item.detail.split(' · ')[2])}
                          >
                            Review service
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        />
      </section>
    </>
  )
}

function RequestReview({ request }: { request: CorrectionRequest }) {
  const { stats, station, notify } = useChurch()
  const [reason, setReason] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const { id, memberId, eventId, attendanceId, action, by } = request
  const member = stats.memberById.get(memberId),
    service = stats.eventById.get(eventId)
  async function decide(apply: boolean) {
    if (!reason.trim()) {
      setError('Record your review reason.')
      return
    }
    setBusy(true)
    try {
      if (apply)
        await api('corrections', { requestId: id, memberId, eventId, attendanceId, action, reason })
      else await api('corrections/' + id + '/dismiss', { reason })
      await station.reload()
      notify(apply ? 'Correction applied.' : 'Correction dismissed.')
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="stack surface padded">
      <div>
        <h3>
          {action === 'add' ? 'Add' : 'Remove'} attendance · {member?.firstName} {member?.surname} (
          {member ? membershipId(member) : memberId})
        </h3>
        <small>
          {service?.name} · {service?.date} · {service?.time} · requested by {by}
        </small>
      </div>
      <p>{request.reason}</p>
      <input
        placeholder="Review reason"
        aria-label="Review reason"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        maxLength={500}
      />
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <Button disabled={busy} onClick={() => decide(true)}>
          Apply correction
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => decide(false)}>
          Dismiss request
        </Button>
      </div>
    </div>
  )
}
