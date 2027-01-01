import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import type { Service } from '../../shared/types'
import { difference, type RegisterReview, type Headcount } from '../../shared/reconciliation'
import { Button, Dialog, useChurch } from '../components/common'
import { api, message } from '../lib/api'
import { displayDate, displayTime } from '../lib/analytics'

const fields = [
  ['physical', 'Physical headcount'],
  ['unregisteredVisitors', 'Unregistered visitors'],
  ['anonymous', 'Other anonymous attendees'],
] as const

function values(counts?: Headcount) {
  return {
    physical: counts ? String(counts.physical) : '',
    anonymous: String(counts?.anonymous ?? 0),
    unregisteredVisitors: String(counts?.unregisteredVisitors ?? 0),
  }
}

export function Reconciliation({ event, onClose }: { event: Service; onClose: () => void }) {
  const { admin, station, notify, go } = useChurch()
  const path = 'events/' + encodeURIComponent(event.id) + '/register'
  const [review, setReview] = useState<RegisterReview>()
  const [inputs, setInputs] = useState(() => values())
  const [reason, setReason] = useState('')
  const [verified, verify] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [refresh, reload] = useState(0)
  useEffect(() => {
    if (!admin) return
    let active = true
    setReview(undefined)
    setError('')
    verify(false)
    api<RegisterReview>(path)
      .then((r) => {
        if (!active) return
        setReview(r)
        setInputs(values(r.counts))
        setReason('')
      })
      .catch((e) => {
        if (active) setError(message(e))
      })
    return () => {
      active = false
    }
  }, [path, refresh, admin])
  if (!admin) return null
  const counts = {
    physical: Number(inputs.physical),
    anonymous: Number(inputs.anonymous),
    unregisteredVisitors: Number(inputs.unregisteredVisitors),
  }
  const valid =
    Object.values(inputs).every((s) => /^\d+$/.test(s) && Number(s) <= 1000000) &&
    counts.physical >= counts.anonymous + counts.unregisteredVisitors
  const changed = !review?.counts || fields.some(([k]) => review.counts?.[k] !== counts[k])
  const total = review ? review.qr + review.manual : 0
  const gap = difference(counts, total)
  const closed = review?.status === 'closed'
  const pending = station.pending.filter((scan) => scan.eventId === event.id).length
  const waiting = pending > 0 || review?.stations.some((item) => item.pending > 0)
  const blocked = !station.online || busy
  async function submit(action: 'reconcile' | 'close' | 'reopen') {
    if (!review || blocked) return
    setBusy(true)
    setError('')
    try {
      const details =
        action === 'reconcile'
          ? { counts }
          : action === 'reopen'
            ? { reason: reason.trim() }
            : {
                qr: review.qr,
                manual: review.manual,
                checkedStations: verified,
                reason: reason.trim() || undefined,
              }
      const next = await api<RegisterReview>(path, { action, version: review.version, ...details })
      setReview(next)
      setInputs(values(next.counts))
      verify(false)
      setReason('')
      await station.reload()
      notify(
        action === 'close'
          ? 'Register closed.'
          : action === 'reopen'
            ? 'Register reopened.'
            : 'Headcount saved.',
      )
      if (action === 'close') onClose()
    } catch (e) {
      verify(false)
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      title="Reconcile attendance"
      wide
      onClose={() => {
        if (!busy) onClose()
      }}
    >
      <div className="stack reconcile">
        <div className="reconcile-top">
          <div>
            <h3>{event.name}</h3>
            <small>
              {displayDate(event.date, true)} · {event.time} WAT
              {review &&
                ' · ' + (closed ? 'Closed' : review.counts ? 'Reconciliation' : 'Awaiting headcount')}
            </small>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={blocked || (!review && !error)}
            onClick={() => reload((n) => n + 1)}
          >
            <RefreshCw /> Refresh totals
          </Button>
        </div>
        {!station.online && <p role="alert">Reconnect before updating the register.</p>}
        {!review && !error && <p role="status">Checking station queues and attendance…</p>}
        {review && (
          <>
            <div className="reconcile-metrics">
              <span>
                <strong>{total}</strong>Confirmed
              </span>
              <span>
                <strong>{review.qr}</strong>QR
              </span>
              <span>
                <strong>{review.manual}</strong>Manual
              </span>
              <span>
                <strong>{review.corrections}</strong>Corrections pending
              </span>
            </div>
            <p>
              Count everyone present in the physical headcount. The other two fields are separate groups
              of people without a recorded check-in. Count each person once.
            </p>
            <div className="reconcile-counts">
              {fields.map(([key, label]) => (
                <label key={key}>
                  {label}
                  <input
                    type="number"
                    min={0}
                    max={1000000}
                    inputMode="numeric"
                    required
                    value={inputs[key]}
                    disabled={blocked || closed}
                    onChange={(e) => {
                      verify(false)
                      setInputs({ ...inputs, [key]: e.target.value })
                    }}
                  />
                </label>
              ))}
            </div>
            {valid ? (
              <p className={'callout' + (gap ? ' warning' : '')} role="status">
                {gap > 0
                  ? gap + ' people unaccounted for.'
                  : gap < 0
                    ? -gap + ' more recorded than counted.'
                    : 'Headcount matches.'}{' '}
                Only individual check-ins count toward participation.
              </p>
            ) : inputs.physical ? (
              <p role="alert">
                Enter whole counts. The two additional groups together cannot exceed the headcount.
              </p>
            ) : null}
            <div>
              <h3>Station readiness</h3>
              {review.stations.map((s) => (
                <div className="mini-line" key={s.name}>
                  <span>
                    {s.name}
                    {s.paused && ' · Paused'}
                  </span>
                  <span>{s.pending} pending</span>
                  <small>
                    {Date.now() - Date.parse(s.lastSeen) > 40000 ? 'Stale signal' : 'Last signal'} ·{' '}
                    {displayTime(s.lastSeen)} WAT
                  </small>
                </div>
              ))}
              {!review.stations.length && (
                <p>No station reports for this service. Check every device directly.</p>
              )}
              <small>
                Queues cover all services on each device. Offline stations may be missing or out of date.
                Refreshing totals restores the saved headcount.
              </small>
            </div>
            {!!waiting && (
              <p className="callout warning">
                Sync pending scans on every station and refresh totals before closing.
              </p>
            )}
            {review.corrections > 0 && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  onClose()
                  go('Activity log')
                }}
              >
                Review correction requests ({review.corrections})
              </Button>
            )}
            {closed ? (
              <p>
                New check-ins are locked. Corrections and late uploads require approval. Reopen only to
                resume collection or revise the headcount.
              </p>
            ) : null}
            {(closed || (!changed && !!gap)) && (
              <label>
                {closed ? 'Reason for reopening' : 'Reason for the difference'}
                <textarea
                  required
                  maxLength={500}
                  value={reason}
                  disabled={blocked}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
            )}
            {!closed && !changed && (
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={verified}
                  onChange={(e) => verify(e.target.checked)}
                  disabled={blocked || !!waiting || review.corrections > 0}
                />
                I checked all stations, including offline devices. Every queue is clear and I have
                verified the totals.
              </label>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        {review && (
          <div className="actions">
            <Button variant="outline" disabled={busy} onClick={onClose}>
              Done
            </Button>
            {closed ? (
              <Button disabled={blocked || !reason.trim()} onClick={() => void submit('reopen')}>
                Reopen register
              </Button>
            ) : changed ? (
              <Button disabled={blocked || !valid} onClick={() => void submit('reconcile')}>
                Save headcount
              </Button>
            ) : (
              <Button
                disabled={
                  blocked || !!waiting || !!review.corrections || !verified || (!!gap && !reason.trim())
                }
                onClick={() => void submit('close')}
              >
                Close register
              </Button>
            )}
          </div>
        )}
      </div>
    </Dialog>
  )
}
