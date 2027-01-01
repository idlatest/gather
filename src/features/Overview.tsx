import { needsAcknowledgement } from '../../shared/care'
import { useState, type ReactNode } from 'react'
import { PreferencesForm, usePreferences } from './workspace/preferences'
import { Chapel } from '../components/Brand'
import {
  ArrowDownRight,
  ArrowUpRight,
  CalendarDays,
  Settings2,
  ArrowRight,
  Check,
  ChartNoAxesCombined,
  ClipboardCheck,
  HeartHandshake,
  Info,
  ScanLine,
  UserPlus,
  Users,
  UserRoundPlus,
} from 'lucide-react'
import {
  average,
  dayOffset,
  displayDate,
  eligible,
  fullName,
  pct,
  segments,
  today,
} from '../lib/analytics'
import {
  Button,
  Dialog,
  CheckInList,
  Empty,
  PageTitle,
  PanelTitle,
  useChurch,
  ViewAll,
  Avatar,
} from '../components/common'

function path(values: number[], max: number, width: number, height: number, min = 0) {
  const points = values.map((v, i) => [
    (width * i) / Math.max(1, values.length - 1),
    height - (height * (v - min)) / (max - min || 1),
  ])
  return points
    .map(([x, y], i) => {
      if (!i) return 'M' + x + ' ' + y
      const [lastX, lastY] = points[i - 1],
        dx = (x - lastX) * 0.42
      return 'C' + (lastX + dx) + ' ' + lastY + ' ' + (x - dx) + ' ' + y + ' ' + x + ' ' + y
    })
    .join(' ')
}
function Spark({ values, color, index }: { values: number[]; color: string; index: number }) {
  if (values.length < 2) return null
  const id = 'spark-' + index
  const line = path(values, Math.max(...values) + 1, 80, 29, Math.min(...values) - 1)
  return (
    <svg viewBox="-2 -2 84 38" aria-hidden className="spark">
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor={color} stopOpacity=".21" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={line + ' L80 36 L0 36Z'} fill={'url(#' + id + ')'} />
      <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}
function Metrics() {
  const { stats, data, manageCare, go } = useChurch()
  const now = today(),
    monthAgo = dayOffset(now, -30)
  const weeks = Array.from({ length: 9 }, (_, i) => dayOffset(now, (i - 8) * 7))
  const members = stats.members
  const added = members.filter((m) => m.registrationDate > monthAgo).length
  const visitCount = (end: string) =>
    stats.visitors.filter((m) => m.registrationDate > dayOffset(end, -30) && m.registrationDate <= end)
      .length
  const avg = average(stats.sundays.slice(0, 4).map((s) => s.total))
  const prior = average(stats.sundays.slice(4, 8).map((s) => s.total))
  const overdue = stats.open.filter((t) => t.due < now).length
  const cards = [
    {
      label: 'Total members',
      value: members.length,
      icon: Users,
      color: '#148765',
      hint: 'in 30 days',
      delta: added,
      trend: weeks.map((w) => members.filter((m) => m.registrationDate <= w).length),
      action: () => go('Members'),
    },
    {
      label: 'Avg. attendance',
      value: avg || '—',
      icon: ChartNoAxesCombined,
      color: '#557edd',
      hint: stats.sundays.length >= 8 ? 'vs prior 4 Sundays' : 'per recorded Sunday',
      delta: stats.sundays.length >= 8 ? avg - prior : undefined,
      trend: stats.sundays
        .slice(0, 10)
        .map((s) => s.total)
        .reverse(),
      action: () => go('Reports'),
    },
    {
      label: 'New visitors',
      value: visitCount(now),
      icon: UserRoundPlus,
      color: '#9364c6',
      hint: 'vs prior 30 days',
      delta: visitCount(now) - visitCount(monthAgo),
      trend: weeks.map(visitCount),
      action: () => go('Members', 'visitors'),
    },
    ...(manageCare
      ? [
          {
            label: 'Open follow-ups',
            value: stats.open.length,
            icon: HeartHandshake,
            color: '#ce802b',
            hint: overdue ? 'overdue' : 'All on schedule',
            delta: undefined,
            alarm: overdue,
            trend: [] as number[],
            action: () => go('Follow-up'),
          },
        ]
      : [
          {
            label: 'Active members',
            value: members.filter(eligible).length,
            icon: ClipboardCheck,
            color: '#ce802b',
            hint: 'Excludes leave',
            delta: undefined,
            trend: [],
            action: () => go('Members'),
          },
        ]),
  ]
  return (
    <div className="metrics">
      {cards.map(({ label, value, icon: Icon, hint, delta, color, trend, action, ...rest }, index) => (
        <button key={label} className="surface metric" onClick={action}>
          <div className="metric-label">
            <span style={{ background: color + '16', color }}>
              <Icon size={18} />
            </span>
            {label}
          </div>
          <div className="metric-value">
            {value}
            <Spark values={trend} color={color} index={index} />
            {'alarm' in rest && !!rest.alarm && (
              <span className="deadline-flag">
                <CalendarDays size={16} />
                {String(rest.alarm)} overdue
              </span>
            )}
          </div>
          <div className="metric-hint">
            {delta !== undefined && (
              <span className={'change ' + (delta < 0 ? 'down' : '')}>
                {delta < 0 ? <ArrowDownRight /> : <ArrowUpRight />}
                {Math.abs(delta)}
              </span>
            )}
            {'alarm' in rest && rest.alarm ? 'View follow-up queue' : hint}
          </div>
        </button>
      ))}
    </div>
  )
}

export function Trend() {
  const { stats } = useChurch()
  const [period, setPeriod] = useState(8),
    [hover, setHover] = useState<number | null>(null)
  const current = stats.sundays.slice(0, period).reverse()
  const previous = stats.sundays.slice(period, period * 2).reverse()
  const values = current.map((d) => d.total)
  const compare = previous.length === period ? previous.map((d) => d.total) : []
  const maximum = Math.max(...values, ...compare, 1)
  const step =
    [1, 2, 5, 10, 20, 25, 50, 75, 100, 150, 200, 250, 500, 1000].find((v) => v * 4 >= maximum) ??
    Math.ceil(maximum / 4000) * 1000
  const scale = 4 * step
  const w = 620,
    h = 184
  const line = path(values, scale, w, h)
  const selected = hover !== null && current[hover] ? hover : undefined
  return (
    <section className="surface trend">
      <PanelTitle title="Attendance trends">
        <select
          className="compact"
          aria-label="Trend period"
          value={period}
          onChange={(e) => setPeriod(Number(e.target.value))}
        >
          {[4, 8, 12].map((p) => (
            <option value={p} key={p}>
              Last {p} Sundays
            </option>
          ))}
        </select>
      </PanelTitle>
      <div className="legend">
        <span>
          <i />
          Attendance
        </span>
        {!!compare.length && (
          <span>
            <i className="dashed" />
            Previous period
          </span>
        )}
      </div>
      {current.length < 2 ? (
        <Empty>Record two Sunday services to see the trend.</Empty>
      ) : (
        <div className="plot" onMouseLeave={() => setHover(null)}>
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="grid-line" style={{ bottom: i * 25 + '%' }}>
              <span>{i * step}</span>
            </div>
          ))}
          <svg viewBox={'0 0 ' + w + ' ' + h} preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <linearGradient id="trend-fill" x2="0" y2="1">
                <stop offset="0" stopColor="#1a9272" stopOpacity=".2" />
                <stop offset="1" stopColor="#1a9272" stopOpacity=".01" />
              </linearGradient>
            </defs>
            <path d={line + ' L' + w + ' ' + h + ' L0 ' + h + 'Z'} fill="url(#trend-fill)" />
            {compare.length > 0 && (
              <path
                d={path(compare, scale, w, h)}
                stroke="#a3b5ca"
                strokeWidth="2"
                strokeDasharray="5 6"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
                fill="none"
              />
            )}
            <path
              d={line}
              stroke="#128162"
              strokeWidth="2.7"
              vectorEffect="non-scaling-stroke"
              strokeLinecap="round"
              fill="none"
            />
          </svg>
          {current.map((s, i) => {
            const x = (i * 100) / (current.length - 1) + '%'
            return (
              <div
                className="point-column"
                key={s.date}
                style={{ left: x, width: 100 / current.length + '%' }}
                onPointerEnter={() => setHover(i)}
              >
                <button
                  aria-label={displayDate(s.date, true) + ', ' + s.total + ' attendees'}
                  style={{ bottom: (s.total * 100) / scale + '%' }}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                  onClick={() => setHover(i)}
                />
                {(i % Math.ceil(period / 8) === 0 || i === current.length - 1) && (
                  <span className={'tick tick-' + i}>{displayDate(s.date)}</span>
                )}
              </div>
            )
          })}
          {selected !== undefined && (
            <div
              className="graph-tooltip"
              style={{ left: Math.max(10, Math.min(90, (selected * 100) / (current.length - 1))) + '%' }}
            >
              {displayDate(current[selected].date)} · {values[selected]} people
              {compare.length > 0 && <small>Prior period · {compare[selected]}</small>}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
export function Engagement({ renderCount }: { renderCount?: (index: number) => ReactNode }) {
  const { stats } = useChurch()
  const [help, setHelp] = useState(false)
  const total = stats.counts.reduce((a, b) => a + b, 0)
  let offset = 0
  return (
    <section className="surface engagement">
      <PanelTitle title="Member engagement">
        <button aria-label="How engagement is calculated" onClick={() => setHelp(!help)}>
          <Info size={17} />
        </button>
      </PanelTitle>
      {help ? (
        <div className="explainer">
          Across the last six recorded Sundays, excluding today, visitors, transfers and leave.
          {segments.map((s) => (
            <p key={s.label}>
              <b>{s.label}</b> · {s.description}
            </p>
          ))}
          <Button variant="link" size="sm" onClick={() => setHelp(false)}>
            Back to chart
          </Button>
        </div>
      ) : !total ? (
        <Empty>Six recorded Sundays are needed for engagement insights.</Empty>
      ) : (
        <>
          <div className="engagement-ring">
            <svg viewBox="0 0 132 132" aria-hidden>
              {segments.map((s, i) => {
                const share = (100 * stats.counts[i]) / total
                const start = offset
                offset += share
                return share ? (
                  <circle
                    key={s.label}
                    cx={66}
                    cy={66}
                    r={55}
                    pathLength={100}
                    stroke={s.color}
                    strokeWidth="17"
                    fill="none"
                    strokeDasharray={Math.max(0, share - (share === 100 ? 0 : 0.6)) + ' 100'}
                    strokeDashoffset={-start}
                  />
                ) : null
              })}
            </svg>
            <div>
              <b>{pct(stats.counts[0], total)}</b>
              <span>Consistent</span>
            </div>
          </div>
          <div className="segment-list">
            {segments.map((s, i) => (
              <div title={s.description} key={s.label}>
                <i style={{ background: s.color }} />
                {s.label}
                <b>{renderCount?.(i) ?? stats.counts[i]}</b>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  )
}
export function OpenTasks() {
  const { stats, open, go } = useChurch()
  const waiting = stats.open.filter(needsAcknowledgement).length
  return (
    <section className="surface">
      <PanelTitle title="Follow-up queue">
        <ViewAll page="Follow-up" />
      </PanelTitle>
      {waiting > 0 && (
        <button className="list-line" onClick={() => go('Follow-up', 'escalated')}>
          <span className="badge red">{waiting}</span>
          <strong>Escalations awaiting review</strong>
        </button>
      )}
      {!stats.open.length ? (
        <Empty>No open follow-ups.</Empty>
      ) : (
        stats.open.slice(0, 5).map((t) => {
          const m = stats.memberById.get(t.memberId),
            name = m ? fullName(m) : t.memberId
          return (
            <button className="list-line" key={t.id} onClick={() => open({ type: 'task', task: t })}>
              <Avatar name={name} />
              <span>
                <strong>{name}</strong>
                <small>{t.reason}</small>
              </span>
              <span
                className={'badge ' + (t.due < today() ? 'red' : t.due === today() ? 'amber' : 'grey')}
              >
                {t.due < today() ? 'Overdue' : t.due === today() ? 'Today' : displayDate(t.due)}
              </span>
            </button>
          )
        })
      )}
    </section>
  )
}
function FirstService() {
  const { data, open, go } = useChurch()
  const upcoming = data.events
    .filter((e) => e.date >= today())
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))[0]
  const count = data.members.length
  const ready = count > 0 && upcoming?.date === today()
  return (
    <section className="surface first-service">
      <div className="first-service-intro">
        <div>
          <h2>Prepare your first service</h2>
          <p>
            {ready
              ? 'Open attendance on each check-in device while connected. Check sync status before going offline.'
              : 'Start with your member list and schedule a service. Attendance reports will appear here after your first check-in.'}
          </p>
          {ready && (
            <Button onClick={() => go('Attendance', upcoming.id)}>
              <ScanLine />
              Open attendance
            </Button>
          )}
        </div>
        <Chapel />
      </div>
      <div className="first-service-step">
        <span>{count ? <Check /> : <Users />}</span>
        <div>
          <h3>
            {count
              ? count.toLocaleString() + ' ' + (count === 1 ? 'person registered' : 'people registered')
              : 'Build your directory'}
          </h3>
          <p>
            {count
              ? 'Open a profile to print or save a QR membership card.'
              : 'Add members individually or review a CSV file before importing it.'}
          </p>
        </div>
        <Button variant="outline" onClick={() => (count ? go('Members') : open({ type: 'import' }))}>
          {count ? 'View members' : 'Import CSV'}
          <ArrowRight />
        </Button>
      </div>
      <div className="first-service-step">
        <span>{upcoming ? <Check /> : <CalendarDays />}</span>
        <div>
          <h3>{upcoming ? upcoming.name : 'Schedule a service'}</h3>
          <p>
            {upcoming
              ? displayDate(upcoming.date) + ' · ' + upcoming.time + ' WAT'
              : 'Create a separate event for each service, even if two fall on the same day.'}
          </p>
        </div>
        <Button
          variant="outline"
          onClick={() => (upcoming ? go('Services') : open({ type: 'service' }))}
        >
          {upcoming ? 'View services' : 'Create service'}
          <ArrowRight />
        </Button>
      </div>
      {data.user.role === 'system' && (
        <div className="first-service-step">
          <span>
            <UserPlus />
          </span>
          <div>
            <h3>Set up your team</h3>
            <p>Give each officer a separate account with access to attendance.</p>
          </div>
          <Button variant="outline" onClick={() => go('Administration')}>
            Manage accounts
            <ArrowRight />
          </Button>
        </div>
      )}
    </section>
  )
}
function Shortcuts() {
  const { data, admin, manageCare, open, go, stats } = useChurch()
  const day = today()
  const scheduled = data.events
    .filter((event) => event.date === day && event.register?.status !== 'closed')
    .sort((a, b) => a.time.localeCompare(b.time))
  const overdue = stats.open.filter((task) => task.due < day).length
  return (
    <section className="workspace-shortcuts" aria-label="Quick actions">
      {admin && (
        <button onClick={() => open({ type: 'visitor' })}>
          <UserRoundPlus size={16} />
          Register a visitor
        </button>
      )}
      {admin && scheduled.length === 1 && (
        <button onClick={() => go('Attendance', scheduled[0].id)}>
          <ScanLine size={16} />
          Today's desk · {scheduled[0].time}
        </button>
      )}
      {admin && !scheduled.length && (
        <button onClick={() => open({ type: 'service' })}>
          <CalendarDays size={16} />
          Schedule a service
        </button>
      )}
      {admin && (data.portalPending ?? 0) > 0 && (
        <button onClick={() => go('Activity log')}>
          <ClipboardCheck size={16} />
          Member requests · {data.portalPending}
        </button>
      )}
      {manageCare && (
        <button onClick={() => go('Follow-up', 'overdue')}>
          <HeartHandshake size={16} />
          Overdue follow-ups · {overdue}
        </button>
      )}
      <button onClick={() => go('Reports', 'service')}>
        <ChartNoAxesCombined size={16} />
        Service reports
      </button>
      {!admin && (
        <button onClick={() => go('Members', 'visitors')}>
          <Users size={16} />
          Visitor list
        </button>
      )}
    </section>
  )
}
export function Overview() {
  const { data, admin, manageCare, open, go, stats } = useChurch()
  const { settings } = usePreferences()
  const [customizing, setCustomizing] = useState(false)
  const now = new Date(),
    hour = new Date(now.getTime() + 3600000).getUTCHours()
  const date = now.toLocaleDateString('en-GB', {
    timeZone: 'Africa/Lagos',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
  const recent = [...data.attendance].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5)
  return (
    <>
      <PageTitle
        title={
          'Good ' +
          (hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening') +
          ', ' +
          data.user.name.split(' ')[0]
        }
        subtitle={date}
      >
        <Button
          variant="outline"
          size="icon"
          aria-label="Customize overview"
          title="Customize overview"
          onClick={() => setCustomizing(true)}
        >
          <Settings2 />
        </Button>
        {admin ? (
          <>
            <Button variant="outline" onClick={() => open({ type: 'new' })}>
              <UserPlus />
              Add member
            </Button>
            <Button onClick={() => go('Attendance')}>
              <ScanLine />
              Check in
            </Button>
          </>
        ) : (
          <Button onClick={() => go('Reports')}>View reports</Button>
        )}
      </PageTitle>
      {customizing && (
        <Dialog title="Customize overview" onClose={() => setCustomizing(false)}>
          <PreferencesForm dashboard showSignals={manageCare} />
        </Dialog>
      )}
      {admin && !data.demo && !recent.length ? (
        <FirstService />
      ) : (
        <>
          {settings.shortcuts && <Shortcuts />}
          {settings.metrics && <Metrics />}
          {settings.charts && (
            <div className="dash-grid">
              <Trend />
              <Engagement />
            </div>
          )}
          {settings.signals && manageCare && (
            <section className="surface overview-signals">
              <div>
                <h3>Sunday participation</h3>
                <small>
                  {!stats.engagementTotals.scored
                    ? 'Participation needs six recorded Sundays since joining.'
                    : stats.engagementTotals.absent +
                      ' with no visits in six Sundays' +
                      (stats.engagement.some((row) => row.previous !== null)
                        ? ' · ' +
                          stats.engagementTotals.declining +
                          ' declining · ' +
                          stats.engagementTotals.improving +
                          ' improving'
                        : '')}
                </small>
              </div>
              <Button variant="outline" size="sm" onClick={() => go('Reports', 'engagement')}>
                Review engagement <ArrowRight />
              </Button>
              <Button variant="link" size="sm" onClick={() => go('Reports', 'intelligence')}>
                Attendance forecast
              </Button>
              <Button variant="link" size="sm" onClick={() => go('Reports', 'leadership')}>
                Leadership reports
              </Button>
            </section>
          )}
          {settings.recent && (
            <div className="dash-grid lower">
              <section className="surface">
                <PanelTitle title="Recent check-ins">
                  <ViewAll page="Attendance" />
                </PanelTitle>
                <CheckInList rows={recent} />
              </section>
              {manageCare ? (
                <OpenTasks />
              ) : (
                <section className="surface">
                  <PanelTitle title="Upcoming services">
                    <ViewAll page="Services" />
                  </PanelTitle>
                  {data.events
                    .filter((s) => s.date >= today())
                    .sort((a, b) => a.date.localeCompare(b.date))
                    .slice(0, 5)
                    .map((s) => (
                      <button key={s.id} className="list-line" onClick={() => go('Attendance', s.id)}>
                        <CalendarDays />
                        {s.name}
                        <small>{displayDate(s.date)}</small>
                      </button>
                    ))}
                  {!stats.eventById.size && <Empty>No services scheduled.</Empty>}
                </section>
              )}
            </div>
          )}
          {!settings.shortcuts &&
            !settings.metrics &&
            !settings.charts &&
            !(settings.signals && manageCare) &&
            !settings.recent && (
              <Empty>All sections are hidden. Choose Customize overview to restore them.</Empty>
            )}
        </>
      )}
    </>
  )
}
