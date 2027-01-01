import { useRef, useState, type ReactNode } from 'react'
import { ArrowUpRight } from 'lucide-react'
import type { Member } from '../../../shared/types'
import { ReportActions } from './ReportActions'
import { Dialog, Paginated, Person, SearchBox, Button } from '../../components/common'
import { memberMatches, nameWithMiddle } from '../../lib/analytics'

export type ReportPerson = { member: Member; category?: string; detail?: string }

type Props = {
  title: string
  context: string
  label: string
  people: () => ReportPerson[]
  initial?: string
  children: ReactNode
  disabled?: boolean
}

// Resolve against the current scoped report only while open. Never store the
// roster or selection in the URL or local storage.
export function ReportPeople({ title, context, label, people, initial, children, disabled }: Props) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="view-people"
        aria-label={disabled ? label : label + ' · View people'}
        aria-haspopup={disabled ? undefined : 'dialog'}
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        {children}
        {!disabled && <ArrowUpRight size={15} aria-hidden />}
      </button>
      {open && (
        <Dialog
          title={title}
          onClose={() => {
            setOpen(false)
            // Restore keyboard focus after the modal releases its focus trap.
            requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }))
          }}
        >
          <PeopleList context={context} rows={people()} initial={initial} />
        </Dialog>
      )}
    </>
  )
}

function PeopleList({
  context,
  rows,
  initial,
}: {
  context: string
  rows: ReportPerson[]
  initial?: string
}) {
  const [query, setQuery] = useState('')
  const [selected, select] = useState(initial ?? '')
  const [checked, setChecked] = useState(new Set<string>())
  const [review, setReview] = useState(false)
  const selectedRows = rows.filter((row) => checked.has(row.member.id))
  const reviewing = review && selectedRows.length > 0
  const categories = new Map<string, number>()
  if (initial) categories.set(initial, 0)
  for (const { category } of rows) {
    if (category) categories.set(category, (categories.get(category) ?? 0) + 1)
  }
  const filter = categories.has(selected) ? selected : ''
  const matches = rows
    .filter(({ member, category }) =>
      reviewing
        ? checked.has(member.id)
        : (!filter || filter === category) && (!query.trim() || memberMatches(member, query)),
    )
    .sort(
      (a, b) =>
        a.member.surname.localeCompare(b.member.surname) ||
        nameWithMiddle(a.member).localeCompare(nameWithMiddle(b.member)),
    )
  return (
    <div className="report-people">
      <p>{context}</p>
      {!reviewing && categories.size > 1 && (
        <select aria-label="Filter people" value={filter} onChange={(e) => select(e.target.value)}>
          <option value="">All ({rows.length})</option>
          {[...categories].map(([label, count]) => (
            <option key={label} value={label}>
              {label} ({count})
            </option>
          ))}
        </select>
      )}
      {!reviewing && (
        <SearchBox value={query} onChange={setQuery} placeholder="Search name or card number…" />
      )}
      <div className="actions">
        {!reviewing && (
          <Button
            size="sm"
            variant="outline"
            disabled={!matches.length}
            onClick={() => setChecked(new Set([...checked, ...matches.map((row) => row.member.id)]))}
          >
            Select matches
          </Button>
        )}
        {selectedRows.length > 0 && (
          <>
            <Button size="sm" variant="outline" onClick={() => setReview(!reviewing)}>
              {reviewing ? 'Back to results' : 'Show selected'} ({selectedRows.length})
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setChecked(new Set())
                setReview(false)
              }}
            >
              Clear selection
            </Button>
          </>
        )}
      </div>
      {selectedRows.length > 0 && (
        <ReportActions
          rows={selectedRows}
          onAssigned={() => {
            setChecked(new Set())
            setReview(false)
          }}
        />
      )}
      <small role="status">
        {matches.length} {matches.length === 1 ? 'person' : 'people'}
      </small>
      <Paginated
        key={JSON.stringify([filter, query, reviewing])}
        items={matches}
        limit={8}
        empty="No matching people."
        render={(page) => (
          <ul>
            {page.map(({ member, category, detail }) => (
              <li key={member.id}>
                <input
                  type="checkbox"
                  aria-label={'Select ' + nameWithMiddle(member) + ' ' + (member.publicId ?? '')}
                  checked={checked.has(member.id)}
                  onChange={(e) => {
                    const next = new Set(checked)
                    if (e.target.checked) next.add(member.id)
                    else next.delete(member.id)
                    if (!next.size) setReview(false)
                    setChecked(next)
                  }}
                />
                <Person member={member} showMiddleName subtitle={member.publicId || member.status} />
                <small>{[category, detail].filter(Boolean).join(' · ')}</small>
              </li>
            ))}
          </ul>
        )}
      />
    </div>
  )
}
