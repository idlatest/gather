import { useEffect, useMemo, useState } from 'react'
import { Activity, Monitor, PencilLine, PauseCircle, PlayCircle, RefreshCw } from 'lucide-react'
import type { DeskStatus, Service } from '../../../shared/types'
import { Button, Dialog, Empty, PanelTitle, useChurch } from '../../components/common'
import { displayTime, today } from '../../lib/analytics'
import { api, message } from '../../lib/api'
import { serviceTotals } from './totals'

const wat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})
const seen = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

export function LiveMonitor({ event }: { event: Service }) {
  const { station, data } = useChurch()
  const { checkedAt, online, pending } = station
  const rows = station.data!.attendance
  const totals = useMemo(() => serviceTotals(rows, event.id, checkedAt), [rows, event.id, checkedAt])
  const waiting = pending.filter((p) => p.eventId === event.id).length
  const maximum = totals.arrivals.reduce((max, [, n]) => Math.max(max, n), 1)
  const live = online && checkedAt > 0 && Date.now() - checkedAt < 20000
  return (
    <section className="surface live-view" aria-label="Service attendance monitor">
      <PanelTitle title={event.name}>
        <span className={'live-indicator' + (live ? '' : ' stale')}>
          <Activity size={16} />
          {live ? 'Live · updates every 5s' : online ? 'Refreshing…' : 'Offline · saved totals'}
        </span>
      </PanelTitle>
      <div className="live-metrics" aria-live="polite">
        <div>
          <strong aria-label={totals.confirmed + ' confirmed'}>{totals.confirmed}</strong>Confirmed
        </div>
        <div>
          <strong>{totals.qr}</strong>QR scans
        </div>
        <div>
          <strong>{totals.manual}</strong>Manual
        </div>
        <div>
          <strong>{event.date === today() && live ? totals.recent : '—'}</strong>Last 5 minutes
        </div>
      </div>
      <div className="live-note">
        <span>
          {waiting} pending on this device · Totals exclude unconfirmed check-ins.
          {data.user.role === 'leader' && ' Only your unit is shown.'}
        </span>
        {checkedAt > 0 && <span>Last checked {wat.format(checkedAt)} WAT</span>}
      </div>
      {totals.confirmed === 0 ? (
        <Empty>No confirmed check-ins for this service yet.</Empty>
      ) : (
        <div className="live-breakdown">
          <div>
            <h3>Arrivals by time</h3>
            <p>15-minute intervals with check-ins · WAT</p>
            <ol className="live-bars">
              {totals.arrivals.map(([start, count]) => (
                <li key={start}>
                  <time>{displayTime(new Date(start).toISOString())}</time>
                  <span>
                    <i style={{ width: (100 * count) / maximum + '%' }} />
                  </span>
                  <b>{count}</b>
                </li>
              ))}
            </ol>
          </div>
          <div>
            <h3>By station</h3>
            <p>Latest check-in time · WAT</p>
            <ul>
              {totals.stations.map(([key, desk]) => (
                <li key={key}>
                  <Monitor size={17} />
                  <span>{desk.name}</span>
                  <time>{displayTime(new Date(desk.latest).toISOString())}</time>
                  <b>{desk.count}</b>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </section>
  )
}

type Snapshot = { asOf: string; stations: DeskStatus[] }
type Edit = { desk: DeskStatus; action: 'Rename' | 'Pause' | 'Resume' }
function ChangeStation({
  edit: { desk, action },
  close,
  changed,
}: {
  edit: Edit
  close: () => void
  changed: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const rename = action === 'Rename'
  return (
    <Dialog
      title={action + ' station'}
      onClose={() => {
        if (!saving) close()
      }}
    >
      <form
        className="gather-form"
        onSubmit={async (e) => {
          e.preventDefault()
          if (saving) return
          const name = new FormData(e.currentTarget).get('name')
          setSaving(true)
          try {
            await api(
              'stations/' + desk.id,
              { version: desk.version, ...(rename ? { name } : { paused: action === 'Pause' }) },
              'PATCH',
            )
            changed()
          } catch (err) {
            setError(message(err))
            setSaving(false)
          }
        }}
      >
        <p>
          <b>{desk.name}</b> · {desk.operator}
        </p>
        {rename ? (
          <label>
            Station name
            <input name="name" required minLength={2} maxLength={48} defaultValue={desk.name} />
          </label>
        ) : (
          <p>
            {action === 'Pause'
              ? 'This stops uploads immediately. An offline station can still collect scans until it reconnects. Pending scans stay on the device until you resume it.'
              : 'This allows check-ins again and lets the station upload any scans it has saved.'}
          </p>
        )}
        {error && (
          <p className="callout warning" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <Button disabled={saving}>{rename ? 'Save name' : action + ' station'}</Button>
          <Button type="button" variant="outline" disabled={saving} onClick={close}>
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

export function DeskManager() {
  const { station, data, stats, notify } = useChurch()
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [error, setError] = useState('')
  const [edit, setEdit] = useState<Edit>()
  const [revision, setRevision] = useState(0)
  const refresh = () => setRevision((v) => v + 1)
  useEffect(() => {
    let alive = true,
      running = false
    const load = async () => {
      if (running || document.visibilityState !== 'visible') return
      running = true
      try {
        const result = await api<Snapshot>('stations')
        if (alive) {
          setSnapshot(result)
          setError('')
        }
      } catch (err) {
        if (alive) setError(message(err))
      } finally {
        running = false
      }
    }
    void load()
    const timer = window.setInterval(load, 5000)
    document.addEventListener('visibilitychange', load)
    return () => {
      alive = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', load)
    }
  }, [revision, data.desk?.version])
  return (
    <>
      <section className="surface desk-manager">
        <PanelTitle title="Scanning stations">
          <Button variant="outline" size="sm" onClick={refresh}>
            <RefreshCw />
            Refresh
          </Button>
        </PanelTitle>
        <div className="live-note">
          Each browser reports its operator and queue while Attendance is open. Counts cover all services
          and may be out of date.
        </div>
        {error && (
          <p className="callout warning" role="alert">
            Station updates delayed. {error}
          </p>
        )}
        {!snapshot && !error && <Empty>Loading stations…</Empty>}
        {snapshot?.stations.length === 0 && (
          <Empty>Open Attendance on a signed-in scanner to register it here.</Empty>
        )}
        {snapshot?.stations.map((desk) => {
          const last = Date.parse(desk.lastSeen)
          const recent = !error && Date.parse(snapshot.asOf) - last < 40000
          const service = desk.eventId && stats.eventById.get(desk.eventId)
          const toggle = desk.paused ? 'Resume' : 'Pause'
          return (
            <article key={desk.id} className="desk-row">
              <div>
                <div className="desk-name">
                  <Monitor size={18} />
                  <strong>{desk.name}</strong>
                  {desk.id === data.desk?.id && <small>This browser</small>}
                </div>
                <p>
                  {desk.operator} · {service ? service.name + ' · ' + service.time : 'No active service'}
                </p>
                <p>
                  {desk.id.slice(0, 8).toUpperCase()} · Last seen {seen.format(last)} WAT
                </p>
              </div>
              <div>
                <span className={'live-indicator' + (recent && !desk.paused ? '' : ' stale')}>
                  {desk.paused ? 'Paused' : recent ? 'Connected' : 'No recent signal'}
                </span>
                <p>{desk.pending} pending at last report</p>
              </div>
              <div className="actions">
                <Button size="sm" variant="outline" onClick={() => setEdit({ desk, action: 'Rename' })}>
                  <PencilLine />
                  Rename
                </Button>
                <Button size="sm" variant="outline" onClick={() => setEdit({ desk, action: toggle })}>
                  {desk.paused ? <PlayCircle /> : <PauseCircle />}
                  {toggle}
                </Button>
              </div>
            </article>
          )
        })}
      </section>
      {edit && (
        <ChangeStation
          edit={edit}
          close={() => setEdit(undefined)}
          changed={() => {
            setEdit(undefined)
            notify('Station updated')
            refresh()
            void station.reload()
          }}
        />
      )}
    </>
  )
}
