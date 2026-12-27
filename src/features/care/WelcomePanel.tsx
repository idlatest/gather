import { useMemo, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { taskKind } from '../../../shared/care'
import { welcomeQueue, welcomeStages, type WelcomeRow, type WelcomeStage } from '../../../shared/welcome'
import { Button, Paginated, Person, SearchBox, useChurch } from '../../components/common'
import { displayDate, fullName, memberMatches, membershipId, today } from '../../lib/analytics'

const colors = {
  'Awaiting assignment': 'amber',
  Active: 'purple',
  Completed: 'green',
  'Contact restricted': 'grey',
}

function Arrival({ row }: { row: WelcomeRow }) {
  const { open, admin, data } = useChurch()
  const { member, kind, stage, first, last, visits, task } = row
  const visitor = member.status === 'Visitor'
  const officer = task && data.officers.find((person) => person.id === task.officer)
  return (
    <article className="welcome-row" aria-label={fullName(member)}>
      <div className="welcome-name">
        <Person
          member={member}
          subtitle={membershipId(member) + (visitor ? ' · Visitor' : ' · New member')}
        />
        <small>Registered {displayDate(member.registrationDate, true)}</small>
      </div>
      <div>
        <strong>
          {visits ? (visits === 1 ? '1 visit' : visits + ' visits') : 'No visits recorded'}
        </strong>
        {first && <small>First visit {displayDate(first, true)}</small>}
        {last && visits > 1 && <small>Latest {displayDate(last, true)}</small>}
      </div>
      <div>
        <span className={'badge ' + colors[stage]}>{stage}</span>
        {task ? (
          <>
            <small>
              {officer?.name || 'Officer unavailable'} · {task.status}
            </small>
            {taskKind(task) !== kind && <small>Other follow-up in progress</small>}
            {task.status !== 'Completed' && <small>Due {displayDate(task.due, true)}</small>}
          </>
        ) : (
          stage === 'Contact restricted' && <small>Do not contact</small>
        )}
      </div>
      <div className="welcome-actions">
        {task ? (
          <Button size="sm" variant="outline" onClick={() => open({ type: 'task', task })}>
            Review
          </Button>
        ) : (
          stage === 'Awaiting assignment' && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => open({ type: 'task', member, reason: kind, kind })}
            >
              Assign <ArrowRight />
            </Button>
          )
        )}
        {visitor && admin && (
          <Button
            size="sm"
            variant="link"
            onClick={() => open({ type: 'edit', member, convertVisitor: true })}
          >
            Register as member
          </Button>
        )}
      </div>
    </article>
  )
}

export function WelcomePanel() {
  const { data, manageCare, station } = useChurch()
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState('Everyone')
  const [stage, setStage] = useState<WelcomeStage>()
  const [visits, setVisits] = useState('All visits')
  const day = today()
  const source = station.data
  const allowed = manageCare && ['system', 'admin', 'pastor'].includes(data.user.role)
  const rows = useMemo(
    () => (allowed && source ? welcomeQueue(source, day) : []),
    [allowed, source, day],
  )
  if (!allowed || !source) return null

  const visitors = rows.filter(({ member }) => member.status === 'Visitor')
  const returned = visitors.filter((row) => row.visits > 1).length
  const text = query.trim().toLowerCase()
  const filtered = rows.filter((row) => {
    const { member } = row
    if (group === 'Visitors' && member.status !== 'Visitor') return false
    if (group === 'New members' && member.status === 'Visitor') return false
    if (visits === 'No visits' && row.visits !== 0) return false
    if (visits === 'One visit' && row.visits !== 1) return false
    if (visits === 'Repeat visits' && row.visits < 2) return false
    return !text || fullName(member).toLowerCase().includes(text) || memberMatches(member, text)
  })
  const matches = stage ? filtered.filter((row) => row.stage === stage) : filtered
  return (
    <section className="welcome-panel" aria-label="Welcome queue">
      <div className="panel-title">
        <div>
          <h2>Welcome queue</h2>
          <small>
            {visitors.length} {visitors.length === 1 ? 'visitor' : 'visitors'} · {returned} returned ·{' '}
            {rows.length - visitors.length} new{' '}
            {rows.length - visitors.length === 1 ? 'member' : 'members'}
          </small>
        </div>
        <details>
          <summary>Who appears here?</summary>
          <p>
            Current visitors, people marked New Member and those registered as new members in the past 30
            days. People on leave or who have left are excluded. Visits count once per confirmed service
            date, including today.
          </p>
          <p>
            Review open cases before assigning another officer. Contact restrictions block new welcome
            assignments. Assigning a task sends no message to the person.
          </p>
        </details>
      </div>
      <div className="toolbar">
        <SearchBox value={query} onChange={setQuery} placeholder="Search name or member ID…" />
        <select aria-label="Welcome group" value={group} onChange={(e) => setGroup(e.target.value)}>
          {['Everyone', 'Visitors', 'New members'].map((option) => (
            <option key={option}>{option}</option>
          ))}
        </select>
        <select aria-label="Visit count" value={visits} onChange={(e) => setVisits(e.target.value)}>
          {['All visits', 'No visits', 'One visit', 'Repeat visits'].map((option) => (
            <option key={option}>{option}</option>
          ))}
        </select>
      </div>
      <div className="welcome-stages">
        {welcomeStages.map((label) => (
          <button
            key={label}
            aria-pressed={stage === label}
            onClick={() => setStage(stage === label ? undefined : label)}
          >
            {label}
            <strong>{filtered.filter((row) => row.stage === label).length}</strong>
          </button>
        ))}
      </div>
      <div className="welcome-matches">
        <small role="status">
          Showing {matches.length} of {rows.length}
        </small>
        {(stage || query || group !== 'Everyone' || visits !== 'All visits') && (
          <Button
            size="sm"
            variant="link"
            onClick={() => {
              setStage(undefined)
              setQuery('')
              setGroup('Everyone')
              setVisits('All visits')
            }}
          >
            Clear filters
          </Button>
        )}
      </div>
      <Paginated
        key={JSON.stringify([query, group, visits, stage])}
        limit={8}
        items={matches}
        empty={rows.length ? 'No one matches these filters.' : 'No visitors or new members yet.'}
        render={(items) => items.map((row) => <Arrival key={row.member.id} row={row} />)}
      />
    </section>
  )
}
