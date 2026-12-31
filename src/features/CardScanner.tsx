import { useEffect, useRef, useState } from 'react'
import {
  Camera,
  CameraOff,
  CheckCircle2,
  CircleAlert,
  Info,
  QrCode,
  ScanLine,
  Volume2,
  VolumeX,
} from 'lucide-react'
import type { CheckIn } from '../../shared/types'
import { Button, useChurch } from '../components/common'
import { displayTime, fullName } from '../lib/analytics'
import { CameraScanner } from './CameraScanner'
import { useScanSignal } from './useScanSignal'

type Feedback = { tone: 'confirmed' | 'duplicate' | 'error'; title: string; detail: string }
const duplicate: Feedback = {
  tone: 'duplicate',
  title: 'Already checked in',
  detail: 'This card is recorded for this service.',
}

// Show only the information needed at the entrance. Detailed errors stay in the staff view.
function failure(reason: unknown, kiosk: boolean): Feedback {
  const message = reason instanceof Error ? reason.message : ''
  if (message.startsWith('Already checked in')) return duplicate
  if (message.startsWith('No eligible member'))
    return {
      tone: 'error',
      title: 'Card not recognized',
      detail: kiosk ? 'Ask the attendance officer for help.' : 'Check the card or use manual check-in.',
    }
  return {
    tone: 'error',
    title: 'Check-in not saved',
    detail: kiosk ? 'Please ask the attendance officer to try again.' : message || 'Please try again.',
  }
}

export function CardScanner({ eventId, kiosk = false }: { eventId: string; kiosk?: boolean }) {
  const { station, stats } = useChurch()
  const { sound, toggle, prepare, signal } = useScanSignal()
  const input = useRef<HTMLInputElement>(null)
  const latest = useRef(0)
  const [camera, setCamera] = useState(false)
  const [receipt, setNotice] = useState<CheckIn | Feedback>()

  function feedback(): Feedback | undefined {
    if (!receipt || 'tone' in receipt) return receipt
    const conflict = station.conflicts.find((row) => row.id === receipt.id)
    if (conflict?.status === 'duplicate') return duplicate
    if (conflict)
      return {
        tone: 'error',
        title: 'Check-in needs review',
        detail: kiosk
          ? 'Ask the attendance officer to verify this scan.'
          : 'Open sync status to review this check-in.',
      }
    const member = stats.memberById.get(receipt.memberId)
    const name = member?.firstName.trim().split(/\s+/)[0]
    const synced = stats.confirmedByEvent.get(eventId)?.has(receipt.memberId)
    const status = synced ? 'Synced' : station.online ? 'Waiting to sync' : 'Offline · Waiting to sync'
    return {
      tone: 'confirmed',
      title: kiosk ? (name ? 'Welcome, ' + name : 'Welcome') : 'Check-in saved',
      detail: kiosk
        ? synced
          ? 'Check-in synced.'
          : 'Saved on this device · ' + status
        : [member && fullName(member), displayTime(receipt.at), status].filter(Boolean).join(' · '),
    }
  }
  const notice = feedback()
  useEffect(() => {
    if (!receipt) return
    const timeout = window.setTimeout(() => setNotice(undefined), kiosk ? 2400 : 4000)
    return () => window.clearTimeout(timeout)
  }, [receipt, kiosk])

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
    if (kiosk) window.addEventListener('keydown', routeToScanner, true)
    document.addEventListener('visibilitychange', hide)
    return () => {
      latest.current++
      window.removeEventListener('keydown', routeToScanner, true)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [kiosk])

  async function scan(raw: string) {
    const token = raw.trim()
    if (!token || !station.canScan || document.visibilityState === 'hidden') return
    // Submit every card even if storage is still confirming a previous scan.
    const id = ++latest.current
    setNotice(undefined)
    try {
      const row = await station.checkIn(eventId, { token })
      if (id !== latest.current) return
      setNotice(row)
      signal()
    } catch (error) {
      if (id === latest.current) setNotice(failure(error, kiosk))
    }
  }

  const Icon =
    notice?.tone === 'confirmed' ? CheckCircle2 : notice?.tone === 'duplicate' ? Info : CircleAlert
  const Target = notice ? Icon : kiosk ? QrCode : ScanLine
  const controls = (
    <>
      <div className={(kiosk ? 'kiosk-stage ' : 'scanner-well ') + (notice?.tone ?? '')}>
        {camera ? (
          <CameraScanner scan={scan}>
            {notice && (
              <span className="scan-mark" aria-hidden>
                <Icon />
              </span>
            )}
          </CameraScanner>
        ) : (
          <div className={kiosk ? 'kiosk-target' : undefined} aria-hidden>
            <Target size={kiosk ? 66 : 44} />
          </div>
        )}
        <div
          className={kiosk ? 'kiosk-feedback' : 'scan-feedback'}
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          <h2>{notice?.title ?? 'Scan a membership card'}</h2>
          <p>
            {notice?.detail ??
              (camera
                ? 'Hold the QR code inside the frame.'
                : 'Use your camera or a connected QR scanner.')}
          </p>
        </div>
        <div className="scan-actions">
          <Button
            type="button"
            variant={kiosk ? 'outline' : 'default'}
            disabled={!station.canScan}
            aria-pressed={camera}
            onClick={() => {
              if (!camera) prepare()
              setCamera(!camera)
              if (kiosk) input.current?.focus({ preventScroll: true })
            }}
          >
            {camera ? <CameraOff /> : <Camera />}
            {camera ? 'Stop camera' : 'Start camera'}
          </Button>
          <Button
            type="button"
            variant="ghost"
            aria-label="Scan sound"
            aria-pressed={sound}
            onClick={() => {
              toggle()
              if (kiosk) input.current?.focus({ preventScroll: true })
            }}
          >
            {sound ? <Volume2 /> : <VolumeX />}
            {sound ? 'Sound on' : 'Sound off'}
          </Button>
        </div>
      </div>
      <form
        className={kiosk ? 'kiosk-reader' : 'scanner-form'}
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault()
          const field = input.current!
          const code = field.value
          field.value = ''
          field.focus({ preventScroll: true })
          prepare()
          void scan(code)
        }}
      >
        <div>
          {kiosk && <ScanLine size={19} />}
          <input
            ref={input}
            name="token"
            aria-label="QR scanner input"
            placeholder="Scan or paste a card code"
            type="password"
            inputMode={kiosk ? 'none' : undefined}
            autoFocus={kiosk}
            required
            maxLength={256}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <Button variant={kiosk ? 'default' : 'outline'} disabled={!station.canScan}>
          Check in
        </Button>
      </form>
    </>
  )
  return kiosk ? <div className="kiosk-card">{controls}</div> : controls
}
