import { useEffect, useRef, useState } from 'react'
import { CalendarDays, Network } from 'lucide-react'
import { isEnabled } from '../../../shared/organization'
import { Dialog, Empty, Person, SearchBox, useChurch } from '../../components/common'
import { displayDate, memberMatches, today } from '../../lib/analytics'
import { labels } from '../organization/directory'

export function WorkspaceSearch() {
  const { data, admin, station, close, go } = useChurch()
  const [query, setQuery] = useState('')
  const search = useRef<HTMLDivElement>(null)
  useEffect(() => {
    search.current?.querySelector('input')?.focus()
  }, [])
  const [filter, setFilter] = useState('All')
  const day = today()
  const match = query.toLocaleLowerCase().trim()
  const services = data.user.role !== 'care'
  const groups = admin && station.online
  const categories = ['All', 'People', ...(services ? ['Services'] : []), ...(groups ? ['Groups'] : [])]
  const all = filter === 'All'
  const members = all || filter === 'People' ? data.members.filter((m) => memberMatches(m, query)) : []
  const events =
    services && (all || filter === 'Services')
      ? data.events
          .filter(
            (s) =>
              (station.online || s.date === day) &&
              [s.name, s.date, s.time, s.type, s.unit, displayDate(s.date, true)]
                .join(' ')
                .toLocaleLowerCase()
                .includes(match),
          )
          .sort(
            (a, b) =>
              Number(b.date === day) - Number(a.date === day) ||
              b.date.localeCompare(a.date) ||
              a.time.localeCompare(b.time),
          )
      : []
  const units =
    groups && (all || filter === 'Groups')
      ? (data.units ?? []).filter(
          (u) =>
            isEnabled(data.orgSettings, u.kind) &&
            (labels[u.kind] + ' ' + u.name).toLocaleLowerCase().includes(match),
        )
      : []
  const limit = all ? 4 : 20
  const total = members.length + events.length + units.length
  return (
    <Dialog title="Search workspace" onClose={close}>
      <div className="stack workspace-search" ref={search}>
        <SearchBox
          value={query}
          onChange={setQuery}
          placeholder={
            groups
              ? 'Name, ID, service, date or group…'
              : services
                ? 'Name, ID, service or date…'
                : 'Search by name or member ID…'
          }
        />
        {services && (
          <div className="actions">
            {categories.map((label) => (
              <button key={label} aria-pressed={filter === label} onClick={() => setFilter(label)}>
                {label}
              </button>
            ))}
          </div>
        )}
        <small role="status">
          {total ? total + ' matching ' + (total === 1 ? 'record' : 'records') + '.' : 'No results.'}{' '}
          {Math.max(members.length, events.length, units.length) > limit
            ? 'Showing up to ' + limit + ' per category. Refine the search for more.'
            : ''}
        </small>
        {!total && <Empty>Try another name or clear the search.</Empty>}
        {!!members.length && (
          <section>
            <h3>People</h3>
            {members.slice(0, limit).map((m) => (
              <Person key={m.id} member={m} showMiddleName />
            ))}
          </section>
        )}
        {!!events.length && (
          <section>
            <h3>Services</h3>
            {events.slice(0, limit).map((s) => (
              <button key={s.id} className="person" onClick={() => go('Attendance', s.id)}>
                <CalendarDays size={18} />
                <span>
                  <strong>{s.name}</strong>
                  <small>
                    {displayDate(s.date, true)} · {s.time} WAT · {s.type}
                  </small>
                </span>
              </button>
            ))}
          </section>
        )}
        {!!units.length && (
          <section>
            <h3>Groups</h3>
            {units.slice(0, limit).map((u) => (
              <button
                key={u.id}
                className="person"
                onClick={() => go(u.kind === 'household' ? 'Families' : 'Organization', u.id)}
              >
                <Network size={18} />
                <span>
                  <strong>{u.name}</strong>
                  <small>{labels[u.kind]}</small>
                </span>
              </button>
            ))}
          </section>
        )}
      </div>
    </Dialog>
  )
}
