import { NoticeBoard } from '../workspace/NoticeBoard'
import { useEffect, useState, type FormEvent } from 'react'
import { CalendarDays, Inbox, RefreshCw, Send } from 'lucide-react'
import { reviewFields, type PortalRequest, type ReviewField } from '../../../shared/portal'
import { Button, Dialog, Empty, PageTitle, Paginated, useChurch } from '../../components/common'
import { dayOffset, displayDate, eventOrder, nameWithMiddle, today } from '../../lib/analytics'
import { api, message } from '../../lib/api'
import { MemberProfile } from '../Members'

const path = 'portal/requests'
function useRequests() {
  const { station, data } = useChurch()
  const [items, setItems] = useState<PortalRequest[]>()
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const refresh = () => setRevision((n) => n + 1)
  useEffect(() => {
    if (!station.online) return
    let stale = false
    setError('')
    setItems(undefined)
    api<PortalRequest[]>(path)
      .then((rows) => {
        if (!stale) setItems(rows)
      })
      .catch((e) => {
        if (!stale) setError(message(e))
      })
    return () => {
      stale = true
    }
  }, [revision, station.online, data.portalPending])
  const notice = !station.online
    ? 'Go online to manage requests.'
    : error || (!items ? 'Loading requests…' : '')
  return { items, refresh, notice }
}

function requestName(item: PortalRequest) {
  return item.kind === 'Profile correction' ? reviewFields[item.field] : item.kind
}

function Submitted({ items }: { items: PortalRequest[] }) {
  return (
    <Paginated
      items={items}
      limit={5}
      empty="No requests yet."
      render={(rows) => (
        <>
          {rows.map((item) => (
            <div className="mini-line" key={item.id}>
              <span>
                {requestName(item)}
                <small>
                  {displayDate(
                    new Date(Date.parse(item.createdAt) + 3600000).toISOString().slice(0, 10),
                    true,
                  )}
                </small>
              </span>
              <strong>{item.status}</strong>
            </div>
          ))}
        </>
      )}
    />
  )
}

function AttendanceRequest({ busy }: { busy: boolean }) {
  const { data } = useChurch()
  const member = data.members.find((item) => item.id === data.user.memberId)
  const present = new Set(
    data.attendance.filter((row) => row.memberId === member?.id).map((row) => row.eventId),
  )
  const services = data.events
    .filter(
      (service) =>
        member &&
        (present.has(service.id) || service.date >= member.registrationDate) &&
        service.date <= today(),
    )
    .sort(eventOrder)
  return (
    <>
      <label>
        Service and requested change
        <select name="event" required defaultValue="" disabled={busy}>
          <option value="">Choose a service</option>
          {services.map((service) => (
            <option key={service.id} value={service.id}>
              {present.has(service.id) ? 'Remove' : 'Add'} · {service.name} ·{' '}
              {displayDate(service.date, true)} · {service.time}
            </option>
          ))}
        </select>
      </label>
      <label>
        Reason for correction
        <input name="reason" required maxLength={240} disabled={busy} />
      </label>
      <small>
        The office will review this in the attendance correction queue. Avoid personal details.
      </small>
    </>
  )
}

function MemberRequests() {
  const { station, notify, data } = useChurch()
  const { items, refresh, notice } = useRequests()
  const [kind, setKind] = useState('Profile correction')
  const [field, setField] = useState<ReviewField>('firstName')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const already = items?.some(
    (item) =>
      item.status === 'Pending' &&
      item.kind === kind &&
      (item.kind !== 'Profile correction' || item.field === field),
  )
  async function request(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || already) return
    const form = event.currentTarget
    const values = new FormData(form)
    setBusy(true)
    setError('')
    try {
      if (kind === 'Attendance correction') {
        const eventId = values.get('event')
        const memberId = data.user.memberId
        const existing = data.attendance.find(
          (row) => row.memberId === memberId && row.eventId === eventId,
        )
        await api('corrections', {
          memberId,
          eventId,
          action: existing ? 'remove' : 'add',
          attendanceId: existing?.id,
          reason: values.get('reason'),
        })
      } else
        await api(
          path,
          kind === 'Profile correction' ? { kind, field, value: values.get('value') } : { kind },
        )
      form.reset()
      refresh()
      notify('Request sent to the church office.')
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="surface padded stack">
      <div className="portal-heading">
        <h2>Member requests</h2>
        <Button variant="ghost" size="sm" disabled={!station.online} onClick={refresh}>
          <RefreshCw />
          Refresh
        </Button>
      </div>
      {notice ? (
        <p role="status">{notice}</p>
      ) : (
        <>
          {data.directEditsDisabled && (
            <p>
              Submit corrections below. For other profile or photo changes, contact the church office.
            </p>
          )}
          <form className="portal-fields" onSubmit={request}>
            <label>
              Request type
              <select
                disabled={busy}
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value)
                  setError('')
                }}
              >
                <option>Profile correction</option>
                <option>Attendance correction</option>
                <option>Lost card</option>
                <option>Pastoral contact</option>
              </select>
            </label>
            {kind === 'Attendance correction' ? (
              <AttendanceRequest busy={busy} />
            ) : kind === 'Profile correction' ? (
              <>
                <label>
                  Field to correct
                  <select
                    disabled={busy}
                    value={field}
                    onChange={(e) => {
                      setField(e.target.value as ReviewField)
                      setError('')
                    }}
                  >
                    {Object.entries(reviewFields).map(([key, label]) => (
                      <option value={key} key={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Correct value
                  <input
                    key={field}
                    disabled={busy || already}
                    name="value"
                    type={
                      field === 'dob'
                        ? 'date'
                        : field === 'email'
                          ? 'email'
                          : field === 'phone' || field === 'whatsapp'
                            ? 'tel'
                            : 'text'
                    }
                    required
                    maxLength={120}
                  />
                </label>
              </>
            ) : (
              <p>
                {kind === 'Lost card'
                  ? 'The office will verify your report before replacing the card. The old QR code is active until replacement. Contact the office directly for urgent help.'
                  : 'Ask the office to arrange a conversation with a pastor. Personal notes are not collected here.'}
              </p>
            )}
            <Button disabled={busy || already}>
              <Send />
              {busy ? 'Submitting…' : 'Send request'}
            </Button>
          </form>
          {already && <small>A matching request is awaiting review.</small>}
          {error && <p role="alert">{error}</p>}
          {items && <Submitted items={items} />}
        </>
      )}
    </section>
  )
}

function Upcoming() {
  const { data } = useChurch()
  const now = new Date(Date.now() + 3600000).toISOString()
  const events = data.events
    .filter((e) => e.type !== 'Unit' && e.date + 'T' + e.time >= now.slice(0, 16))
    .sort((a, b) => eventOrder(b, a))
    .slice(0, 4)
  return (
    <section className="surface padded stack">
      <h2>Upcoming services</h2>
      {!events.length && <Empty>No upcoming services scheduled.</Empty>}
      {events.map((event) => (
        <div className="mini-line" key={event.id}>
          <CalendarDays size={17} />
          <span>{event.name}</span>
          <small>
            {displayDate(event.date, true)} · {event.time} WAT
          </small>
        </div>
      ))}
    </section>
  )
}

export function MemberPortal() {
  const { data, stats } = useChurch()
  const member = data.user.memberId ? stats.memberById.get(data.user.memberId) : undefined
  if (data.user.role !== 'member' || !member)
    return <Empty>Contact an administrator to link your profile.</Empty>
  const start = dayOffset(today(), -30)
  const visitsByEvent = data.attendance.filter((row) => {
    const date = stats.eventById.get(row.eventId)?.date
    return row.memberId === member.id && date && date >= start && date < today()
  })
  const sundays = stats.sundays.filter((d) => d.date >= start && d.date < today())
  const visits = sundays.filter((d) => d.ids.has(member.id)).length
  return (
    <>
      <PageTitle title="My profile" subtitle={'Welcome, ' + member.firstName} />
      <div className="portal-home">
        <section className="surface padded">
          <MemberProfile member={member} />
        </section>
        <div className="stack">
          <section className="surface padded stack portal-summary">
            <h2>My attendance</h2>
            <strong>
              {visitsByEvent.length} {visitsByEvent.length === 1 ? 'check-in' : 'check-ins'}
            </strong>
            <p>
              {visits} Sunday {visits === 1 ? 'visit' : 'visits'} · {displayDate(start, true)} –{' '}
              {displayDate(dayOffset(today(), -1), true)}
            </p>
          </section>
          <NoticeBoard />
          <Upcoming />
          <MemberRequests />
        </div>
      </div>
    </>
  )
}

function Review({ item, close, done }: { item: PortalRequest; close: () => void; done: () => void }) {
  const { stats, station } = useChurch()
  const [verified, setVerified] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const member = item.memberId && stats.memberById.get(item.memberId)
  async function decide(approve: boolean) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await api(path + '/' + item.id + '/decision', { approve, verified })
      done()
      void station.reload()
    } catch (e) {
      setError(message(e))
      setBusy(false)
    }
  }
  return (
    <Dialog
      title={item.kind}
      onClose={() => {
        if (!busy) close()
      }}
    >
      <div className="stack">
        {member && (
          <h3>
            {nameWithMiddle(member)} · {member.publicId}
          </h3>
        )}
        {item.kind === 'Registration' && (
          <>
            <h3>
              {[item.details.firstName, item.details.middleName, item.details.surname]
                .filter(Boolean)
                .join(' ')}
            </h3>
            <p>Phone · {item.details.phone}</p>
            <p>
              Adult declaration signed by {item.details.signature}. Approval creates a new member with
              contact messaging off. The member will need a separate login.
            </p>
          </>
        )}
        {item.kind === 'Profile correction' && (
          <>
            <h3>{reviewFields[item.field]}</h3>
            <p>Recorded at submission · {item.previous || 'Blank'}</p>
            <p>Proposed · {item.value}</p>
          </>
        )}
        {item.kind === 'Lost card' && (
          <p>
            Approval immediately replaces the current QR code. Refresh all stations and issue a new card.
          </p>
        )}
        {item.kind === 'Pastoral contact' && (
          <p>
            Arrange contact with a pastor through the agreed channel before approving this request. No
            automatic message is sent.
          </p>
        )}
        <label className="portal-check">
          <input
            type="checkbox"
            checked={verified}
            disabled={busy}
            onChange={(e) => setVerified(e.target.checked)}
          />
          {item.kind === 'Pastoral contact'
            ? 'I confirmed that contact was arranged.'
            : 'I independently verified the person and these details.'}
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="actions">
          <Button disabled={busy || !verified || !station.online} onClick={() => decide(true)}>
            {item.kind === 'Lost card' ? 'Approve and replace card' : 'Approve request'}
          </Button>
          <Button variant="outline" disabled={busy || !station.online} onClick={() => decide(false)}>
            Decline request
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

export function RequestInbox() {
  const { stats, station, admin, open, notify } = useChurch()
  const { items, refresh, notice } = useRequests()
  const [review, setReview] = useState<PortalRequest>()
  if (!admin) return null
  return (
    <section className="surface padded stack">
      <div className="portal-heading">
        <h2>
          <Inbox size={18} />
          Member requests {items && '(' + items.length + ')'}
        </h2>
        <Button size="sm" variant="ghost" disabled={!station.online} onClick={refresh}>
          <RefreshCw />
          Refresh requests
        </Button>
      </div>
      {notice ? (
        <p role="status">{notice}</p>
      ) : (
        items &&
        !!items.length && (
          <Paginated
            items={items}
            limit={6}
            render={(rows) => (
              <>
                {rows.map((row) => {
                  const member = row.memberId && stats.memberById.get(row.memberId)
                  return (
                    <div className="mini-line" key={row.id}>
                      <span>
                        {requestName(row)}{' '}
                        <small>
                          {row.createdAt.slice(0, 10)} ·{' '}
                          {member
                            ? nameWithMiddle(member)
                            : row.kind === 'Registration'
                              ? row.details.firstName + ' ' + row.details.surname
                              : 'Member unavailable'}
                        </small>
                      </span>
                      {member && (
                        <Button
                          size="sm"
                          variant="link"
                          onClick={() => open({ type: 'member', member })}
                        >
                          View profile
                        </Button>
                      )}
                      <Button size="sm" variant="outline" onClick={() => setReview(row)}>
                        Review request
                      </Button>
                    </div>
                  )
                })}
              </>
            )}
          />
        )
      )}
      {review && (
        <Review
          item={review}
          close={() => setReview(undefined)}
          done={() => {
            setReview(undefined)
            refresh()
            notify('Request reviewed.')
          }}
        />
      )}
    </section>
  )
}
