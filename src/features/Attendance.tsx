import { Kiosk } from './kiosk'
import { LiveMonitor, DeskManager } from './stations'
import { useDeskActivity } from './stations/activity'
import { CardScanner } from './CardScanner'
import { scheduleLabel } from '../../shared/schedules'
import { departed } from '../../shared/types'
import { lazy, Suspense, useEffect, useState } from 'react'
import {
  CalendarPlus,
  FileUp,
  Maximize,
  Activity,
  Monitor,
  CheckCircle2,
  ClipboardPlus,
  ClipboardList,
  ScanLine,
  Users,
  WifiOff,
  History,
} from 'lucide-react'
import type { CheckIn, Service } from '../../shared/types'
import {
  Button,
  CheckInList,
  Dialog,
  Empty,
  PageTitle,
  Paginated,
  PanelTitle,
  SearchBox,
  useChurch,
} from '../components/common'
import {
  displayDate,
  displayTime,
  eventOrder,
  fullName,
  memberMatches,
  membershipId,
  today,
} from '../lib/analytics'
import { api, message } from '../lib/api'
import { stationName } from '../lib/offline'
import { registerLabel } from '../../shared/reconciliation'
import { Reconciliation } from './Reconciliation'
import { HouseholdCheckIn } from './HouseholdCheckIn'

export function KioskSession({ event, onExit }: { event: Service; onExit: () => void }) {
  useDeskActivity(event.date === today() ? event.id : undefined)
  return <Kiosk event={event} onExit={onExit} />
}

export function Attendance({ onKiosk }: { onKiosk: (eventId: string) => void }) {
  const [mode, setMode] = useState<'Desk' | 'Live monitor' | 'Stations'>('Desk')
  const { data, stats, selectedEvent, setSelectedEvent, station, admin, open, go } = useChurch()
  const [query, setQuery] = useState(''),
    [history, setHistory] = useState(false),
    [manual, setManual] = useState(false)
  const [notice, setNotice] = useState<{ text: string; ok: boolean }>()
  const [filter, setFilter] = useState('')
  const [review, setReview] = useState(false)
  const [household, setHousehold] = useState('')
  const services = [...data.events].sort(eventOrder)
  const current = services.filter((e) => e.date === today())
  const canCheckIn = admin || data.user.role === 'attendance'
  const fallback =
    current.length > 1
      ? undefined
      : (current[0] ?? services.find((s) => s.date < today()) ?? services[0])
  const picked = stats.eventById.get(selectedEvent)
  const event = station.online
    ? (picked ?? fallback)
    : (current.find((s) => s.id === selectedEvent) ?? (current.length === 1 ? current[0] : undefined))
  useEffect(() => {
    if (!station.online) setHistory(false)
  }, [station.online])
  useEffect(() => {
    if (!selectedEvent && event?.date === today()) setSelectedEvent(event.id)
  }, [selectedEvent, event?.id])
  const isToday = event?.date === today()
  const closed = event?.register?.status === 'closed'
  const active = !!event && isToday && canCheckIn && !history && mode === 'Desk' && !closed
  const delayed = useDeskActivity(active ? event.id : undefined)
  const paused = data.desk?.paused
  const monitor = mode === 'Live monitor'
  function switchView(next: typeof mode) {
    setHistory(false)
    setNotice(undefined)
    setMode(next)
  }
  const rows =
    mode !== 'Desk'
      ? []
      : data.attendance
          .filter(
            (r) =>
              (history || r.eventId === event?.id) &&
              (!filter ||
                (!!stats.memberById.get(r.memberId) &&
                  memberMatches(stats.memberById.get(r.memberId)!, filter))),
          )
          .sort((a, b) => b.at.localeCompare(a.at))
  async function checkIn(memberId: string) {
    if (!event) return
    try {
      const record = await station.checkIn(event.id, { memberId })
      const person = stats.memberById.get(record.memberId)
      setNotice({
        text:
          (person ? fullName(person) : record.memberId) +
          ' · ' +
          displayTime(record.at) +
          ' · Saved on this device',
        ok: true,
      })
      setQuery('')
    } catch (e) {
      setNotice({ text: message(e), ok: false })
    }
  }
  const showCorrection = station.online && canCheckIn
  return (
    <>
      <PageTitle
        title="Attendance"
        subtitle={
          canCheckIn
            ? paused || station.canScan
              ? (data.desk?.name ?? stationName()) + ' · West Africa Time'
              : 'Preparing secure local storage…'
            : 'Service attendance history'
        }
      >
        {showCorrection && (
          <Button variant="outline" onClick={() => open({ type: 'correction', eventId: event?.id })}>
            <ClipboardPlus />
            {admin && !closed ? 'Add missing check-in' : 'Request correction'}
          </Button>
        )}
        {admin && (
          <Button onClick={() => open({ type: 'service' })}>
            <CalendarPlus />
            New service
          </Button>
        )}
      </PageTitle>
      {admin && event && review && (
        <Reconciliation key={event.id} event={event} onClose={() => setReview(false)} />
      )}
      {admin && event && active && household && (
        <HouseholdCheckIn
          key={event.id}
          event={event}
          household={household}
          onClose={() => setHousehold('')}
        />
      )}
      <div className="tabs attendance-tabs" role="group" aria-label="Attendance views">
        <button aria-pressed={mode === 'Desk'} onClick={() => switchView('Desk')}>
          <ScanLine />
          {canCheckIn ? 'Desk' : 'Records'}
        </button>
        <button aria-pressed={monitor} onClick={() => switchView('Live monitor')}>
          <Activity />
          Live monitor
        </button>
        {admin && (
          <button aria-pressed={mode === 'Stations'} onClick={() => switchView('Stations')}>
            <Monitor />
            Stations
          </button>
        )}
      </div>
      {paused && (
        <p role="status" className="callout warning">
          Station paused. Saved check-ins will sync when an administrator resumes this station.
        </p>
      )}
      {delayed && (
        <p role="status" className="callout warning">
          Station status updates are delayed. Check the connection.
        </p>
      )}
      {!station.online && (
        <div className="callout warning">
          <WifiOff size={18} /> Offline check-in · {station.pending.length} pending. Keep this device
          signed in to sync when reconnected.
        </div>
      )}
      {mode === 'Stations' && admin ? (
        <DeskManager />
      ) : (
        <>
          <section className="surface">
            <div className="toolbar">
              <select
                className="grow-select"
                aria-label="Service"
                value={history ? 'history' : event?.id || ''}
                onChange={(e) => {
                  setHistory(e.target.value === 'history')
                  if (e.target.value !== 'history') setSelectedEvent(e.target.value)
                  setNotice(undefined)
                  setFilter('')
                }}
              >
                {!event && (
                  <option value="">
                    {current.length > 1 ? 'Choose today’s service' : 'No services available'}
                  </option>
                )}
                {station.online && !monitor && <option value="history">All attendance history</option>}
                {services
                  .filter((s) => station.online || s.date === today())
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} · {s.date === today() ? 'Today' : displayDate(s.date, true)} · {s.time}
                    </option>
                  ))}
              </select>
              {event && !history && event.date <= today() && (
                <>
                  <span className="badge">{registerLabel(event, today())}</span>
                  {admin && station.online && (
                    <Button variant="outline" onClick={() => setReview(true)}>
                      {closed ? 'Review register' : 'Reconcile'}
                    </Button>
                  )}
                </>
              )}
              {active && !paused && (
                <Button
                  variant="outline"
                  disabled={!station.canScan}
                  title="For a staffed entrance only. Exit kiosk returns to this account."
                  onClick={() => onKiosk(event.id)}
                >
                  <Maximize />
                  Start kiosk
                </Button>
              )}
              {!monitor && (
                <>
                  {!history &&
                    event &&
                    event.date <= today() &&
                    station.online &&
                    data.user.role !== 'attendance' && (
                      <Button
                        variant="outline"
                        onClick={() => go('Reports', 'service/' + encodeURIComponent(event.id))}
                      >
                        <ClipboardList />
                        View report
                      </Button>
                    )}
                  <span className="count">
                    <Users size={17} />
                    {history
                      ? data.attendance.length
                      : (event && stats.byEvent.get(event.id)?.size) || 0}{' '}
                    {history ? 'check-ins' : 'present'}
                  </span>
                  {station.online && (
                    <Button
                      variant="outline"
                      onClick={() => {
                        setHistory(!history)
                        setNotice(undefined)
                        if (history)
                          setSelectedEvent(current.find((s) => s.id === selectedEvent)?.id || '')
                        setFilter('')
                      }}
                    >
                      <History />
                      {history ? 'Today' : 'History'}
                    </Button>
                  )}
                </>
              )}
            </div>
            {active && !paused ? (
              <div className="checkin-area">
                <div className="tabs">
                  <button
                    aria-pressed={!manual}
                    onClick={() => {
                      setManual(false)
                      setNotice(undefined)
                    }}
                  >
                    <ScanLine />
                    QR scanner
                  </button>
                  <button
                    aria-pressed={manual}
                    onClick={() => {
                      setManual(true)
                      setNotice(undefined)
                    }}
                  >
                    <Users />
                    Manual check-in
                  </button>
                </div>
                {manual ? (
                  <>
                    <SearchBox
                      value={query}
                      onChange={setQuery}
                      placeholder="Enter a name or member ID…"
                    />
                    <div className="match-list">
                      {query.trim() && (
                        <Paginated
                          limit={5}
                          items={data.members.filter((m) => !departed(m) && memberMatches(m, query))}
                          render={(matches) => (
                            <>
                              {matches.map((m) => (
                                <div className="mini-line" key={m.id}>
                                  <div>
                                    <b>{fullName(m)}</b>
                                    <small>
                                      {membershipId(m)} · {m.department || m.status}
                                    </small>
                                  </div>
                                  {admin && m.household && (
                                    <Button
                                      variant="link"
                                      size="sm"
                                      onClick={() => setHousehold(m.household!)}
                                    >
                                      Household
                                    </Button>
                                  )}
                                  <Button
                                    size="sm"
                                    disabled={!station.canScan || stats.byEvent.get(event.id)?.has(m.id)}
                                    onClick={() => checkIn(m.id)}
                                  >
                                    {stats.byEvent.get(event.id)?.has(m.id) ? 'Present' : 'Check in'}
                                  </Button>
                                </div>
                              ))}
                            </>
                          )}
                        />
                      )}
                    </div>
                  </>
                ) : (
                  <CardScanner key={event.id} eventId={event.id} />
                )}
                {manual && notice && (
                  <div role="status" className={'callout ' + (notice.ok ? '' : 'warning')}>
                    {notice.ok && <CheckCircle2 size={18} />}
                    {notice.text}
                  </div>
                )}
              </div>
            ) : (
              !history &&
              !monitor &&
              !paused &&
              canCheckIn && (
                <Empty>
                  {closed
                    ? 'Register closed. Submit a correction for missing or incorrect check-ins.'
                    : !current.length
                      ? 'No service is scheduled today.'
                      : 'Choose a service taking place today to check in.'}
                </Empty>
              )
            )}
          </section>
          {monitor ? (
            event ? (
              <LiveMonitor event={event} />
            ) : (
              <section className="surface">
                <Empty>Choose a service to see its attendance.</Empty>
              </section>
            )
          ) : (
            <section className="surface">
              <PanelTitle title={history ? 'Attendance history' : 'Check-ins'}>
                <SearchBox value={filter} onChange={setFilter} placeholder="Filter check-ins…" />
              </PanelTitle>
              <Paginated
                key={(history ? 'history' : event?.id) + filter}
                items={rows}
                render={(subset) => <CheckInList rows={subset} allowCorrection={showCorrection} />}
              />
            </section>
          )}
        </>
      )}
    </>
  )
}

const HistoryImportDialog = lazy(() =>
  import('./history-import').then((m) => ({ default: m.HistoryImportDialog })),
)
export function Services() {
  const [importing, setImporting] = useState(false)
  const { data, stats, admin, open, go, station } = useChurch()
  const [past, setPast] = useState(false)
  const [review, setReview] = useState<Service>()
  const [unclosed, setUnclosed] = useState(false)
  const needsReview = data.events.filter(
    (s) =>
      s.date < today() &&
      s.register?.status !== 'closed' &&
      (s.register || stats.confirmedByEvent.has(s.id)),
  )
  const list = (unclosed ? needsReview : data.events.filter((s) => s.date < today() === past)).sort(
    (a, b) => (past ? eventOrder(a, b) : eventOrder(b, a)),
  )
  return (
    <>
      {admin && importing && (
        <Suspense fallback={<p role="status">Opening import…</p>}>
          <HistoryImportDialog onClose={() => setImporting(false)} />
        </Suspense>
      )}
      {admin && review && (
        <Reconciliation key={review.id} event={review} onClose={() => setReview(undefined)} />
      )}
      <PageTitle title="Services & events" subtitle="All service times are in West Africa Time.">
        {admin && (
          <Button variant="outline" onClick={() => setImporting(true)} disabled={!station.online}>
            <FileUp />
            Import attendance
          </Button>
        )}
        {admin && (
          <Button onClick={() => open({ type: 'service' })}>
            <CalendarPlus />
            New service
          </Button>
        )}
      </PageTitle>
      <section className="surface">
        <div className="toolbar">
          <div className="tabs">
            <button
              aria-pressed={!past}
              onClick={() => {
                setPast(false)
                setUnclosed(false)
              }}
            >
              Upcoming
            </button>
            <button
              aria-pressed={past && !unclosed}
              onClick={() => {
                setPast(true)
                setUnclosed(false)
              }}
            >
              Past services
            </button>
          </div>
          {admin && (needsReview.length > 0 || unclosed) && (
            <Button
              variant="outline"
              aria-pressed={unclosed}
              onClick={() => {
                setPast(true)
                setUnclosed(!unclosed)
              }}
            >
              Awaiting closure ({needsReview.length})
            </Button>
          )}
        </div>
        <Paginated
          key={unclosed ? 'unclosed' : String(past)}
          items={list}
          render={(items) => (
            <div className="scroll-table">
              <table>
                <thead>
                  <tr>
                    <th>Service</th>
                    <th>Date</th>
                    <th>Time</th>
                    <th>Present</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <b>{s.name}</b>
                        <small>
                          {s.type}
                          {s.unit ? ' · ' + s.unit : ''}
                          {s.frequency ? ' · ' + scheduleLabel(s) : ''}
                          {s.attendanceTarget ? ' · Target ' + s.attendanceTarget : ''}
                        </small>
                      </td>
                      <td>{displayDate(s.date, true)}</td>
                      <td>{s.time}</td>
                      <td>
                        {stats.byEvent.get(s.id)?.size || 0}
                        <small>{registerLabel(s, today())}</small>
                      </td>
                      <td>
                        {admin && station.online && s.date <= today() && (
                          <Button size="sm" variant="link" onClick={() => setReview(s)}>
                            {s.register?.status === 'closed' ? 'Review register' : 'Reconcile'}
                          </Button>
                        )}
                        {s.date <= today() && (
                          <Button
                            size="sm"
                            variant="link"
                            onClick={() => go('Reports', 'service/' + encodeURIComponent(s.id))}
                          >
                            View report
                          </Button>
                        )}
                        {admin && station.online && s.date > today() && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => open({ type: 'service', service: s })}
                          >
                            Manage
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant={s.date === today() ? 'default' : 'outline'}
                          onClick={() => go('Attendance', s.id)}
                        >
                          {s.date === today() && admin && s.register?.status !== 'closed'
                            ? 'Check in'
                            : 'Attendance'}
                        </Button>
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

export function CorrectionDialog({ eventId, record }: { eventId?: string; record?: CheckIn }) {
  const { data, stats, admin, close, station, notify } = useChurch()
  const [error, setError] = useState('')
  const services = data.events.filter((e) => e.date <= today()).sort(eventOrder)
  const [service, setService] = useState(
    record?.eventId ?? services.find((s) => s.id === eventId)?.id ?? services[0]?.id,
  )
  const closed = !!service && stats.eventById.get(service)?.register?.status === 'closed'
  const apply = admin && !closed
  return (
    <Dialog title={apply ? 'Correct attendance' : 'Request correction'} onClose={close}>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault()
          const form = Object.fromEntries(new FormData(e.currentTarget))
          try {
            const result = await api<{ requested: boolean }>(
              'corrections',
              record
                ? {
                    action: 'remove',
                    memberId: record.memberId,
                    eventId: record.eventId,
                    attendanceId: record.id,
                    reason: form.reason,
                  }
                : { action: 'add', ...form },
            )
            await station.reload()
            close()
            notify(
              result.requested
                ? 'Request recorded for administrator review.'
                : 'Correction saved to the activity log.',
            )
          } catch (e) {
            setError(message(e))
          }
        }}
      >
        {record ? (
          <p>
            Remove the check-in for{' '}
            <b>{stats.memberById.get(record.memberId)?.publicId ?? record.memberId}</b> at{' '}
            {displayTime(record.at)} on{' '}
            {displayDate(new Date(Date.parse(record.at) + 3600000).toISOString().slice(0, 10), true)}.
            The original record stays in the audit history.
          </p>
        ) : (
          <>
            <label>
              Service
              <select
                name="eventId"
                required
                value={service || ''}
                onChange={(e) => setService(e.target.value)}
              >
                {services.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name} · {e.date} · {e.time}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Missing attendee
              <select required name="memberId" defaultValue="">
                <option value="">Select a person</option>
                {data.members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {fullName(m)} · {membershipId(m)}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        {closed && (
          <p className="callout warning">
            This register is closed. An administrator must approve the request in Activity log.
          </p>
        )}
        <label>
          Reason for correction
          <textarea name="reason" required maxLength={500} />
        </label>
        {error && <p role="alert">{error}</p>}
        <Button>{apply ? (record ? 'Remove check-in' : 'Add check-in') : 'Submit request'}</Button>
      </form>
    </Dialog>
  )
}
