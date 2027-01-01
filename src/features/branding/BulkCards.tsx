import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, Printer } from 'lucide-react'
import type { Member } from '../../../shared/types'
import {
  AssignmentFilters,
  matchesUnits,
  unitSummary,
  type UnitFilters,
} from '../registration/UnitFilters'
import { Button, Dialog, Paginated, SearchBox, useChurch } from '../../components/common'
import {
  displayDate,
  isRegistered,
  memberMatches,
  membershipId,
  nameWithMiddle,
} from '../../lib/analytics'
import { api, ApiError, message } from '../../lib/api'
import { BulkSheets, type PrintableCard } from './BulkSheets'
import { cardTime, defaultRange, printEntry, printWindow } from './card-printing'
import { PrintFilters } from './PrintFilters'
import { PrintConfirmation } from './PrintConfirmation'

const limit = 300
const statuses = ['New Member', 'Active Member', 'On Leave', 'Student']
type Batch = { cards: PrintableCard[]; brandingRevision: string | null }
type Preview = { cards: PrintableCard[]; stamp: string }
type Entry = ReturnType<typeof printEntry>
type Props = {
  initialIds?: string[]
  onClose: () => void
  query: string
  unit?: string
  groups?: UnitFilters
  filter: string
}

async function preload(src: string) {
  const image = new Image()
  image.src = src
  await image.decode().catch(() => {
    throw Error('A card image could not be loaded. Retry before printing.')
  })
}

export function BulkCards({ initialIds, onClose, query, unit, groups, filter }: Props) {
  const { data, church, station } = useChurch()
  const [search, setSearch] = useState(query)
  const [assignments, setAssignments] = useState<UnitFilters>(groups ?? { department: unit })
  const [status, setStatus] = useState(statuses.includes(filter) ? filter : '')
  const [range, setRange] = useState(() => defaultRange())
  const [review, setReview] = useState<{ previous: boolean; cards: Entry[] }>()
  const [selection, setSelection] = useState(() => {
    const ids = new Set(initialIds)
    return new Map(
      data.members
        .filter((m) => ids.has(m.id) && isRegistered(m))
        .slice(0, limit)
        .map((m) => [m.id, printEntry(m, data)]),
    )
  })
  const [showSelected, setShowSelected] = useState(selection.size > 0)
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
  const printed = people.filter((m) => data.cardPrints?.[m.id]).length
  const windowFilter = printWindow(range, data)
  const matches = people.filter(
    (m) =>
      windowFilter.matches(m) &&
      matchesUnits(m, assignments, data.orgSettings) &&
      (!status || m.status === status) &&
      memberMatches(m, search),
  )
  const selected = people.filter((m) => selection.has(m.id))
  // Remember each card's state when checked. Filters control visibility only.
  const stale = new Set(selection.keys())
  const entries = selected.map((m) => {
    const entry = selection.get(m.id)!
    if (entry.qrHash === m.qrHash && entry.printedAt === (data.cardPrints?.[m.id] ?? null))
      stale.delete(m.id)
    return entry
  })
  const reprints = entries.filter((entry) => entry.printedAt).length
  const pending = matches.filter((m) => !selection.has(m.id))
  const room = limit - selection.size
  const hidden = selection.size - (matches.length - pending.length)
  const changed = stale.size > 0
  const working = progress !== undefined
  const stamp = JSON.stringify([
    church,
    data.branding?.revision,
    ...selected.map((m) => [
      m.id,
      m.publicId,
      m.qrHash,
      m.profileVersion,
      data.photoVersions?.[m.id],
      data.cardPrints?.[m.id],
    ]),
  ])
  const ready = preview?.stamp === stamp && !changed
  const firstIndex =
    ready && selected.length === limit ? matches.findIndex((m) => m.id === selected[0]?.id) : -1
  const next =
    firstIndex >= 0 && selected.every((member, i) => matches[firstIndex + i]?.id === member.id)
      ? matches.slice(firstIndex + limit, firstIndex + limit * 2)
      : []
  function select(members: Member[], replace = false) {
    setError('')
    const next = new Map(replace ? undefined : selection)
    for (const m of members) next.set(m.id, printEntry(m, data))
    setSelection(next)
  }
  function deselect(ids: Iterable<string>) {
    setError('')
    const next = new Map(selection)
    for (const id of ids) next.delete(id)
    setSelection(next)
    if (!next.size) setShowSelected(false)
  }
  function reset() {
    setSearch('')
    setAssignments({})
    setStatus('')
    setRange(defaultRange())
  }
  function reviewCards(previous = false) {
    setReview({ previous, cards: entries })
  }
  const confirmation = review && (
    <PrintConfirmation
      {...review}
      onCancel={() => setReview(undefined)}
      onConfirmed={() => {
        setSelection(new Map())
        setShowSelected(false)
        setReview(undefined)
        setPreview(undefined)
      }}
    />
  )
  async function prepare() {
    if (!selected.length || changed || working || !station.online) return
    const task = ++job.current
    setProgress(0)
    setError('')
    try {
      const cards: PrintableCard[] = []
      for (let offset = 0; offset < selected.length; offset += 20) {
        const chunk = entries.slice(offset, offset + 20)
        const batch = await api<Batch>('cards/batch', { cards: chunk })
        if (job.current !== task) return
        if (batch.brandingRevision !== (data.branding?.revision ?? null))
          throw Error('Church branding changed. Reload the directory and prepare the cards again.')
        if (
          batch.cards.length !== chunk.length ||
          batch.cards.some(
            (card, i) =>
              card.id !== chunk[i].id || !card.token || card.publicId !== selected[offset + i]?.publicId,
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
      if (job.current === task && e instanceof ApiError && e.status === 409) await station.reload()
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
              {ready && review ? (
                confirmation
              ) : (
                <div className="actions">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setPreview(undefined)
                      setReview(undefined)
                    }}
                  >
                    <ChevronLeft />
                    Change selection
                  </Button>
                  {next.length > 0 && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        select(next, true)
                        setShowSelected(false)
                        setPreview(undefined)
                      }}
                    >
                      Replace selection with next {next.length}
                    </Button>
                  )}
                  <Button
                    disabled={!ready || !station.online}
                    onClick={() => {
                      window.print()
                      reviewCards()
                    }}
                  >
                    <Printer />
                    Print A4 sheets
                  </Button>
                </div>
              )}
              {ready && station.online ? (
                <p>
                  {preview.cards.length} selected · {Math.ceil(preview.cards.length / 10)} A4{' '}
                  {preview.cards.length > 10 ? 'sheets' : 'sheet'}. Use portrait at 100% scale with
                  headers and footers off. Keep printed cards private.
                  {reprints > 0 && <strong> Already printed · {reprints}</strong>}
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
            <fieldset className="bulk-options" disabled={working || !!review}>
              <div hidden={showSelected} className="bulk-search">
                <PrintFilters
                  range={range}
                  onChange={setRange}
                  total={people.length}
                  printed={printed}
                />
                {windowFilter.invalid ? (
                  <p role="alert">The end must be at or after the start.</p>
                ) : range.dateBy === 'added' &&
                  (range.from || range.until) &&
                  people.some((m) => !data.memberAddedAt?.[m.id]) ? (
                  <p>
                    Older records without an added time are hidden. Use Registration date to find them.
                  </p>
                ) : (
                  <p>
                    {range.status === 'pending'
                      ? range.dateBy === 'added'
                        ? 'Select dates to add times. For earlier print runs, select the cards and choose Mark already printed.'
                        : 'Registration dates come from membership forms. For entry times, choose Added to Gather.'
                      : 'Choose up to 300 cards. Reprinting keeps the existing QR code.'}
                  </p>
                )}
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
                    onClick={() => select(pending.slice(0, room))}
                  >
                    {pending.length > room && room > 0 ? 'Select first ' + room : 'Select matches'}
                  </Button>
                  {(search ||
                    Object.values(assignments).some(Boolean) ||
                    status ||
                    range.status !== 'pending' ||
                    range.dateBy !== 'added' ||
                    range.from ||
                    range.until) && (
                    <Button variant="link" onClick={reset}>
                      Reset filters
                    </Button>
                  )}
                </div>
              </div>
              {showSelected && (
                <div className="bulk-choice">
                  <strong>Selected cards</strong>
                  <Button variant="link" onClick={() => setShowSelected(false)}>
                    Back to filters
                  </Button>
                </div>
              )}
              <div className="bulk-list">
                <Paginated
                  key={showSelected ? 'selected' : JSON.stringify([search, assignments, status, range])}
                  limit={8}
                  items={showSelected ? selected : matches}
                  empty="No current members match these filters."
                  render={(page) =>
                    page.map((member) => (
                      <label key={member.id}>
                        <input
                          type="checkbox"
                          checked={selection.has(member.id)}
                          disabled={!selection.has(member.id) && !room}
                          onChange={(e) => (e.target.checked ? select([member]) : deselect([member.id]))}
                        />
                        <span>
                          {nameWithMiddle(member)} <small>{membershipId(member)}</small>
                          <small className="print-meta">
                            {range.dateBy === 'registered' || !data.memberAddedAt?.[member.id]
                              ? 'Registered ' + displayDate(member.registrationDate, true)
                              : 'Added ' + cardTime(data.memberAddedAt[member.id])}
                            {data.cardPrints?.[member.id] && (
                              <b>Printed · {cardTime(data.cardPrints[member.id])}</b>
                            )}
                            {stale.has(member.id) && <b>Card or print status changed</b>}
                          </small>
                        </span>
                        <small>{unitSummary(member, data.orgSettings) || member.status}</small>
                      </label>
                    ))
                  }
                />
              </div>
            </fieldset>
            {changed && !review && !working && (
              <div className="bulk-choice">
                <span role="alert">
                  A selected member, card or print status changed. Remove affected cards and review them
                  before selecting again.
                </span>
                <Button variant="link" onClick={() => deselect(stale)}>
                  Remove changed ({stale.size})
                </Button>
              </div>
            )}
            {error && !changed && <p role="alert">{error}</p>}
            {confirmation || (
              <div className="bulk-choice bulk-actions">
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
                    <strong role="status">
                      {selection.size} selected
                      {!showSelected && hidden > 0 ? ' · ' + hidden + ' outside filter' : ''}
                      {reprints > 0 ? ' · ' + reprints + ' already printed' : ''}
                    </strong>
                    {!!selection.size && !showSelected && (
                      <Button variant="link" onClick={() => setShowSelected(true)}>
                        Show selected
                      </Button>
                    )}
                    <Button
                      variant="link"
                      disabled={!selection.size}
                      onClick={() => deselect(selection.keys())}
                    >
                      Clear selection
                    </Button>
                    {!!selection.size && !changed && !reprints && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!station.online}
                        onClick={() => reviewCards(true)}
                      >
                        Mark already printed
                      </Button>
                    )}
                    <Button disabled={!selection.size || changed || !station.online} onClick={prepare}>
                      Prepare cards
                    </Button>
                  </>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </Dialog>
  )
}
