import { useEffect, useRef, useState } from 'react'
import {
  Camera,
  CameraOff,
  CheckCircle2,
  Church,
  CircleAlert,
  CloudCheck,
  CloudOff,
  Info,
  LogOut,
  Maximize,
  Minimize,
  Monitor,
  PauseCircle,
  QrCode,
  RefreshCw,
  ScanLine,
} from 'lucide-react'
import type { Service } from '../../../shared/types'
import { Button, useChurch } from '../../components/common'
import { displayDate, today } from '../../lib/analytics'
import { stationName } from '../../lib/offline'
import { CameraScanner } from '../CameraScanner'

type Feedback = { tone: 'confirmed' | 'duplicate' | 'error'; title: string; detail: string; id?: string }
const duplicate: Feedback = {
  tone: 'duplicate',
  title: 'Already checked in',
  detail: 'This card is recorded for this service.',
}

// Show only the information needed at the entrance. Detailed errors stay in the staff view.
function failure(reason: unknown): Feedback {
  const message = reason instanceof Error ? reason.message : ''
  if (message.startsWith('Already checked in')) return duplicate
  if (message.startsWith('No eligible member'))
    return {
      tone: 'error',
      title: 'Card not recognized',
      detail: 'Ask the attendance officer for help.',
    }
  return {
    tone: 'error',
    title: 'Check-in not saved',
    detail: 'Please ask the attendance officer to try again.',
  }
}

function Capture({ eventId }: { eventId: string }) {
  const { station, stats } = useChurch()
  const input = useRef<HTMLInputElement>(null)
  const latest = useRef(0)
  const [camera, setCamera] = useState(false)
  const [receipt, setNotice] = useState<Feedback>()
  const conflict = receipt?.id && station.conflicts.find((row) => row.id === receipt.id)
  const notice = !conflict
    ? receipt
    : conflict.status === 'duplicate'
      ? duplicate
      : {
          tone: 'error',
          title: 'Check-in needs review',
          detail: 'Ask the attendance officer to verify this scan.',
        }
  useEffect(() => {
    if (!receipt) return
    const timeout = window.setTimeout(() => setNotice(undefined), 2400)
    return () => window.clearTimeout(timeout)
  }, [receipt])

  useEffect(() => {
    // A keyboard-wedge scanner should keep working after a button or the background was tapped.
    function routeToScanner(event: KeyboardEvent) {
      const field = input.current
      if (
        !field ||
        event.target === field ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.isComposing ||
        event.key.length !== 1 ||
        !event.key.trim()
      )
        return
      event.preventDefault()
      field.focus({ preventScroll: true })
      field.value = event.key
    }
    function hide() {
      if (document.visibilityState === 'hidden') {
        latest.current++
        setCamera(false)
        setNotice(undefined)
        if (input.current) input.current.value = ''
      }
    }
    window.addEventListener('keydown', routeToScanner, true)
    document.addEventListener('visibilitychange', hide)
    return () => {
      window.removeEventListener('keydown', routeToScanner, true)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [])

  async function scan(raw: string) {
    const token = raw.trim()
    if (!token || document.visibilityState === 'hidden') return
    // Submit every card even if storage is still confirming a previous scan.
    const id = ++latest.current
    setNotice(undefined)
    try {
      const row = await station.checkIn(eventId, { token })
      if (id !== latest.current) return
      const name = stats.memberById.get(row.memberId)?.firstName.trim().split(/\s+/)[0]
      setNotice({
        id: row.id,
        tone: 'confirmed',
        title: name ? 'Welcome, ' + name : 'Welcome',
        detail: 'Check-in saved on this device.',
      })
    } catch (error) {
      if (id === latest.current) setNotice(failure(error))
    }
  }

  const Icon =
    notice?.tone === 'confirmed' ? CheckCircle2 : notice?.tone === 'duplicate' ? Info : CircleAlert
  return (
    <div className="kiosk-card">
      <div className={'kiosk-stage ' + (notice?.tone ?? '')}>
        {camera ? (
          <CameraScanner scan={scan} />
        ) : (
          <div className="kiosk-target" aria-hidden>
            {notice ? <Icon size={66} /> : <QrCode size={66} />}
          </div>
        )}
        <div className="kiosk-feedback" role="status" aria-live="polite" aria-atomic="true">
          <h2>
            {camera && notice && <Icon size={23} />}
            {notice?.title ?? 'Scan a membership card'}
          </h2>
          <p>
            {notice?.detail ??
              (camera
                ? 'Hold the QR code inside the frame.'
                : 'Use a connected scanner or start the camera.')}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          aria-pressed={camera}
          onClick={() => {
            setCamera(!camera)
            input.current?.focus({ preventScroll: true })
          }}
        >
          {camera ? (
            <>
              <CameraOff />
              Stop camera
            </>
          ) : (
            <>
              <Camera />
              Start camera
            </>
          )}
        </Button>
      </div>
      <form
        className="kiosk-reader"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault()
          const field = input.current!
          const code = field.value
          field.value = ''
          field.focus({ preventScroll: true })
          void scan(code)
        }}
      >
        <div>
          <ScanLine size={19} />
          <input
            ref={input}
            aria-label="QR scanner input"
            placeholder="Scan or paste a card code"
            type="password"
            inputMode="none"
            autoFocus
            required
            maxLength={256}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <Button>Check in</Button>
      </form>
    </div>
  )
}

function StationStatus() {
  const { station, data } = useChurch()
  const { online, busy, pending, error, conflicts } = station
  const problem = data.desk?.paused
    ? 'Sync paused'
    : !station.canScan
      ? 'Station unavailable'
      : error
        ? 'Sync paused'
        : conflicts.length
          ? 'Review needed'
          : ''
  const warning = problem || !online
  const Icon = !online
    ? CloudOff
    : problem
      ? CircleAlert
      : busy || pending.length
        ? RefreshCw
        : CloudCheck
  const state = !online
    ? 'Offline'
    : problem || (busy ? 'Syncing' : pending.length ? 'Online' : 'All synced')
  return (
    <div className="kiosk-status">
      <span className="kiosk-station">
        <Monitor size={17} />
        {data.desk?.name ?? stationName()}
      </span>
      <div className={'kiosk-connection' + (warning ? ' warning' : '')}>
        <div role="status">
          <strong>
            <Icon className={busy && !warning ? 'spin' : ''} size={17} />
            {state}
            {(pending.length > 0 || !online) && ' · ' + pending.length + ' pending'}
          </strong>
          {conflicts.length > 0 && <small>Ask the officer to review sync issues in Attendance.</small>}
          {error && (
            <small>
              {error.startsWith('Offline reload')
                ? 'Keep this tab open while offline.'
                : 'Check the connection or ask the officer for help.'}
            </small>
          )}
          {!error && (!online || pending.length > 0) && (
            <small>Keep this station signed in until all check-ins sync.</small>
          )}
        </div>
        {(error || !online || pending.length > 0 || !station.canScan || data.desk?.paused) && (
          <Button disabled={busy} size="sm" variant="outline" onClick={() => void station.sync(true)}>
            <RefreshCw />
            Retry sync
          </Button>
        )}
      </div>
    </div>
  )
}

export function Kiosk({ event, onExit }: { event: Service; onExit: () => void }) {
  const { station, data, church, admin } = useChurch()
  const root = useRef<HTMLElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [screenError, setScreenError] = useState(false)
  const paused = data.desk?.paused
  const available = event.date === today()
  const allowed = (admin || data.user.role === 'attendance') && available && !paused && station.canScan
  useEffect(() => {
    function changed() {
      setExpanded(document.fullscreenElement === root.current)
    }
    function suppressSearch(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    document.addEventListener('fullscreenchange', changed)
    window.addEventListener('keydown', suppressSearch, true)
    return () => {
      document.removeEventListener('fullscreenchange', changed)
      window.removeEventListener('keydown', suppressSearch, true)
    }
  }, [])

  return (
    <section className="kiosk" aria-label="Attendance kiosk" ref={root}>
      <header className="kiosk-bar">
        <div className="kiosk-church">
          {data.branding?.logo ? <img alt="" src={data.branding.logo} /> : <Church size={25} />}
          <strong>{church}</strong>
        </div>
        <div className="kiosk-actions">
          {typeof document !== 'undefined' && document.fullscreenEnabled && (
            <Button
              size="icon"
              variant="ghost"
              aria-label={expanded ? 'Leave full screen' : 'Full screen'}
              onClick={async () => {
                setScreenError(false)
                try {
                  if (expanded) await document.exitFullscreen()
                  else await root.current?.requestFullscreen()
                } catch {
                  setScreenError(true)
                }
              }}
            >
              {expanded ? <Minimize /> : <Maximize />}
            </Button>
          )}
          <Button variant="outline" onClick={onExit}>
            <LogOut />
            Exit kiosk
          </Button>
        </div>
      </header>
      <div className="kiosk-main">
        {screenError && <p role="alert">Full screen is unavailable. You can still check in here.</p>}
        <div className="kiosk-service">
          <h1>{event.name}</h1>
          <p>
            {displayDate(event.date, true)} · {event.time} WAT
          </p>
        </div>
        {allowed ? (
          <Capture key={event.id} eventId={event.id} />
        ) : (
          <div role="status" className="kiosk-card kiosk-paused">
            <PauseCircle size={45} />
            <h2>{paused ? 'Station paused' : !available ? 'Service closed' : 'Check-in unavailable'}</h2>
            <p>
              {paused
                ? 'Ask an administrator to resume this station.'
                : !available
                  ? 'Exit the kiosk to select a service for today.'
                  : 'Ask the attendance officer to check this station.'}
            </p>
          </div>
        )}
        {allowed && (
          <p className="kiosk-manual">No card? Ask the attendance officer for manual check-in.</p>
        )}
      </div>
      <StationStatus />
    </section>
  )
}
