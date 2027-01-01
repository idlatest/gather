import { useState } from 'react'
import { CalendarDays } from 'lucide-react'
import type { Milestone, Service, Task } from '../../../shared/types'
import { Button, Paginated, useChurch } from '../../components/common'
import { dayOffset, displayDate, eventOrder, today, type Summary } from '../../lib/analytics'

type Entry = { id: string; date: string; kind: string; detail: string; by?: string }

export function confirmedVisits(stats: Summary, id: string) {
  const visits: Service[] = []
  for (const [event, members] of stats.confirmedByEvent) {
    const service = stats.eventById.get(event)
    if (service && members.has(id)) visits.push(service)
  }
  return visits.sort(eventOrder)
}

export function activity(id: string, entries: Milestone[], visits: Service[], tasks: Task[]) {
  const items: Entry[] = entries.filter((entry) => entry.memberId === id)
  for (const visit of visits)
    items.push({
      id: 'service/' + visit.id,
      date: visit.date,
      kind: 'Attended',
      detail: visit.name + ' · ' + visit.time + ' WAT',
    })
  // Include task events without exposing free-text outcomes, reasons or case notes.
  const day = (iso: string) => new Date(Date.parse(iso) + 3600000).toISOString().slice(0, 10)
  for (const task of tasks) {
    if (task.memberId !== id) continue
    if (task.createdAt)
      items.push({
        id: 'task/' + task.id,
        date: day(task.createdAt),
        kind: 'Follow-up assigned',
        detail: task.kind || 'General',
      })
    task.history.forEach((entry, index) =>
      items.push({
        id: 'task/' + task.id + '/' + index,
        date: day(entry.at),
        kind: 'Follow-up',
        detail:
          entry.result ??
          (entry.event === 'escalation'
            ? 'Escalated'
            : entry.event === 'acknowledgement'
              ? 'Acknowledged'
              : 'Updated'),
      }),
    )
  }
  return items.sort((a, b) => b.date.localeCompare(a.date))
}

export function HistoryList({ memberId, entries }: { memberId: string; entries: Milestone[] }) {
  const { stats, admin, data } = useChurch()
  const [combined, setCombined] = useState(false)
  const rows = combined
    ? activity(memberId, entries, confirmedVisits(stats, memberId), admin ? data.tasks : [])
    : entries
  return (
    <>
      <div role="group" aria-label="History view" className="tabs">
        <button aria-pressed={!combined} onClick={() => setCombined(false)}>
          Milestones
        </button>
        <button aria-pressed={combined} onClick={() => setCombined(true)}>
          Full timeline
        </button>
      </div>
      <Paginated
        key={String(combined)}
        items={rows}
        limit={6}
        render={(items) => (
          <ol>
            {items.map((item) => (
              <li key={item.id}>
                <time dateTime={item.date}>{displayDate(item.date, true)}</time>
                <div>
                  <strong>{item.kind}</strong>
                  {item.detail && <p>{item.detail}</p>}
                  {item.by && <small>Recorded by {item.by}</small>}
                </div>
              </li>
            ))}
          </ol>
        )}
      />
    </>
  )
}

export function AttendanceCalendar({ memberId }: { memberId: string }) {
  const [show, toggle] = useState(false)
  return (
    <>
      <Button variant="link" size="sm" aria-expanded={show} onClick={() => toggle(!show)}>
        <CalendarDays />
        Attendance calendar
      </Button>
      {show && <CalendarMonth memberId={memberId} />}
    </>
  )
}

function CalendarMonth({ memberId }: { memberId: string }) {
  const { stats } = useChurch()
  const [month, setMonth] = useState(() => today().slice(0, 7))
  const [choice, choose] = useState('')
  const firstDay = month + '-01'
  const offset = (new Date(firstDay).getUTCDay() + 6) % 7
  const end = dayOffset(dayOffset(firstDay, 32).slice(0, 7) + '-01', -1)
  const dates = new Map<string, Service[]>()
  const visits = confirmedVisits(stats, memberId).filter((s) => s.date.slice(0, 7) === month)
  for (const visit of visits) dates.set(visit.date, [...(dates.get(visit.date) ?? []), visit])
  const selected = choice && dates.has(choice) ? choice : visits[0]?.date
  return (
    <section className="directory-calendar">
      <label>
        Service month
        <input
          type="month"
          value={month}
          max={today().slice(0, 7)}
          onChange={(event) => {
            if (/^\d{4}-(?:0[1-9]|1[0-2])$/.test(event.target.value) && event.target.validity.valid) {
              setMonth(event.target.value)
              choose('')
            }
          }}
        />
      </label>
      <small>
        {visits.length} confirmed check-ins over {dates.size} days. Select a highlighted day to see
        services.
      </small>
      <div className="dates">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => (
          <span key={day}>{day}</span>
        ))}
        {Array.from({ length: Number(end.slice(-2)) }, (_, i) => {
          const date = month + '-' + String(i + 1).padStart(2, '0')
          const count = dates.get(date)?.length ?? 0
          return (
            <button
              key={date}
              disabled={!count}
              aria-pressed={date === selected}
              style={i === 0 ? { gridColumnStart: offset + 1 } : undefined}
              aria-label={displayDate(date, true) + ' · ' + count + ' services attended'}
              onClick={() => choose(date)}
            >
              {i + 1}
            </button>
          )
        })}
      </div>
      {selected && (
        <div aria-live="polite">
          {dates.get(selected)?.map((service) => (
            <p key={service.id}>
              {displayDate(service.date)} · {service.name} · {service.time} WAT
            </p>
          ))}
        </div>
      )}
    </section>
  )
}
