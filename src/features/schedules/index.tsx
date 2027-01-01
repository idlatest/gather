import { useState, type FormEvent } from 'react'
import { CalendarDays, CalendarX2, Clock3 } from 'lucide-react'
import type { Service } from '../../../shared/types'
import {
  changesOrder,
  conflicts,
  frequencies,
  frequencyLabels,
  maxAttendanceTarget,
  maxServices,
  occurrenceDates,
  scheduleLabel,
  snapshot,
  subsequent,
  type Frequency,
} from '../../../shared/schedules'
import { Button, Dialog, useChurch } from '../../components/common'
import { dayOffset, today } from '../../lib/analytics'
import { api, message } from '../../lib/api'

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
})
const label = (date: string) => dateFormat.format(new Date(date + 'T00:00:00Z'))
const countLabel = (count: number) => count + (count === 1 ? ' service' : ' services')
type Timing = Pick<Service, 'date' | 'time'>

function Preview({
  items,
  blocked = [],
  cancel = false,
}: {
  items: Timing[]
  blocked?: string[]
  cancel?: boolean
}) {
  return (
    <section className={'schedule-preview' + (cancel ? ' cancelling' : '')} aria-label="Service preview">
      <div aria-live="polite">
        {cancel ? <CalendarX2 size={16} /> : <CalendarDays size={16} />}
        <strong>
          {cancel ? countLabel(items.length) + ' to cancel' : 'Preview · ' + countLabel(items.length)}
        </strong>
        <span>WAT</span>
      </div>
      <ol tabIndex={0} aria-label="Service dates">
        {items.map((item) => (
          <li key={item.date} className={blocked.includes(item.date) ? 'conflict' : ''}>
            <time dateTime={item.date}>{label(item.date)}</time>
            <span>{blocked.includes(item.date) ? 'Conflict' : item.time}</span>
          </li>
        ))}
      </ol>
    </section>
  )
}

function DateTime({
  value,
  onChange,
  min,
  first = false,
}: {
  value: Timing
  onChange: (value: Timing) => void
  min?: string
  first?: boolean
}) {
  return (
    <div className="gather-form-pair">
      <label>
        {first ? 'First date' : 'Date'}
        <input
          type="date"
          name="date"
          required
          min={min}
          max="9999-12-31"
          value={value.date}
          onChange={(e) => onChange({ ...value, date: e.target.value })}
        />
      </label>
      <label>
        Time (WAT)
        <input
          type="time"
          name="time"
          required
          value={value.time}
          onChange={(e) => onChange({ ...value, time: e.target.value })}
        />
      </label>
    </div>
  )
}

function NewService() {
  const { data, station, close, go, notify } = useChurch()
  const [type, setType] = useState<Service['type']>('Sunday')
  const [name, setName] = useState('')
  const [unit, setUnit] = useState('')
  const [when, setWhen] = useState<Timing>(() => ({ date: today(), time: '09:00' }))
  const [frequency, setFrequency] = useState<Frequency | ''>('')
  const [count, setCount] = useState('4')
  const [target, setTarget] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const units = new Set(data.units?.filter((item) => item.kind !== 'household').map((item) => item.name))
  const draft = {
    ...when,
    type,
    name: name.trim(),
    ...(type === 'Unit' && { unit: unit.trim() }),
    ...(target !== '' && { attendanceTarget: Number(target) }),
  }
  const invalidTarget =
    target !== '' &&
    (!Number.isInteger(Number(target)) || Number(target) < 1 || Number(target) > maxAttendanceTarget)
  const dates = frequency ? occurrenceDates(when.date, frequency, Number(count)) : [when.date]
  const blocked = conflicts(data.events, draft, dates)
  const invalid = !station.online
    ? 'Reconnect to schedule services.'
    : invalidTarget
      ? 'Choose a whole attendance target between 1 and 1,000,000 or leave it blank.'
      : frequency && when.date && when.date < today()
        ? 'Choose today or a later date for a series.'
        : !dates.length
          ? 'Check the start date and total number of services.'
          : blocked.length
            ? 'This service already exists on ' +
              label(blocked[0]) +
              '. Change the time or date before saving.'
            : ''
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving || invalid) return
    setSaving(true)
    setError('')
    try {
      const records = frequency
        ? (await api<{ events: Service[] }>('schedules', { ...draft, frequency, count: Number(count) }))
            .events
        : [await api<Service>('events', draft)]
      await station.reload()
      close()
      notify(frequency ? countLabel(records.length) + ' scheduled.' : 'Service created.')
      if (records[0].date === today()) go('Attendance', records[0].id)
    } catch (error) {
      setError(message(error))
    } finally {
      setSaving(false)
    }
  }
  return (
    <Dialog
      title="New service"
      onClose={() => {
        if (!saving) close()
      }}
    >
      <form className="gather-form" onSubmit={submit} onChange={() => setError('')} aria-busy={saving}>
        <label>
          Service name
          <input
            name="name"
            required
            maxLength={120}
            placeholder="Sunday Worship"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <div className="gather-form-pair">
          <label>
            Type
            <select
              name="type"
              value={type}
              onChange={(e) => setType(e.target.value as Service['type'])}
            >
              {['Sunday', 'Midweek', 'Special', 'Unit'].map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </label>
          <label>
            Repeats
            <select
              name="frequency"
              value={frequency}
              onChange={(e) => setFrequency(e.target.value as Frequency | '')}
            >
              <option value="">Does not repeat</option>
              {frequencies.map((value) => (
                <option key={value} value={value}>
                  {frequencyLabels[value]}
                </option>
              ))}
            </select>
          </label>
        </div>
        {type === 'Unit' && (
          <label>
            Unit
            <input
              name="unit"
              list="schedule-units"
              required
              maxLength={120}
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
            />
            <datalist id="schedule-units">
              {[...units].sort().map((item) => (
                <option key={item} value={item} />
              ))}
            </datalist>
          </label>
        )}
        <DateTime
          value={when}
          onChange={setWhen}
          first={!!frequency}
          min={frequency ? today() : undefined}
        />
        <div className="schedule-total">
          <label>
            Attendance target
            <input
              name="attendanceTarget"
              type="number"
              inputMode="numeric"
              min={1}
              max={maxAttendanceTarget}
              step={1}
              value={target}
              placeholder="Optional"
              aria-describedby="attendance-target-help"
              onChange={(e) => setTarget(e.target.value)}
            />
          </label>
          <small id="attendance-target-help">
            {frequency
              ? 'Optional goal for each service in this series.'
              : 'Optional goal for this service.'}{' '}
            It never limits check-in.
          </small>
        </div>
        {frequency && (
          <>
            <div className="schedule-total">
              <label>
                Total services
                <input
                  name="count"
                  type="number"
                  min={2}
                  max={maxServices}
                  required
                  value={count}
                  onChange={(e) => setCount(e.target.value)}
                />
              </label>
              <small>
                Include the first date. Choose 2 to {maxServices} services.
                {frequency === 'monthly'
                  ? ' Short months use the last available day, then return to the original day.'
                  : ''}
              </small>
            </div>
            {!!dates.length && (
              <Preview items={dates.map((date) => ({ date, time: when.time }))} blocked={blocked} />
            )}
          </>
        )}
        {(invalid || error) && <p role="alert">{invalid || error}</p>}
        <Button disabled={saving || !!invalid}>
          {saving
            ? 'Saving…'
            : !frequency
              ? 'Create service'
              : dates.length
                ? 'Schedule ' + countLabel(dates.length)
                : 'Schedule services'}
        </Button>
      </form>
    </Dialog>
  )
}

function ManageService({ service }: { service: Service }) {
  const { station, data, close, notify, selectedEvent, setSelectedEvent } = useChurch()
  // Keep exactly the dates the operator reviewed even if bootstrap refreshes.
  const [events] = useState(() => data.events)
  const [cancel, setCancel] = useState(false)
  const [following, setFollowing] = useState(false)
  const [when, setWhen] = useState<Timing>({ date: service.date, time: service.time })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const future = subsequent(events, service)
  const targets = cancel && following ? future : [service]
  const unchanged = when.date === service.date && when.time === service.time
  const invalid = !station.online
    ? 'Reconnect to manage services.'
    : service.date <= today()
      ? 'Only services after today can change.'
      : station.pending.some((row) => targets.some((item) => item.id === row.eventId))
        ? 'Sync pending check-ins before making changes.'
        : cancel
          ? ''
          : when.date <= today()
            ? 'Choose a date after today.'
            : changesOrder(events, service, when.date)
              ? 'Keep this date between its neighboring services in the series.'
              : !unchanged &&
                  conflicts(
                    events.filter((e) => e.id !== service.id),
                    { ...service, ...when },
                    [when.date],
                  ).length
                ? 'This service already exists at that time.'
                : ''
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving || invalid || (!cancel && unchanged)) return
    const values = new FormData(event.currentTarget)
    const body = { reason: values.get('reason'), expected: snapshot(targets) }
    setSaving(true)
    setError('')
    try {
      const path = 'events/' + encodeURIComponent(service.id) + '/'
      if (cancel) {
        await api(path + 'cancel', { ...body, scope: following ? 'following' : 'one' })
        if (targets.some((item) => item.id === selectedEvent)) setSelectedEvent('')
      } else await api(path + 'reschedule', { ...body, ...when })
      await station.reload()
      close()
      notify(cancel ? countLabel(targets.length) + ' cancelled.' : 'Service rescheduled.')
    } catch (error) {
      setError(message(error))
    } finally {
      setSaving(false)
    }
  }
  return (
    <Dialog
      title="Manage service"
      onClose={() => {
        if (!saving) close()
      }}
    >
      <div className="gather-form">
        <div className="gather-field">
          <h3>{service.name}</h3>
          {service.attendanceTarget && <small>Attendance target · {service.attendanceTarget}</small>}
          <p className="schedule-summary">
            <Clock3 size={14} />
            {[label(service.date), service.time + ' WAT', service.unit, scheduleLabel(service)]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        <div className="tabs">
          <button
            type="button"
            disabled={saving}
            aria-pressed={!cancel}
            onClick={() => {
              setCancel(false)
              setError('')
            }}
          >
            Reschedule
          </button>
          <button
            type="button"
            disabled={saving}
            aria-pressed={cancel}
            onClick={() => {
              setCancel(true)
              setError('')
            }}
          >
            Cancel service
          </button>
        </div>
        <form
          className="gather-form"
          key={String(cancel)}
          onSubmit={submit}
          onChange={() => setError('')}
          aria-busy={saving}
        >
          {cancel ? (
            <>
              {future.length > 1 && (
                <label>
                  Cancel which services?
                  <select
                    value={following ? 'following' : 'one'}
                    onChange={(e) => setFollowing(e.target.value === 'following')}
                  >
                    <option value="one">Only this date</option>
                    <option value="following">This and later dates ({future.length})</option>
                  </select>
                </label>
              )}
              <Preview items={targets} cancel />
            </>
          ) : (
            <>
              <DateTime value={when} onChange={setWhen} min={dayOffset(today(), 1)} />
              {service.seriesId && (
                <small>Only this occurrence moves. Keep it between its neighboring dates.</small>
              )}
            </>
          )}
          <label>
            Reason for {cancel ? 'cancellation' : 'change'}
            <textarea name="reason" required maxLength={500} rows={2} />
          </label>
          <small>
            Refresh every check-in station online after saving. Services with attendance or correction
            history cannot change.
          </small>
          {cancel && (
            <label className="check-label" key={String(following)}>
              <input type="checkbox" required />I confirm cancellation of {countLabel(targets.length)}.
            </label>
          )}
          {(error || invalid) && <p role="alert">{invalid || error}</p>}
          <Button
            disabled={saving || !!invalid || (!cancel && unchanged)}
            variant={cancel ? 'destructive' : 'default'}
          >
            {saving ? 'Saving…' : cancel ? 'Cancel ' + countLabel(targets.length) : 'Save changes'}
          </Button>
        </form>
      </div>
    </Dialog>
  )
}

export function ServiceDialog({ service }: { service?: Service }) {
  return service ? <ManageService service={service} /> : <NewService />
}
