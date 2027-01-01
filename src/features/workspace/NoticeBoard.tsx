import { useState } from 'react'
import { Megaphone } from 'lucide-react'
import { noticeLimit, noticeLifetime, type Notice } from '../../../shared/notices'
import { Button, Dialog, useChurch } from '../../components/common'
import { dayOffset, displayDate, today } from '../../lib/analytics'
import { api, ApiError, message } from '../../lib/api'

function Contents({ item }: { item: Pick<Notice, 'title' | 'body' | 'through'> }) {
  return (
    <article className="notice-content">
      <h3>{item.title}</h3>
      <p>{item.body}</p>
      <small>Visible through {displayDate(item.through, true)} · Lagos time</small>
    </article>
  )
}

export function NoticeBoard() {
  const { admin, station, data } = useChurch()
  const [editing, setEditing] = useState<'new' | Notice>()
  if (!data.notices || (!admin && data.user.role !== 'member')) return null
  const current = data.notices.filter((item) => item.through >= today())
  if (!admin && !current.length) return null
  const list = current.map((item) => (
    <div key={item.id}>
      <Contents item={item} />
      {admin && (
        <Button
          size="sm"
          variant="link"
          disabled={!station.online}
          aria-label={'Withdraw notice ' + item.title}
          onClick={() => setEditing(item)}
        >
          Withdraw notice
        </Button>
      )}
    </div>
  ))
  return (
    <section className="surface padded stack notice-board" aria-label="Member notice board">
      <div className="actions">
        <Megaphone size={18} />
        <h2>Member notice board</h2>
        {admin && (
          <Button
            size="sm"
            variant="outline"
            disabled={!station.online || current.length >= noticeLimit}
            onClick={() => setEditing('new')}
          >
            Create notice
          </Button>
        )}
      </div>
      {admin ? (
        <>
          <small>
            For all signed-in members. Portal notices publish immediately, including in rehearsal mode.
            No SMS, email or WhatsApp is sent.
          </small>
          {!!current.length && (
            <details>
              <summary>
                {current.length} of {noticeLimit} notices active
              </summary>
              {list}
            </details>
          )}
          {current.length >= noticeLimit && <small>Withdraw a notice to make room for a new one.</small>}
          {editing && (
            <Editor
              withdrawing={editing === 'new' ? undefined : editing}
              close={() => setEditing(undefined)}
            />
          )}
        </>
      ) : (
        list
      )}
    </section>
  )
}

function Editor({ withdrawing, close }: { withdrawing?: Notice; close: () => void }) {
  const { station, notify } = useChurch()
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [through, setThrough] = useState(() => dayOffset(today(), 6))
  const [review, setReview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const draft = { title: title.trim(), body: body.trim(), through }
  async function save() {
    if (busy || !station.online || (!review && !withdrawing)) return
    setBusy(true)
    setError('')
    try {
      if (withdrawing) await api('notices/' + withdrawing.id + '/withdraw', { confirmed: true })
      else await api('notices', { ...draft, confirmed: true })
    } catch (e) {
      setError(
        e instanceof ApiError
          ? message(e)
          : 'Unable to confirm this change. Check the board before trying again.',
      )
      if (!(e instanceof ApiError) || e.status === 409) await station.reload().catch(() => {})
      setBusy(false)
      return
    }
    await station.reload().catch(() => {})
    notify(withdrawing ? 'Notice withdrawn.' : 'Notice published to the member portal.')
    close()
  }
  return (
    <Dialog
      title={
        withdrawing ? 'Withdraw member notice' : review ? 'Review member notice' : 'New member notice'
      }
      onClose={() => {
        if (!busy) close()
      }}
    >
      {review || withdrawing ? (
        <div className="stack">
          <Contents item={withdrawing || draft} />
          <p>
            {withdrawing
              ? 'This removes the notice from the board. Members may already have read it.'
              : 'Publish to all signed-in members now? This is visible immediately, even when external messaging is in rehearsal mode.'}
          </p>
          {error && (
            <p className="callout warning" role="alert">
              {error}
            </p>
          )}
          <div className="actions">
            {!withdrawing && (
              <Button
                disabled={busy}
                variant="outline"
                onClick={() => {
                  setError('')
                  setReview(false)
                }}
              >
                Edit notice
              </Button>
            )}
            <Button
              variant={withdrawing ? 'destructive' : 'default'}
              disabled={busy || !station.online}
              onClick={save}
            >
              {withdrawing ? 'Confirm withdrawal' : 'Publish notice'}
            </Button>
          </div>
        </div>
      ) : (
        <form
          className="stack notice-form"
          onSubmit={(e) => {
            e.preventDefault()
            setReview(true)
          }}
        >
          <p>
            Use church-wide announcements only. Leave out personal information, contact details and
            pastoral matters.
          </p>
          <label>
            Notice title
            <input required value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label>
            Notice content
            <textarea
              rows={5}
              required
              value={body}
              maxLength={800}
              onChange={(e) => setBody(e.target.value)}
            />
          </label>
          <label>
            Visible through (Lagos time)
            <input
              type="date"
              required
              value={through}
              min={today()}
              max={dayOffset(today(), noticeLifetime - 1)}
              onChange={(e) => setThrough(e.target.value)}
            />
          </label>
          <Button disabled={!draft.title || !draft.body || !through || !station.online} type="submit">
            Review notice
          </Button>
        </form>
      )}
    </Dialog>
  )
}
