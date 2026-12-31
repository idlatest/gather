import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, Printer } from 'lucide-react'
import {
  AssignmentFilters,
  matchesUnits,
  unitSummary,
  type UnitFilters,
} from '../registration/UnitFilters'
import { Button, Dialog, Paginated, SearchBox, useChurch } from '../../components/common'
import { isRegistered, memberMatches, membershipId, nameWithMiddle } from '../../lib/analytics'
import { api, message } from '../../lib/api'
import { BulkSheets, type PrintableCard } from './BulkSheets'

const limit = 300
const statuses = ['New Member', 'Active Member', 'On Leave', 'Student']
type Batch = { cards: PrintableCard[]; brandingRevision: string | null }
type Preview = { cards: PrintableCard[]; stamp: string }
type Props = { onClose: () => void; query: string; unit?: string; groups?: UnitFilters; filter: string }

async function preload(src: string) {
  const image = new Image()
  image.src = src
  await image.decode().catch(() => {
    throw Error('A card image could not be loaded. Retry before printing.')
  })
}

export function BulkCards({ onClose, query, unit, groups, filter }: Props) {
  const { data, church, station } = useChurch()
  const [search, setSearch] = useState(query)
  const [assignments, setAssignments] = useState<UnitFilters>(groups ?? { department: unit })
  const [status, setStatus] = useState(statuses.includes(filter) ? filter : '')
  const [selection, setSelection] = useState(new Set<string>())
  const [preview, setPreview] = useState<Preview>()
  const [progress, setProgress] = useState<number>()
  const [error, setError] = useState('')
  const job = useRef(0)
  useEffect(
    () => () => {
      job.current++
    },
    [],
  )

  const people = useMemo(
    () =>
      data.members
        .filter(isRegistered)
        .sort(
          (a, b) =>
            a.surname.localeCompare(b.surname) ||
            a.firstName.localeCompare(b.firstName) ||
            a.id.localeCompare(b.id),
        ),
    [data.members],
  )
  const matches = people.filter(
    (m) =>
      matchesUnits(m, assignments, data.orgSettings) &&
      (!status || m.status === status) &&
      memberMatches(m, search),
  )
  const selected = people.filter((m) => selection.has(m.id))
  const pending = matches.filter((m) => !selection.has(m.id))
  const room = limit - selection.size
  const hidden = selection.size - (matches.length - pending.length)
  const removed = selected.length !== selection.size
  const working = progress !== undefined
  const stamp = JSON.stringify([
    church,
    data.branding?.revision,
    ...selected.map((m) => [m.id, m.publicId, m.qrHash, m.profileVersion, data.photoVersions?.[m.id]]),
  ])
  const ready = preview?.stamp === stamp && !removed
  const firstIndex =
    ready && selected.length === limit ? matches.findIndex((m) => m.id === selected[0]?.id) : -1
  const next =
    firstIndex >= 0 && selected.every((member, i) => matches[firstIndex + i]?.id === member.id)
      ? matches.slice(firstIndex + limit, firstIndex + limit * 2)
      : []
  function select(ids: string[], checked = true) {
    setError('')
    const next = new Set(selection)
    for (const id of ids) checked ? next.add(id) : next.delete(id)
    setSelection(next)
  }
  function reset() {
    setSearch('')
    setAssignments({})
    setStatus('')
  }
  async function prepare() {
    if (!selected.length || removed || working || !station.online) return
    const task = ++job.current
    setProgress(0)
    setError('')
    try {
      const cards: PrintableCard[] = []
      for (let offset = 0; offset < selected.length; offset += 20) {
        const ids = selected.slice(offset, offset + 20).map((m) => m.id)
        const batch = await api<Batch>('cards/batch', { ids })
        if (job.current !== task) return
        if (batch.brandingRevision !== (data.branding?.revision ?? null))
          throw Error('Church branding changed. Reload the directory and prepare the cards again.')
        if (
          batch.cards.length !== ids.length ||
          batch.cards.some(
            (card, i) =>
              card.id !== ids[i] || !card.token || card.publicId !== selected[offset + i]?.publicId,
          )
        )
          throw Error(
            'The cards do not match the selection. Reload the directory and prepare the cards again.',
          )
        const images = batch.cards.flatMap((card) => (card.photo ? [card.photo] : []))
        if (!offset && data.branding?.logo) images.push(data.branding.logo)
        if (images.length) {
          await Promise.all(images.map(preload))
          if (job.current !== task) return
        }
        cards.push(...batch.cards)
        setProgress(cards.length)
      }
      setPreview({ cards, stamp })
    } catch (e) {
      if (job.current === task) setError(message(e))
    } finally {
      if (job.current === task) setProgress(undefined)
    }
  }
  return (
    <Dialog title="Print membership cards" wide onClose={onClose}>
      <div className="bulk-dialog">
        {preview ? (
          <>
            <div className="bulk-controls">
              <div className="actions">
                <Button variant="outline" size="sm" onClick={() => setPreview(undefined)}>
                  <ChevronLeft />
                  Change selection
                </Button>
                {next.length > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setSelection(new Set(next.map((m) => m.id)))
                      setPreview(undefined)
                    }}
                  >
                    Select next {next.length}
                  </Button>
                )}
                <Button disabled={!ready || !station.online} onClick={() => window.print()}>
                  <Printer />
                  Print A4 sheets
                </Button>
              </div>
              {ready && station.online ? (
                <p>
                  {preview.cards.length} selected · {Math.ceil(preview.cards.length / 10)} A4{' '}
                  {preview.cards.length > 10 ? 'sheets' : 'sheet'}. Use portrait at 100% scale with
                  headers and footers off. Keep printed cards private.
                </p>
              ) : (
                <p role="alert">
                  Profiles, cards or connectivity changed. Return to selection and prepare the cards
                  again online.
                </p>
              )}
            </div>
            {ready && station.online && (
              <BulkSheets cards={preview.cards} church={church} brand={data.branding} />
            )}
          </>
        ) : (
          <>
            <p>
              Choose up to {limit} current members. Each A4 sheet fits ten 86 × 54 mm cards. Existing QR
              codes stay valid.
            </p>
            <fieldset className="bulk-options" disabled={working}>
              <div className="bulk-filters">
                <SearchBox
                  value={search}
                  onChange={setSearch}
                  placeholder="Find members by name or ID"
                />
                <AssignmentFilters
                  cards
                  members={people}
                  settings={data.orgSettings}
                  filters={assignments}
                  onChange={setAssignments}
                />
                <select
                  aria-label="Card membership status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                >
                  <option value="">All current members</option>
                  {statuses.map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </div>
              <div className="bulk-choice">
                <strong>
                  {matches.length} {matches.length === 1 ? 'match' : 'matches'}
                </strong>
                <Button
                  variant="link"
                  disabled={!pending.length || room <= 0}
                  onClick={() => select(pending.slice(0, room).map((m) => m.id))}
                >
                  {pending.length > room && room > 0 ? 'Select first ' + room : 'Select matches'}
                </Button>
                {(search || Object.values(assignments).some(Boolean) || status) && (
                  <Button variant="link" onClick={reset}>
                    Reset filters
                  </Button>
                )}
              </div>
              <div className="bulk-list">
                <Paginated
                  key={JSON.stringify([search, assignments, status])}
                  limit={8}
                  items={matches}
                  empty="No current members match these filters."
                  render={(page) =>
                    page.map((member) => (
                      <label key={member.id}>
                        <input
                          type="checkbox"
                          checked={selection.has(member.id)}
                          disabled={!selection.has(member.id) && !room}
                          onChange={(e) => select([member.id], e.target.checked)}
                        />
                        <span>
                          {nameWithMiddle(member)} <small>{membershipId(member)}</small>
                        </span>
                        <small>{unitSummary(member, data.orgSettings) || member.status}</small>
                      </label>
                    ))
                  }
                />
              </div>
            </fieldset>
            {removed && (
              <p role="alert">
                A selected member is no longer available. Clear the selection and try again.
              </p>
            )}
            {error && <p role="alert">{error}</p>}
            <div className="bulk-choice">
              {working ? (
                <>
                  <progress max={selection.size} value={progress} aria-label="Cards prepared" />
                  <span role="status">
                    {progress} of {selection.size} prepared
                  </span>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      job.current++
                      setProgress(undefined)
                    }}
                  >
                    Cancel
                  </Button>
                </>
              ) : (
                <>
                  <strong>
                    {selection.size} selected{hidden > 0 ? ' · ' + hidden + ' outside filter' : ''}
                  </strong>
                  <Button
                    variant="link"
                    disabled={!selection.size}
                    onClick={() => select([...selection], false)}
                  >
                    Clear selection
                  </Button>
                  <Button disabled={!selection.size || removed || !station.online} onClick={prepare}>
                    Prepare cards
                  </Button>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </Dialog>
  )
}
