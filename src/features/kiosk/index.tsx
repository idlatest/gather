import { useLayoutEffect, useRef, useState } from 'react'
import {
  Church,
  CircleAlert,
  CloudCheck,
  CloudOff,
  LogOut,
  Maximize,
  Minimize,
  Monitor,
  PauseCircle,
  RefreshCw,
} from 'lucide-react'
import type { Service } from '../../../shared/types'
import { Button, useChurch } from '../../components/common'
import { displayDate, today } from '../../lib/analytics'
import { stationName } from '../../lib/offline'
import { CardScanner } from '../CardScanner'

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
  const available = event.date === today() && event.register?.status !== 'closed'
  const allowed = (admin || data.user.role === 'attendance') && available && !paused && station.canScan
  // Suppress staff shortcuts before the kiosk's first interactive frame,
  // including when the scanner is restored from the offline roster.
  useLayoutEffect(() => {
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
          <CardScanner key={event.id} eventId={event.id} kiosk />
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
