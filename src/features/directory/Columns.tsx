import { useState, type CSSProperties } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import { Button, useChurch } from '../../components/common'
import { presetKey } from './filters'

const widths = { member: 240, assignments: 220 }
type Widths = typeof widths
function storedWidths(key?: string): Widths {
  if (!key) return widths
  try {
    const parsed = JSON.parse(window.localStorage.getItem(key) || '{}')
    const valid = (value: unknown) =>
      typeof value === 'number' && Number.isInteger(value) && value >= 160 && value <= 480
    if (valid(parsed?.member) && valid(parsed?.assignments))
      return { member: parsed.member, assignments: parsed.assignments }
  } catch {
    /* Widths still work without storage. */
  }
  return widths
}
export function useColumns() {
  const { data } = useChurch()
  const owner = presetKey(data)
  const key = owner ? 'columns:' + owner : undefined
  const [current, setCurrent] = useState(() => storedWidths(key))
  const apply = (next: Widths) => {
    setCurrent(next)
    if (!key) return
    try {
      window.localStorage.setItem(key, JSON.stringify(next))
    } catch {
      /* Private browsing. */
    }
  }
  const style = {
    '--member-width': current.member + 'px',
    '--assignment-width': current.assignments + 'px',
  } as CSSProperties
  const controls = (
    <details className="directory-columns">
      <summary>Column widths</summary>
      <div className="actions">
        {(['member', 'assignments'] as const).map((field) => (
          <label key={field}>
            {field === 'member' ? 'Member column' : 'Assignments column'} · {current[field]} px
            <input
              type="range"
              min="160"
              max="480"
              step="10"
              value={current[field]}
              onChange={(e) => apply({ ...current, [field]: Number(e.target.value) })}
            />
          </label>
        ))}
        <Button size="sm" variant="link" onClick={() => apply(widths)}>
          Reset widths
        </Button>
      </div>
    </details>
  )
  return { style, controls }
}

export function SortHeader({
  label,
  ascending,
  descending,
  order,
  onChange,
}: {
  label: string
  ascending: string
  descending: string
  order: string
  onChange?: (order: string) => void
}) {
  if (!onChange) return <th>{label}</th>
  const direction = order === ascending ? 'ascending' : order === descending ? 'descending' : undefined
  const Icon = direction === 'ascending' ? ArrowUp : direction === 'descending' ? ArrowDown : ArrowUpDown
  const next = direction === 'ascending' ? descending : ascending
  return (
    <th aria-sort={direction}>
      <button type="button" title={next} aria-label={'Sort by ' + label} onClick={() => onChange(next)}>
        {label} <Icon size={13} />
      </button>
    </th>
  )
}
