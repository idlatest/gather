import { NoticeBoard } from '../workspace/NoticeBoard'
import { unitNames, isEnabled } from '../../../shared/organization'
import { useEffect, useMemo, useState } from 'react'
import { CalendarClock, MailCheck, RefreshCw, ShieldCheck, Users } from 'lucide-react'
import {
  channels,
  deliveryStates,
  exclusions,
  messageKinds,
  type MessageDraft,
  type MessagePreview,
  type MessageStatus,
} from '../../../shared/messages'
import { Button, PageTitle, useChurch } from '../../components/common'
import { displayDate, fullName, membershipId, today } from '../../lib/analytics'
import { api, message } from '../../lib/api'

function initialDraft(): MessageDraft {
  const next = new Date(Date.now() + 3600000 + 15 * 60000).toISOString()
  return { kind: 'Announcement', date: next.slice(0, 10), time: next.slice(11, 16), text: '' }
}

function Audience({ preview }: { preview: Omit<MessagePreview, 'ticket'> }) {
  const { stats } = useChurch()
  const { audience, recipients, body } = preview
  const excluded = Object.values(audience.excluded).reduce((n, count) => n + count, 0)
  return (
    <>
      <div className="msg-body">{body}</div>
      <div className="msg-count">
        <Users size={18} />
        <strong>{audience.total} eligible</strong> · {excluded} excluded
      </div>
      <dl className="msg-channels">
        {channels.map((name) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{audience.channels[name]}</dd>
          </div>
        ))}
      </dl>
      {excluded > 0 && (
        <details>
          <summary>Why people were excluded</summary>
          {exclusions
            .filter((reason) => audience.excluded[reason])
            .map((reason) => (
              <p className="msg-row" key={reason}>
                {reason}
                <strong>{audience.excluded[reason]}</strong>
              </p>
            ))}
        </details>
      )}
      {recipients.length > 0 && (
        <details>
          <summary>Review recipients</summary>
          <ul className="msg-list">
            {recipients.map(({ id, channel }) => {
              const person = stats.memberById.get(id)
              return (
                <li key={id} className="msg-row">
                  <span>
                    {person && fullName(person)} · {person ? membershipId(person) : id}
                  </span>
                  <span>{channel}</span>
                </li>
              )
            })}
          </ul>
        </details>
      )}
    </>
  )
}

function DeliveryIssues({ batchId }: { batchId: string }) {
  const [items, setItems] = useState<{ id: string; state: string }[]>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function load() {
    setBusy(true)
    setError('')
    try {
      setItems(await api<{ id: string; state: string }[]>('messages/' + batchId + '/issues'))
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <p>Check these references with the provider before scheduling another attempt.</p>
      <Button variant="outline" size="sm" disabled={busy} onClick={load}>
        {items ? 'Refresh references' : 'View provider references'}
      </Button>
      {error && <p role="alert">{error}</p>}
      {items && (
        <ul className="msg-list">
          {items.map((item) => (
            <li key={item.id} className="msg-row">
              {item.state}
              <code>{item.id}</code>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

const templates = {
  Announcement: 'Join us for our upcoming church gathering. We look forward to seeing you.',
  Birthday: 'Happy birthday! Your church family wishes you a joyful year ahead.',
  Anniversary: 'Happy anniversary from your church family. Wishing you many more years of joy together.',
  'Service reminder':
    'We look forward to worshipping together. Please bring your membership card if available.',
  'Visitor welcome':
    'Thank you for visiting us. We hope you felt welcome and would be glad to see you again.',
}
export function Messages({
  initialIds,
  onConsumed,
}: { initialIds?: string[]; onConsumed?: () => void } = {}) {
  const { data, notify } = useChurch()
  const [draft, setDraft] = useState<MessageDraft>(() => ({ ...initialDraft(), memberIds: initialIds }))
  useEffect(() => {
    if (initialIds) onConsumed?.()
  }, [initialIds, onConsumed])
  const [preview, setPreview] = useState<MessagePreview>()
  const [status, setStatus] = useState<MessageStatus>()
  const [approved, setApproved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [revision, reload] = useState(0)
  const refresh = () => reload((n) => n + 1)
  const pending = status?.batches.some((b) => b.counts.Waiting || b.counts.Sending)
  useEffect(() => {
    let current = true
    api<MessageStatus>('messages')
      .then((result) => {
        if (current) {
          setStatus(result)
          setLoadError('')
        }
      })
      .catch((e) => {
        if (current) setLoadError(message(e))
      })
    return () => {
      current = false
    }
  }, [revision])
  useEffect(() => {
    if (!pending) return
    const timer = setInterval(() => {
      if (!document.hidden) reload((n) => n + 1)
    }, 15000)
    return () => clearInterval(timer)
  }, [pending])
  const departments = useMemo(
    () => [...new Set(data.members.flatMap((m) => unitNames(m, 'department')))].sort(),
    [data.members],
  )
  const services = useMemo(
    () =>
      data.events
        .filter((e) => e.date + 'T' + e.time > draft.date + 'T' + draft.time)
        .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)),
    [data.events, draft.date, draft.time],
  )
  function edit(change: Partial<MessageDraft>) {
    setDraft({ ...draft, ...change })
    setPreview(undefined)
    setApproved(false)
    setError('')
  }
  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  function review() {
    void run(async () => {
      setApproved(false)
      setPreview(undefined)
      setPreview(await api<MessagePreview>('messages/preview', draft))
    })
  }
  function save(live: boolean) {
    if (!preview || !preview.audience.total || (live && (!preview.live || !approved))) return
    void run(async () => {
      const result = await api<{ pending?: boolean }>('messages', {
        draft,
        ticket: preview.ticket,
        live,
        confirmed: true,
      })
      setDraft(initialDraft())
      setPreview(undefined)
      setApproved(false)
      refresh()
      notify(
        result?.pending
          ? 'Submitted for independent approval.'
          : live
            ? 'Message scheduled.'
            : 'Rehearsal saved. No messages sent.',
      )
    })
  }
  function decide(id: string, decision: 'approve' | 'withdraw') {
    if (
      !window.confirm(
        decision === 'approve'
          ? 'Schedule this live message for the reviewed audience?'
          : 'Withdraw this request without sending?',
      )
    )
      return
    void run(async () => {
      await api('messages/' + id + '/decision', { decision })
      refresh()
      notify(decision === 'approve' ? 'Live message scheduled.' : 'Message request withdrawn.')
    })
  }
  function cancel(id: string) {
    if (
      !window.confirm(
        'Cancel every waiting delivery for this message? Sent and in-progress requests cannot be recalled.',
      )
    )
      return
    void run(async () => {
      await api('messages/' + id + '/cancel', {})
      refresh()
      notify('Waiting deliveries cancelled.')
    })
  }
  return (
    <div className="stack msg-page">
      <PageTitle
        title="Messages"
        subtitle="Choose an audience, review permissions and schedule a message."
      >
        {status && (
          <span className="msg-mode">
            <ShieldCheck size={17} />
            {status.enabled ? 'Gateway configured' : 'Rehearsal only'}
          </span>
        )}
      </PageTitle>
      {!!status?.pending?.length && (
        <section className="surface padded stack">
          <h2>Awaiting second approval</h2>
          <p>
            Only another system administrator can approve a live delivery. Unapproved requests expire at
            the scheduled time.
          </p>
          {status.pending.map((item) => (
            <details key={item.id} className="ops-section">
              <summary>
                {item.author} · {displayDate(item.draft.date, true)} · {item.draft.time} WAT ·{' '}
                {item.preview.audience.total} recipients
              </summary>
              <Audience preview={item.preview} />
              {item.preview.estimate && <p>Estimated cost ₦{item.preview.estimate.naira.toFixed(2)}</p>}
              <div className="actions">
                {!item.own && data.user.role === 'system' && (
                  <Button disabled={busy} onClick={() => decide(item.id, 'approve')}>
                    Approve live message
                  </Button>
                )}
                <Button variant="outline" disabled={busy} onClick={() => decide(item.id, 'withdraw')}>
                  Withdraw request
                </Button>
              </div>
            </details>
          ))}
        </section>
      )}
      {loadError && <p role="alert">Unable to load history. {loadError}</p>}
      {error && <p role="alert">{error}</p>}
      <NoticeBoard />
      <div className="msg-columns">
        <form
          className="surface padded"
          onSubmit={(e) => {
            e.preventDefault()
            review()
          }}
        >
          <fieldset className="stack" disabled={busy}>
            <h2>Compose message</h2>
            {draft.memberIds && (
              <div className="callout">
                <strong>{draft.memberIds.length} selected for this message</strong>
                <p>Only these people will be considered. Review exclusions before approval.</p>
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  onClick={() => edit({ memberIds: undefined })}
                >
                  Remove selection filter
                </Button>
              </div>
            )}
            <div className="msg-fields">
              <label>
                Message type
                <select
                  value={draft.kind}
                  onChange={(e) =>
                    edit({ kind: e.target.value as MessageDraft['kind'], serviceId: undefined })
                  }
                >
                  {messageKinds.map((kind) => (
                    <option key={kind}>{kind}</option>
                  ))}
                </select>
              </label>
              {isEnabled(data.orgSettings, 'department') && (
                <label>
                  Department
                  <select
                    value={draft.department ?? ''}
                    onChange={(e) => edit({ department: e.target.value || undefined })}
                  >
                    <option value="">All departments</option>
                    {departments.map((d) => (
                      <option key={d}>{d}</option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <div className="msg-fields">
              <label>
                Send date
                <input
                  type="date"
                  required
                  min={today()}
                  value={draft.date}
                  onChange={(e) => edit({ date: e.target.value, serviceId: undefined })}
                />
              </label>
              <label>
                Time in Lagos
                <input
                  type="time"
                  required
                  value={draft.time}
                  onChange={(e) => edit({ time: e.target.value, serviceId: undefined })}
                />
              </label>
            </div>
            {draft.kind === 'Service reminder' && (
              <label>
                Upcoming service
                <select
                  required
                  value={draft.serviceId ?? ''}
                  onChange={(e) => edit({ serviceId: e.target.value || undefined })}
                >
                  <option value="">Choose a later service</option>
                  {services.map((event) => (
                    <option key={event.id} value={event.id}>
                      {event.name} · {displayDate(event.date)} · {event.time}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="msg-fields">
              {(['committee', 'zone'] as const).map((kind) => (
                <label key={kind}>
                  {kind === 'zone' ? 'Zone' : 'Committee'}
                  <select
                    value={draft[kind] ?? ''}
                    onChange={(e) => edit({ [kind]: e.target.value || undefined })}
                  >
                    <option value="">All {kind}s</option>
                    {[...new Set(data.members.flatMap((m) => unitNames(m, kind)))].sort().map((name) => (
                      <option key={name}>{name}</option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <label>
              Use a template
              <select
                value=""
                onChange={(e) => {
                  const value = e.target.value
                  if (value && (!draft.text || window.confirm('Replace the current message text?')))
                    edit({ text: value })
                }}
              >
                <option value="">Choose text…</option>
                <option value={templates[draft.kind]}>Suggested {draft.kind.toLowerCase()}</option>
                {status?.batches
                  .filter((b) => b.draft.kind === draft.kind)
                  .slice(0, 10)
                  .map((b) => (
                    <option key={b.id} value={b.draft.text}>
                      {b.draft.text.slice(0, 55)}
                    </option>
                  ))}
              </select>
            </label>
            {draft.kind === 'Anniversary' && <p>Matches wedding anniversaries on the selected date.</p>}
            {draft.kind === 'Visitor welcome' && (
              <p>
                First-time visitors registered in the preceding 30 days, including the send date, with
                adult age and contact permission recorded.
              </p>
            )}
            {draft.kind === 'Birthday' && (
              <p>Only people with a birthday on the selected date will be included.</p>
            )}
            <label>
              Message text
              <textarea
                required
                rows={5}
                maxLength={480}
                placeholder="Write a message for the whole audience…"
                value={draft.text}
                onChange={(e) => edit({ text: e.target.value })}
              />
            </label>
            <p className="msg-row">
              Keep personal and care details private.<span>{draft.text.length}/480</span>
            </p>
            <Button type="submit" disabled={!draft.text.trim()}>
              <Users />
              Preview audience
            </Button>
          </fieldset>
        </form>
        <section className="surface padded stack msg-review" aria-label="Audience preview">
          <h2>Audience preview</h2>
          {preview ? (
            <Audience preview={preview} />
          ) : (
            <div className="msg-empty">
              <MailCheck size={35} />
              <strong>Review before scheduling</strong>
              <p>Preview the final text and check who can receive it by email, SMS or WhatsApp.</p>
            </div>
          )}
          <p>
            Only eligible adults with recorded contact permission and a unique preferred destination are
            included.
          </p>
          {(preview ? !preview.live : status && !status.enabled) && (
            <p className="msg-note">No delivery gateway is enabled. Rehearsals never send messages.</p>
          )}
          {preview?.estimate && (
            <p className="msg-note">
              Estimated cost ₦{preview.estimate.naira.toFixed(2)}{' '}
              {preview.estimate.limit !== undefined && ' · Batch limit ₦' + preview.estimate.limit}.
              Check actual provider charges.
            </p>
          )}
          {preview && preview.audience.total > 0 && (
            <>
              <Button variant="outline" disabled={busy} onClick={() => save(false)}>
                Save rehearsal
              </Button>
              {preview.live && (
                <>
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={approved}
                      disabled={busy}
                      onChange={(e) => setApproved(e.target.checked)}
                    />
                    I approve live delivery to {preview.audience.total} recipients on{' '}
                    {displayDate(draft.date, true)} at {draft.time} WAT.
                  </label>
                  <Button
                    disabled={
                      busy ||
                      !approved ||
                      !!(preview.estimate?.limit && preview.estimate.naira > preview.estimate.limit)
                    }
                    onClick={() => save(true)}
                  >
                    <CalendarClock />
                    {preview.requiresApproval ? 'Request independent approval' : 'Schedule live message'}
                  </Button>
                </>
              )}
            </>
          )}
        </section>
      </div>
      <section className="surface msg-history">
        <div className="panel-title">
          <h2>Message history</h2>
          <Button variant="outline" size="sm" onClick={refresh}>
            <RefreshCw />
            Refresh
          </Button>
        </div>
        {status?.batches.map((b) => (
          <article className="stack" key={b.id}>
            <div className="msg-row">
              <h3>
                {b.draft.kind} ·{' '}
                {[
                  b.draft.department,
                  b.draft.committee,
                  b.draft.zone,
                  b.draft.memberIds && 'Selected people',
                ]
                  .filter(Boolean)
                  .join(' · ') || 'All eligible recipients'}
              </h3>
              <span className="msg-mode">{b.live ? 'Live' : 'Rehearsal'}</span>
            </div>
            <p>
              {displayDate(b.draft.date, true)} · {b.draft.time} WAT · {b.author} · {b.audience.total}{' '}
              eligible
            </p>
            <div className="msg-body">{b.body}</div>
            {b.live && (
              <p>
                {deliveryStates
                  .filter((s) => b.counts[s])
                  .map((s) => s + ' ' + b.counts[s])
                  .join(' · ')}
              </p>
            )}
            {!!(b.counts.Uncertain || b.counts.Failed) && <DeliveryIssues batchId={b.id} />}
            {!!b.counts.Waiting && (
              <Button variant="outline" disabled={busy} onClick={() => cancel(b.id)}>
                Cancel waiting deliveries
              </Button>
            )}
          </article>
        ))}
        {!status?.batches.length && (
          <p className="msg-placeholder">
            {status
              ? 'Your rehearsals and scheduled messages will appear here.'
              : loadError
                ? 'History unavailable.'
                : 'Loading messages…'}
          </p>
        )}
        {status?.enabled && (
          <p className="msg-placeholder">
            Accepted means the gateway received the request. Delivery to the recipient is unconfirmed.
          </p>
        )}
      </section>
    </div>
  )
}
