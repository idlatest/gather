import { useEffect, useRef, useState } from 'react'
import { Button, useChurch } from '../../components/common'
import { api, message } from '../../lib/api'
import { cardTime, type printEntry } from './card-printing'

type Props = {
  cards: ReturnType<typeof printEntry>[]
  previous?: boolean
  onCancel: () => void
  onConfirmed: () => void
}

// Browser print events also fire on cancellation. Only an explicit confirmation
// records a completed job, against the exact credentials that were selected.
export function PrintConfirmation({ cards, previous, onCancel, onConfirmed }: Props) {
  const { station, notify } = useChurch()
  const reprints = cards.filter((card) => card.printedAt).length
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const count = cards.length === 1 ? '1 card' : cards.length + ' cards'
  const prompt = useRef<HTMLDivElement>(null)
  useEffect(() => {
    prompt.current?.focus()
  }, [])

  async function confirm() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const { printedAt } = await api<{ printedAt: string }>('cards/confirm', {
        cards,
        previous,
        reason: reason.trim() || undefined,
      })
      await station.reload()
      onConfirmed()
      notify(count + ' marked as printed · ' + cardTime(printedAt))
    } catch (e) {
      setError(message(e))
      setBusy(false)
    }
  }

  return (
    <div
      className="print-confirm callout"
      role="group"
      aria-labelledby="print-prompt"
      ref={prompt}
      tabIndex={-1}
    >
      <strong id="print-prompt">
        {previous
          ? 'Mark ' + count + ' as already printed?'
          : cards.length === 1
            ? 'Did the card print successfully?'
            : 'Did all ' + count + ' print successfully?'}
      </strong>
      <p>
        {previous
          ? 'Only confirm cards you have already printed. Gather will record the confirmation time now.'
          : cards.length === 1
            ? 'Check the printed card before confirming. If you cancelled, leave it unconfirmed.'
            : 'Check every sheet before confirming. If printing failed, leave the batch unconfirmed and mark only the successful cards.'}
      </p>
      {reprints > 0 && (
        <label>
          Reason for reprinting ({reprints})
          <input
            maxLength={300}
            placeholder="Replacement, damaged print or other reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <Button
          size="sm"
          disabled={busy || !station.online || (reprints > 0 && !reason.trim())}
          onClick={confirm}
        >
          {busy ? 'Saving…' : 'Confirm printed'}
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={onCancel}>
          {previous ? 'Cancel' : 'Leave unconfirmed'}
        </Button>
      </div>
    </div>
  )
}
