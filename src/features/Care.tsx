import { useState } from 'react'
import { ArrowRight, Bell, CalendarCheck, CheckCheck, Clock, Flag, Inbox } from 'lucide-react'
import type { Task } from '../../shared/types'
import {
  careNotifications,
  escalationDays,
  needsAcknowledgement,
  reminderDate,
  taskKind,
} from '../../shared/care'
import {
  Button,
  PageTitle,
  Paginated,
  PanelTitle,
  Person,
  SearchBox,
  useChurch,
} from '../components/common'
import { displayDate, fullName, today } from '../lib/analytics'
import { WelcomePanel } from './care/WelcomePanel'
export { TaskDialog } from './care/TaskDialog'

export function ReviewList() {
  const { stats, open } = useChurch()
  return (
    <>
      <p className="callout">
        Review circumstances before contacting anyone. Leave and transfer statuses are excluded. Confirm
        permission before outreach.
      </p>
      <Paginated
        items={stats.alerts}
        limit={6}
        empty="No new suggestions for review."
        render={(items) => (
          <>
            {items.map((a) => (
              <div key={a.member.id} className="review-row">
                <Person member={a.member} subtitle={a.reason} />
                <small>{a.evidence}</small>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    open({ type: 'task', member: a.member, reason: a.reason + ' · ' + a.evidence })
                  }
                >
                  Assign <ArrowRight />
                </Button>
              </div>
            ))}
          </>
        )}
      />
    </>
  )
}
function dueLabel(task: Task, day: string) {
  if (task.due === day) return 'Due today'
  return (task.due < day ? 'Overdue · ' : 'Due ') + displayDate(task.due, true)
}

export function Care({ section = '' }: { section?: string }) {
  const { data, manageCare, stats, open, go } = useChurch()
  const day = today()
  const tasks = stats.open
  const escalated = tasks
    .filter((t) => t.escalation)
    .sort((a, b) => Number(needsAcknowledgement(b)) - Number(needsAcknowledgement(a)))
  const pending = escalated.filter(needsAcknowledgement).length
  const overdue = tasks.filter((t) => t.due < day)
  const reminders = tasks.filter((t) => reminderDate(t) <= day)
  const completed = data.tasks
    .filter((t) => t.status === 'Completed')
    .sort((a, b) => (b.history.at(-1)?.at || b.due).localeCompare(a.history.at(-1)?.at || a.due))
  const groups = [
    { key: '', name: 'Open', icon: Inbox, items: tasks },
    { key: 'reminders', name: 'Reminders', icon: Bell, items: reminders },
    { key: 'overdue', name: 'Overdue', icon: Clock, items: overdue },
    { key: 'escalated', name: 'Escalated', icon: Flag, items: escalated },
    { key: 'completed', name: 'Completed', icon: CheckCheck, items: completed },
  ]
  const selected = groups.find((g) => g.key === section) ?? groups[0]!
  const welcome = manageCare && section === 'welcome'
  const review = manageCare && section === 'review'
  return (
    <>
      <PageTitle
        title="Follow-up"
        subtitle={
          manageCare
            ? 'Coordinate care, review escalations and welcome newcomers.'
            : 'Your assignments, reminders and contact history.'
        }
      >
        {manageCare && (
          <Button onClick={() => open({ type: 'task' })}>
            <CalendarCheck />
            Assign follow-up
          </Button>
        )}
      </PageTitle>
      <div className="care-metrics">
        {groups.map(({ key, name, items, icon: Icon }) => (
          <button
            key={key}
            aria-pressed={!welcome && !review && key === selected.key}
            onClick={() => go('Follow-up', key)}
          >
            <span>
              <Icon size={16} />
              {name}
            </span>
            <strong>{items.length}</strong>
            {key === 'escalated' && pending > 0 && <small>{pending} awaiting review</small>}
          </button>
        ))}
      </div>
      <section className="surface">
        {manageCare && (
          <div className="toolbar">
            <div className="tabs">
              <button aria-pressed={!welcome && !review} onClick={() => go('Follow-up')}>
                Assignments
              </button>
              <button aria-pressed={welcome} onClick={() => go('Follow-up', 'welcome')}>
                Welcome
              </button>
              <button aria-pressed={review} onClick={() => go('Follow-up', 'review')}>
                For review ({stats.alerts.length})
              </button>
            </div>
          </div>
        )}
        {welcome ? (
          <WelcomePanel />
        ) : review ? (
          <div className="padded">
            <ReviewList />
          </div>
        ) : (
          <AssignmentList key={selected.key} group={selected.name} items={selected.items} day={day} />
        )}
      </section>
    </>
  )
}

function AssignmentList({ group, items, day }: { group: string; items: Task[]; day: string }) {
  const { data, stats, open, manageCare } = useChurch()
  const [query, setQuery] = useState('')
  const [officer, setOfficer] = useState('')
  const officers = new Map(data.officers.map((o) => [o.id, o.name]))
  const search = query.toLowerCase().trim()
  const filtered = items.filter((t) => {
    if (officer && (officer === ':unavailable' ? officers.has(t.officer) : t.officer !== officer))
      return false
    const m = stats.memberById.get(t.memberId)
    return (
      !search ||
      [m && fullName(m), m?.publicId, t.memberId, t.reason, officers.get(t.officer)].some((v) =>
        v?.toLowerCase().includes(search),
      )
    )
  })
  const done = group === 'Completed'
  return (
    <>
      <div className="toolbar care-tools">
        <h2>
          {group} <span className="count">({filtered.length})</span>
        </h2>
        <SearchBox value={query} onChange={setQuery} placeholder="Search assignments…" />
        {manageCare && (
          <select
            aria-label="Filter by officer"
            value={officer}
            onChange={(e) => setOfficer(e.target.value)}
          >
            <option value="">All officers</option>
            {data.officers.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
            <option value=":unavailable">Unavailable officer</option>
          </select>
        )}
      </div>
      {group === 'Escalated' && (
        <p className="care-caption">
          Supervisors see requests for help, unavailable officers and cases overdue by {escalationDays}{' '}
          days. Acknowledged cases stay here until completed or rescheduled.
        </p>
      )}
      {group === 'Reminders' && (
        <p className="care-caption">
          Open cases that have reached their reminder date. Dates follow Lagos time.
        </p>
      )}
      <Paginated
        key={officer + ' ' + query}
        items={filtered}
        empty={search || officer ? 'No matching assignments.' : 'No assignments in this queue.'}
        render={(rows) => (
          <>
            {rows.map((t) => {
              const m = stats.memberById.get(t.memberId)
              const kind = taskKind(t)
              return (
                <article className="care-entry" key={t.id}>
                  <div>
                    {m ? <Person member={m} /> : t.memberId}
                    <p>{t.reason}</p>
                    {kind !== 'General' && !t.reason.startsWith(kind) && <small>{kind}</small>}
                  </div>
                  <div>
                    <strong className={!done && t.due < day ? 'overdue' : ''}>
                      {done ? 'Due ' + displayDate(t.due, true) : dueLabel(t, day)}
                    </strong>
                    <small>{officers.get(t.officer) ?? 'Unavailable · ' + t.officer}</small>
                    {!done && t.due > day && (
                      <small>
                        {reminderDate(t) <= day
                          ? 'Reminder active'
                          : 'Reminder · ' + displayDate(reminderDate(t))}
                      </small>
                    )}
                  </div>
                  <div>
                    <span
                      className={'badge ' + (done ? 'green' : t.status === 'Open' ? 'grey' : 'amber')}
                    >
                      {t.status}
                    </span>
                    {t.escalation && !done && (
                      <small className={needsAcknowledgement(t) ? 'overdue' : ''}>
                        {needsAcknowledgement(t) ? 'Awaiting review' : 'Acknowledged'} ·{' '}
                        {t.escalation.cause}
                      </small>
                    )}
                  </div>
                  <Button variant="outline" size="sm" onClick={() => open({ type: 'task', task: t })}>
                    Review
                  </Button>
                </article>
              )
            })}
          </>
        )}
      />
    </>
  )
}

function NoticeList({ title, items, section }: { title: string; items: Task[]; section: string }) {
  const { stats, open, go } = useChurch()
  const day = today()
  if (!items.length) return null
  return (
    <div>
      <PanelTitle title={title + ' · ' + items.length}>
        <Button variant="link" size="sm" onClick={() => go('Follow-up', section)}>
          View all <ArrowRight />
        </Button>
      </PanelTitle>
      {items.slice(0, 5).map((t) => {
        const m = stats.memberById.get(t.memberId)
        return (
          <button className="list-line" key={t.id} onClick={() => open({ type: 'task', task: t })}>
            <span>
              <strong>{m ? fullName(m) : t.memberId}</strong>
              <small>{section === 'escalated' ? t.escalation?.cause : taskKind(t)}</small>
            </span>
            <small>{dueLabel(t, day)}</small>
          </button>
        )
      })}
    </div>
  )
}

export function Alerts() {
  const { stats, manageCare, go, admin, data } = useChurch()
  const { escalations, reminders } = careNotifications(stats.open, today(), manageCare)
  const requests = admin ? data.correctionRequests || [] : []
  return (
    <div className="stack">
      {requests.length > 0 && (
        <Button variant="outline" onClick={() => go('Activity log')}>
          View correction requests ({requests.length})
        </Button>
      )}
      <NoticeList title="Awaiting acknowledgement" items={escalations} section="escalated" />
      <NoticeList title="Follow-up reminders" items={reminders} section="reminders" />
      {!reminders.length && !escalations.length && <p>No follow-up reminders due.</p>}
      {manageCare && (
        <div>
          <PanelTitle title="For review" />
          <ReviewList />
        </div>
      )}
    </div>
  )
}
