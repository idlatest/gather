import { defaultRange, type CardRange, type PrintStatus } from './card-printing'

type Props = {
  range: CardRange
  onChange: (value: CardRange) => void
  total: number
  printed: number
}

const labels: Record<PrintStatus, string> = { pending: 'To print', printed: 'Printed', all: 'All cards' }
export function PrintFilters({ range, onChange, total, printed }: Props) {
  const calendar = range.dateBy === 'registered'
  return (
    <div className="print-filter">
      <div role="group" aria-label="Print status" className="print-status">
        {(['pending', 'printed', 'all'] as const).map((status) => (
          <button
            type="button"
            key={status}
            aria-pressed={range.status === status}
            onClick={() => {
              if (status !== range.status) onChange(defaultRange(status))
            }}
          >
            {labels[status]}{' '}
            <span>{status === 'all' ? total : status === 'printed' ? printed : total - printed}</span>
          </button>
        ))}
      </div>
      <div className="print-range">
        <label>
          Filter by
          <select
            value={range.dateBy}
            onChange={(e) =>
              onChange({ ...defaultRange(range.status), dateBy: e.target.value as CardRange['dateBy'] })
            }
          >
            <option value="added">Added to Gather</option>
            <option value="registered">Registration date</option>
            {range.status !== 'pending' && <option value="printed">Print confirmed</option>}
          </select>
        </label>
        <label>
          From
          <input
            type="date"
            value={range.from}
            onChange={(e) =>
              onChange({
                ...range,
                from: e.target.value,
                startTime: e.target.value ? range.startTime : '',
              })
            }
          />
        </label>
        <label>
          Through
          <input
            type="date"
            value={range.until}
            onChange={(e) =>
              onChange({
                ...range,
                until: e.target.value,
                endTime: e.target.value ? range.endTime : '',
              })
            }
          />
        </label>
        {!calendar && (range.from || range.until) && (
          <>
            <small>Optional times in WAT</small>
            <label>
              Start time
              <input
                type="time"
                disabled={!range.from}
                value={range.startTime}
                onChange={(e) => onChange({ ...range, startTime: e.target.value })}
              />
            </label>
            <label>
              End time
              <input
                type="time"
                disabled={!range.until}
                value={range.endTime}
                onChange={(e) => onChange({ ...range, endTime: e.target.value })}
              />
            </label>
          </>
        )}
      </div>
    </div>
  )
}
