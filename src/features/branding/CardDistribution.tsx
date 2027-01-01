import { useState } from 'react'
import type { Member } from '../../../shared/types'
import { currentCard, distributionStatuses, type Handoff } from '../../../shared/distribution'
import { Button, Dialog, Paginated, Person, SearchBox, useChurch } from '../../components/common'
import { isRegistered, memberMatches, nameWithMiddle } from '../../lib/analytics'
import { api, message } from '../../lib/api'
import { cardTime, printEntry } from './card-printing'

export function CardDistribution({ member }: { member: Member }) {
  const { admin, data, station, notify } = useChurch()
  const [action, setAction] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [history, setHistory] = useState<Handoff[]>()
  if (!admin || !isRegistered(member)) return null
  const previous = data.cardDistribution?.[member.id]
  const status = currentCard(data, member)
  const withdraw = action === 'Lost' || action === 'Revoked'
  async function load() {
    if (history) {
      setHistory(undefined)
      return
    }
    setBusy(true)
    setError('')
    try {
      setHistory(await api<Handoff[]>('cards/' + member.id + '/distribution'))
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  async function save() {
    if (busy || !action) return
    setBusy(true)
    setError('')
    try {
      await api('cards/distribution', {
        ...printEntry(member, data),
        previous: previous?.at ?? null,
        status: action,
        reason: reason.trim() || undefined,
      })
      setAction('')
      setReason('')
      setHistory(undefined)
      await station.reload()
      notify(
        withdraw
          ? 'Previous credential cancelled. A new card is ready to print.'
          : 'Distribution recorded.',
      )
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <details className="ops-section">
      <summary>Card distribution · {status}</summary>
      {previous && (
        <p>
          {previous.by} · {cardTime(previous.at)}
        </p>
      )}
      {action ? (
        <div className="stack" role="group" aria-label="Confirm card update">
          <strong>
            {nameWithMiddle(member)} · {member.publicId} · {action}
          </strong>
          <p>
            {withdraw
              ? 'This cancels the old credential immediately on the server and creates a replacement. Reconnect all offline stations.'
              : action === 'Collected'
                ? 'Verify the recipient and hand over the printed card before confirming.'
                : 'Confirm that the printed card is available at the collection desk.'}
          </p>
          {withdraw && (
            <label>
              Reason
              <input maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
          )}
          <div className="actions">
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => {
                setAction('')
                setReason('')
              }}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={!station.online || busy || (withdraw && !reason.trim())}
              onClick={save}
            >
              {withdraw ? 'Confirm replacement' : 'Confirm ' + action.toLowerCase()}
            </Button>
          </div>
        </div>
      ) : (
        <div className="actions">
          {status === 'Printed' && (
            <Button
              size="sm"
              disabled={busy || !station.online}
              onClick={() => setAction('Ready for collection')}
            >
              Mark ready
            </Button>
          )}
          {(status === 'Printed' || status === 'Ready for collection') && (
            <Button size="sm" disabled={busy || !station.online} onClick={() => setAction('Collected')}>
              Record collection
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={busy || !station.online}
            onClick={() => setAction('Lost')}
          >
            Report lost
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={busy || !station.online}
            onClick={() => setAction('Revoked')}
          >
            Revoke and replace
          </Button>
          <Button variant="link" size="sm" disabled={busy || !station.online} onClick={load}>
            {history ? 'Hide card history' : 'Card history'}
          </Button>
        </div>
      )}
      {history?.map((entry, i) => (
        <small key={i}>
          {cardTime(entry.at)} · {entry.status} · {entry.by}
          {entry.reason ? ' · ' + entry.reason : ''}
        </small>
      ))}
      {history?.length === 0 && <small>No distribution events yet.</small>}
      {error && <p role="alert">{error}</p>}
    </details>
  )
}

export function DistributionDialog({ onClose }: { onClose: () => void }) {
  const { admin, data } = useChurch()
  const [filter, select] = useState('')
  const [query, search] = useState('')
  if (!admin) return null
  const members = data.members.filter(isRegistered)
  const matches = members.filter(
    (m) => (!filter || currentCard(data, m) === filter) && memberMatches(m, query),
  )
  return (
    <Dialog title="Card distribution" wide onClose={onClose}>
      <div className="stack">
        <p>
          Current cards only. Select a status to filter. Open a member profile and expand Card
          distribution to record a handover.
        </p>
        <div className="ops-grid">
          {distributionStatuses.map((stage) => (
            <button
              key={stage}
              aria-pressed={filter === stage}
              onClick={() => select(filter === stage ? '' : stage)}
            >
              <small>{stage}</small>
              <strong>{members.filter((m) => currentCard(data, m) === stage).length}</strong>
            </button>
          ))}
        </div>
        <SearchBox value={query} onChange={search} placeholder="Search cards by name or number…" />
        <small role="status">{matches.length} matching cards</small>
        <Paginated
          items={matches}
          key={query + filter}
          limit={8}
          render={(list) =>
            list.map((m) => (
              <div key={m.id} className="mini-line">
                <Person member={m} showMiddleName />
                <small>{currentCard(data, m)}</small>
              </div>
            ))
          }
        />
      </div>
    </Dialog>
  )
}
