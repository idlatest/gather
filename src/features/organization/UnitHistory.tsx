import { useEffect, useState } from 'react'
import type { OrgUnit, UnitHistoryEntry } from '../../../shared/types'
import { Button, Dialog, Paginated, SearchBox, useChurch } from '../../components/common'
import { displayDate } from '../../lib/analytics'
import { api, message } from '../../lib/api'

export function UnitHistory({ unit, close }: { unit: OrgUnit; close: () => void }) {
  const { stats } = useChurch()
  const displayId = (id: string) => stats.memberById.get(id)?.publicId ?? id
  const [entries, setEntries] = useState<UnitHistoryEntry[]>()
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let active = true
    api<UnitHistoryEntry[]>('units/' + encodeURIComponent(unit.id) + '/history')
      .then((items) => {
        if (active) setEntries(items)
      })
      .catch((cause) => {
        if (active) setError(message(cause))
      })
    return () => {
      active = false
    }
  }, [unit.id, attempt])
  const needle = query.trim().toLowerCase()
  const matches = entries?.filter((item) =>
    [item.memberName, item.memberId, displayId(item.memberId), item.action, item.detail, item.by]
      .join(' ')
      .toLowerCase()
      .includes(needle),
  )
  return (
    <Dialog title="Membership history" onClose={close} wide>
      <div className="org-form org-history">
        <p>
          <strong>{unit.name}</strong> · All membership and leadership changes
        </p>
        {error ? (
          <>
            <p role="alert">{error}</p>
            <Button
              variant="outline"
              onClick={() => {
                setError('')
                retry(attempt + 1)
              }}
            >
              Try again
            </Button>
          </>
        ) : !matches ? (
          <p role="status">Loading history…</p>
        ) : (
          <>
            {!!entries?.length && (
              <SearchBox
                placeholder="Search by name, ID, position or action…"
                value={query}
                onChange={setQuery}
              />
            )}
            <Paginated
              key={needle}
              items={matches}
              limit={8}
              empty={needle ? 'No matching changes.' : 'No membership changes recorded yet.'}
              render={(items) => (
                <ol>
                  {items.map((item) => (
                    <li key={item.id} className="history-row">
                      <strong>
                        {item.memberName || displayId(item.memberId)} · {item.action}
                      </strong>
                      <small>{item.date ? displayDate(item.date, true) : 'Date unknown'}</small>
                      {item.detail && <p>{item.detail}</p>}
                      <small>
                        {displayId(item.memberId)}
                        {item.by && ' · Recorded by ' + item.by}
                      </small>
                    </li>
                  ))}
                </ol>
              )}
            />
          </>
        )}
      </div>
    </Dialog>
  )
}
