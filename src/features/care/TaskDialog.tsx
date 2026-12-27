import { useState, type FormEvent } from 'react'
import {
  canContact,
  defaultReminder,
  needsAcknowledgement,
  reminderDate,
  taskKind,
} from '../../../shared/care'
import { departed, taskResults, type Member, type Task, type TaskKind } from '../../../shared/types'
import { Button, Dialog, useChurch } from '../../components/common'
import { dayOffset, displayDate, displayTime, fullName, membershipId, today } from '../../lib/analytics'
import { api, ApiError, message } from '../../lib/api'

type Props = { task?: Task; member?: Member; reason?: string; kind?: TaskKind }
type Action = 'escalate' | 'acknowledge'

function welcomeType(person?: Member): TaskKind {
  if (person?.status === 'Visitor') return 'Visitor welcome'
  if (person?.status === 'New Member') return 'New member integration'
  return 'General'
}

function contactLine(person: Member) {
  const channel = person.preferredChannel || (person.phone ? 'Phone Call' : 'Email')
  const address =
    channel === 'Email'
      ? person.email
      : channel === 'WhatsApp'
        ? person.whatsapp
        : channel === 'Phone Call' || channel === 'SMS'
          ? person.phone
          : undefined
  return address ? channel + ' · ' + address : 'No details available for the preferred contact method.'
}

function historyDate(at: string) {
  const lagosDay = new Date(Date.parse(at) + 3600000).toISOString().slice(0, 10)
  return displayDate(lagosDay, true) + ' · ' + displayTime(at)
}

function History({ task }: { task: Task }) {
  if (!task.history.length) return null
  return (
    <section>
      <h3>Contact history</h3>
      {task.history
        .slice()
        .reverse()
        .map((item, i) => (
          <div className="history-row" key={i}>
            <small>
              {item.by} · {historyDate(item.at)}
            </small>
            {item.event === 'escalation' && <strong>Escalation</strong>}
            {item.event === 'acknowledgement' && <strong>Supervisor acknowledgement</strong>}
            {item.result && <strong>{item.result}</strong>}
            {item.outcome !== item.result && <p>{item.outcome}</p>}
          </div>
        ))}
    </section>
  )
}

export function TaskDialog(props: Props) {
  const { close, open, data, manageCare } = useChurch()
  const { task } = props
  const latest = task && data.tasks.find((t) => t.id === task.id)
  const allowed = manageCare || (data.user.role === 'care' && latest?.officer === data.user.id)
  return (
    <Dialog title={task ? 'Review follow-up' : 'Assign follow-up'} onClose={close}>
      {!allowed || (task && !latest) ? (
        <p role="alert">This follow-up is no longer available to you.</p>
      ) : latest && latest.version !== task?.version ? (
        <div className="stack">
          <p role="alert">This follow-up changed. Review the latest version before editing.</p>
          <Button onClick={() => open({ type: 'task', task: latest })}>Review latest version</Button>
        </div>
      ) : (
        <TaskForm key={task?.id ?? props.member?.id ?? 'new'} {...props} />
      )}
    </Dialog>
  )
}

function TaskForm({ task, member, reason, kind }: Props) {
  const { data, stats, manageCare, station, open, close, notify } = useChurch()
  const [memberId, setMember] = useState(task?.memberId || member?.id || '')
  const [category, setCategory] = useState(kind ?? welcomeType(member))
  const [officer, setOfficer] = useState(task?.officer || '')
  const [status, setStatus] = useState(task?.status)
  const [due, setDue] = useState(task?.due ?? dayOffset(today(), 3))
  const [remindOn, setReminder] = useState(() => (task ? reminderDate(task) : defaultReminder(due)))
  const [action, setAction] = useState<Action>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState<'changed' | 'access'>()
  const person = stats.memberById.get(memberId)
  const approved = data.contactEligibility?.[memberId] === true
  // Pastors receive a permission flag without the member's contact fields.
  const eligible =
    person &&
    approved &&
    canContact(data.user.role === 'pastor' ? { ...person, contactConsent: approved } : person, today())
  const completed = task?.status === 'Completed'
  const reopening = completed && status !== 'Completed'
  const duplicate = (!task || reopening) && stats.open.find((t) => t.memberId === memberId)
  const restricted =
    (!task || reopening) &&
    !eligible &&
    (person?.status === 'Visitor' || (task ? taskKind(task) : category) !== 'General')
  const escalation = task?.escalation
  const needsNote =
    task && ((!completed && status === 'Completed') || (escalation && due !== task.due && due > today()))
  const missingOfficer = manageCare && !!officer && !data.officers.some((o) => o.id === officer)
  const unavailable =
    manageCare &&
    ((!data.officers.length && !task) || (missingOfficer && (reopening || officer !== task?.officer)))

  function changeDue(next: string) {
    if (next && (!remindOn || !due || remindOn === defaultReminder(due) || remindOn > next))
      setReminder(defaultReminder(next))
    setDue(next)
  }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (saving || conflict || (!action && (duplicate || restricted || unavailable))) return
    const values = Object.fromEntries(new FormData(e.currentTarget))
    const outcome = String(values.outcome || '').trim()
    if ((action || needsNote) && !outcome) return setError('Add a short note before saving.')
    if (!task && !String(values.reason || '').trim())
      return setError('Enter a reason for this follow-up.')
    const body = action
      ? { action, outcome }
      : {
          ...values,
          outcome: outcome || undefined,
          result: values.result || undefined,
          remindOn: task && remindOn === reminderDate(task) ? undefined : values.remindOn,
        }
    setSaving(true)
    setError('')
    try {
      if (task) await api('tasks/' + task.id, { ...body, version: task.version ?? 0 }, 'PATCH')
      else await api('tasks', body)
      await station.reload()
      close()
      notify(
        action === 'escalate'
          ? 'Follow-up escalated.'
          : action === 'acknowledge'
            ? 'Escalation acknowledged.'
            : task
              ? 'Follow-up updated.'
              : 'Follow-up assigned.',
      )
    } catch (err) {
      setError(message(err))
      if (err instanceof ApiError && [401, 403, 404, 409].includes(err.status)) {
        if (err.status !== 409) setConflict('access')
        else if (task) setConflict('changed')
        await station.reload()
      }
    } finally {
      setSaving(false)
    }
  }

  if (conflict === 'access') return <p role="alert">This follow-up is no longer available to you.</p>
  return (
    <div className="task-dialog stack">
      {task && (
        <header>
          <h2>{person ? fullName(person) : task.memberId}</h2>
          <p>{task.reason}</p>
          <small>
            {taskKind(task)} · {task.status} · Due {displayDate(task.due, true)}
          </small>
        </header>
      )}
      {person &&
        (!eligible ? (
          <p className="callout warning">Direct contact is restricted. Keep this review internal.</p>
        ) : (
          data.user.role !== 'pastor' && !completed && <p className="callout">{contactLine(person)}</p>
        ))}
      {task && !completed && (
        <div className="task-review">
          {escalation && (
            <div>
              <h3>Escalated · {escalation.cause}</h3>
              <small>
                {escalation.acknowledgedAt
                  ? 'Acknowledged by ' +
                    escalation.acknowledgedBy +
                    ' · ' +
                    historyDate(escalation.acknowledgedAt)
                  : 'Awaiting supervisor review'}
              </small>
            </div>
          )}
          {!action && (!escalation || (manageCare && needsAcknowledgement(task))) && (
            <Button
              variant="outline"
              size="sm"
              disabled={saving || !!conflict}
              onClick={() => {
                setError('')
                setAction(escalation ? 'acknowledge' : 'escalate')
              }}
            >
              {escalation ? 'Acknowledge escalation' : 'Escalate now'}
            </Button>
          )}
        </div>
      )}
      {action && (
        <form className="stack" onSubmit={save}>
          <label>
            {action === 'escalate' ? 'Escalation reason' : 'Supervisor note'}
            <textarea
              name="outcome"
              required
              autoFocus
              maxLength={500}
              placeholder="Leave out sensitive pastoral details."
            />
          </label>
          <small>Only this note will be saved. Save other changes separately.</small>
          <div className="actions">
            <Button type="submit" disabled={saving || !!conflict}>
              {action === 'escalate' ? 'Send escalation' : 'Confirm acknowledgement'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={saving}
              onClick={() => {
                setAction(undefined)
                setError('')
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}
      {(!completed || manageCare) && (
        <form className="stack" hidden={!!action} onSubmit={save}>
          {!task && (
            <>
              <label>
                Member or visitor
                <select
                  name="memberId"
                  value={memberId}
                  required
                  onChange={(e) => {
                    setMember(e.target.value)
                    setCategory(welcomeType(stats.memberById.get(e.target.value)))
                    setError('')
                  }}
                >
                  <option value="">Select a person</option>
                  {data.members
                    .filter((m) => !departed(m))
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {fullName(m)} · {membershipId(m)}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Follow-up type
                <select
                  name="kind"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as TaskKind)}
                >
                  <option>General</option>
                  {person?.status === 'Visitor' && <option>Visitor welcome</option>}
                  {(person?.status === 'New Member' || person?.registrationType === 'New Member') && (
                    <option>New member integration</option>
                  )}
                </select>
              </label>
              <label>
                Reason
                <textarea
                  name="reason"
                  required
                  maxLength={500}
                  key={memberId}
                  defaultValue={memberId === member?.id ? reason : undefined}
                />
              </label>
            </>
          )}
          {manageCare && (
            <label>
              Follow-up officer
              <select
                name="officer"
                required
                value={officer}
                onChange={(e) => setOfficer(e.target.value)}
              >
                <option value="">Select officer</option>
                {missingOfficer && <option value={officer}>{officer} · Unavailable</option>}
                {data.officers.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {task && (
            <div className="two">
              <label>
                Status
                <select
                  name="status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as Task['status'])}
                >
                  <option>Open</option>
                  <option>In progress</option>
                  <option>Completed</option>
                </select>
              </label>
              <label>
                Outcome
                <select name="result">
                  <option value="">Select if applicable</option>
                  {taskResults
                    .filter((r) => eligible || r === 'Referred' || r === 'No further contact')
                    .map((r) => (
                      <option key={r}>{r}</option>
                    ))}
                </select>
              </label>
            </div>
          )}
          {status !== 'Completed' && (
            <div className="two">
              {manageCare && (
                <label>
                  Due date
                  <input
                    type="date"
                    name="due"
                    required
                    value={due}
                    onChange={(e) => changeDue(e.target.value)}
                  />
                </label>
              )}
              <label>
                Reminder date
                <input
                  type="date"
                  name="remindOn"
                  required
                  max={due}
                  value={remindOn}
                  onChange={(e) => setReminder(e.target.value)}
                />
              </label>
            </div>
          )}
          {task && (
            <label>
              Outcome or contact attempt
              <textarea
                name="outcome"
                required={!!needsNote}
                maxLength={500}
                placeholder="Record the outcome without sensitive pastoral details."
              />
            </label>
          )}
          {needsNote && <small>Add a short note when completing or postponing this follow-up.</small>}
          {unavailable && (
            <p className="callout warning">Select an active follow-up officer to assign this task.</p>
          )}
          {restricted && <p className="callout warning">This assignment requires contact permission.</p>}
          {duplicate && (
            <div className="callout warning">
              This person already has an open follow-up.
              <Button
                type="button"
                size="sm"
                variant="link"
                onClick={() => open({ type: 'task', task: duplicate })}
              >
                Review existing follow-up
              </Button>
            </div>
          )}
          <Button disabled={saving || !!conflict || unavailable || !!duplicate || restricted}>
            {task ? 'Save update' : 'Assign follow-up'}
          </Button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {task && <History task={task} />}
    </div>
  )
}
