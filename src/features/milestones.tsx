import { useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  History,
  Plus,
  Cake,
  Heart,
  ArrowRightLeft,
} from 'lucide-react'
import type { Member, Milestone } from '../../shared/types'
import { departed } from '../../shared/types'
import { Button, PageTitle, Paginated, Person, useChurch } from '../components/common'
import { displayDate, fullName, isRegistered, today } from '../lib/analytics'
import { api, message } from '../lib/api'

export function MemberHistory({ member }: { member: Member }) {
  const { admin, station, notify } = useChurch()
  const [expanded, expand] = useState(false)
  const [form, edit] = useState<'milestone' | 'departure' | null>(null)
  const [entries, setEntries] = useState<Milestone[]>()
  const [revision, reload] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const path = 'members/' + member.id
  useEffect(() => {
    if (!expanded) return
    let live = true
    setError('')
    api<Milestone[]>(path + '/milestones')
      .then((items) => {
        if (live) setEntries(items)
      })
      .catch((err) => {
        if (live) setError(message(err))
      })
    return () => {
      live = false
    }
  }, [path, revision, expanded, member.profileVersion])
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const input = Object.fromEntries(new FormData(e.currentTarget))
    setBusy(true)
    setError('')
    try {
      await api(path + (form === 'departure' ? '/departure' : '/milestones'), {
        ...input,
        profileVersion: member.profileVersion,
      })
      edit(null)
      await station.reload()
      reload((n) => n + 1)
      notify('Membership history updated.')
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="member-history">
      <button className="history-toggle" aria-expanded={expanded} onClick={() => expand(!expanded)}>
        <History size={17} />
        Membership history
        <ChevronRight size={18} />
      </button>
      {expanded && (
        <div className="stack">
          {admin && !form && (
            <div className="actions">
              <Button size="sm" variant="outline" onClick={() => edit('milestone')}>
                <Plus />
                Add milestone
              </Button>
              {!departed(member) && member.status !== 'Visitor' && (
                <Button size="sm" variant="outline" onClick={() => edit('departure')}>
                  <ArrowRightLeft />
                  Transfer or exit
                </Button>
              )}
            </div>
          )}
          {form && (
            <form className="stack" onSubmit={submit}>
              <div className="two">
                <label>
                  {form === 'departure' ? 'New status' : 'Milestone'}
                  <select name="kind" required>
                    {(form === 'departure'
                      ? ['Transferred', 'Exited']
                      : ['Baptism', 'Discipleship', 'Membership']
                    ).map((value) => (
                      <option key={value}>{value}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Effective date
                  <input
                    name="date"
                    type="date"
                    defaultValue={today()}
                    min={form === 'departure' ? member.registrationDate : member.dob}
                    max={today()}
                    required
                  />
                </label>
              </div>
              <label>
                {form === 'departure' ? 'Reason and destination, if applicable' : 'Description'}
                <textarea
                  name="detail"
                  rows={2}
                  required
                  maxLength={300}
                  placeholder={
                    form === 'departure'
                      ? 'For example, moved to another parish'
                      : 'For example, completed membership class'
                  }
                />
              </label>
              <small>
                {form === 'departure'
                  ? 'This ends card and member account access. Past attendance is retained.'
                  : 'Use an administrative description. Leave out confidential pastoral notes.'}
              </small>
              <div className="actions">
                <Button disabled={busy} type="submit">
                  {form === 'departure' ? 'Confirm departure' : 'Save milestone'}
                </Button>
                <Button
                  disabled={busy}
                  type="button"
                  variant="outline"
                  onClick={() => {
                    edit(null)
                    setError('')
                  }}
                >
                  Cancel
                </Button>
              </div>
            </form>
          )}
          {error && <p role="alert">{error}</p>}
          {entries ? (
            <Paginated
              items={entries}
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
          ) : (
            !error && <p>Loading history…</p>
          )}
        </div>
      )}
    </section>
  )
}

type Occasion = { date: string; member: Member; kind: 'Birthday' | 'Anniversary'; leap: boolean }
const iso = (date: Date) => date.toISOString().slice(0, 10)
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
function offsetMonth(month: string, offset: number) {
  const d = new Date(month + '-01T12:00:00Z')
  d.setUTCMonth(d.getUTCMonth() + offset)
  return iso(d).slice(0, 7)
}
export function celebrations(members: Member[], month: string) {
  const calendar = new Map<string, Occasion[]>()
  for (const member of members) {
    if (!isRegistered(member)) continue
    for (const kind of ['Birthday', 'Anniversary'] as const) {
      const source = kind === 'Birthday' ? member.dob : member.anniversary
      if (!source || month.slice(5) !== source.slice(5, 7)) continue
      let date = month + source.slice(7)
      if (date < source) continue
      const leap = iso(new Date(date + 'T12:00Z')) !== date
      if (leap) date = month + '-28'
      const items = calendar.get(date) ?? []
      items.push({ date, kind, member, leap })
      calendar.set(date, items)
    }
  }
  return calendar
}
export function Celebrations() {
  const { data } = useChurch()
  const now = today()
  const [month, change] = useState(now.slice(0, 7))
  const [selected, select] = useState('')
  const days = useMemo(() => celebrations(data.members, month), [data.members, month])
  const start = new Date(month + '-01T12:00Z')
  const title = start.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const first = (start.getUTCDay() + 6) % 7
  const length = new Date(Date.parse(offsetMonth(month, 1) + '-01T12:00Z') - 86400000).getUTCDate()
  const all = Array.from(days.values())
    .flat()
    .sort((a, b) => a.date.localeCompare(b.date) || fullName(a.member).localeCompare(fullName(b.member)))
  const birthdays = all.filter((o) => o.kind === 'Birthday').length
  const items = selected ? (days.get(selected) ?? []) : all
  function show(month: string) {
    select('')
    change(month)
  }
  return (
    <>
      <PageTitle title="Celebration calendar" subtitle="Member birthdays and wedding anniversaries">
        <Button variant="outline" onClick={() => show(now.slice(0, 7))}>
          <CalendarDays />
          This month
        </Button>
      </PageTitle>
      <div className="celebrations">
        <section className="surface month-panel" aria-label="Calendar">
          <div className="month-heading">
            <h2 aria-live="polite">{title}</h2>
            <Button
              variant="outline"
              size="icon"
              aria-label="Previous month"
              onClick={() => show(offsetMonth(month, -1))}
            >
              <ChevronLeft />
            </Button>
            <Button
              variant="outline"
              size="icon"
              aria-label="Next month"
              onClick={() => show(offsetMonth(month, 1))}
            >
              <ChevronRight />
            </Button>
          </div>
          <div className="dates">
            {weekdays.map((d) => (
              <span key={d}>{d}</span>
            ))}
            {Array.from({ length }, (_, i) => {
              const date = month + '-' + String(i + 1).padStart(2, '0')
              const list = days.get(date) ?? []
              const birthday = list.some((x) => x.kind === 'Birthday'),
                anniversary = list.some((x) => x.kind === 'Anniversary')
              return (
                <button
                  key={date}
                  style={i === 0 ? { gridColumnStart: first + 1 } : undefined}
                  aria-pressed={selected === date}
                  aria-current={date === now ? 'date' : undefined}
                  aria-label={displayDate(date) + ' · ' + list.length + ' celebrations'}
                  onClick={() => select(selected === date ? '' : date)}
                >
                  {i + 1}
                  <span>
                    {birthday && <i />}
                    {anniversary && <i className="anniversary-dot" />}
                  </span>
                </button>
              )
            })}
          </div>
          <div className="calendar-key">
            <span>
              <i />
              {birthdays} {birthdays === 1 ? 'birthday' : 'birthdays'}
            </span>
            <span>
              <i className="anniversary-dot" />
              {all.length - birthdays} {all.length - birthdays === 1 ? 'anniversary' : 'anniversaries'}
            </span>
          </div>
        </section>
        <section className="surface occasions">
          <div className="month-heading">
            <h2>{selected ? displayDate(selected, true) : 'This month’s celebrations'}</h2>
            {selected && (
              <Button variant="link" onClick={() => select('')}>
                Show month
              </Button>
            )}
          </div>
          <Paginated
            key={selected || month}
            items={items}
            limit={8}
            empty="No celebrations on record for this period."
            render={(rows) =>
              rows.map(({ date, member, kind, leap }) => (
                <div className="occasion" key={member.id + kind}>
                  <span className="day-card">{date.slice(8)}</span>
                  <Person
                    member={member}
                    subtitle={
                      kind +
                      (leap ? ' · 29 Feb' : '') +
                      ' · ' +
                      (member.contactConsent ? 'Contact permitted' : 'No contact permission')
                    }
                  />
                  {kind === 'Birthday' ? <Cake size={18} /> : <Heart size={18} />}
                </div>
              ))
            }
          />
        </section>
      </div>
    </>
  )
}
