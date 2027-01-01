import { useState } from 'react'
import { Bookmark, X } from 'lucide-react'
import { isEnabled } from '../../../shared/organization'
import { Button, useChurch } from '../../components/common'
import { memberUnits } from '../registration/UnitFilters'
import {
  choices,
  filterTitle,
  locationOptions,
  locations,
  orderOptions,
  presetKey,
  readPresets,
  type Criteria,
  type Filters,
} from './filters'

export function AdvancedFilters({
  filters,
  onChange,
  onLoad,
}: {
  filters: Filters
  onChange: (next: Filters) => void
  onLoad: (next: Filters) => void
}) {
  const { data, notify } = useChurch()
  const key = presetKey(data)
  const [saved, setSaved] = useState(() => readPresets(key))
  const [error, setError] = useState('')
  const { criteria, order } = filters
  function update(field: keyof Criteria, value: string) {
    onChange({ ...filters, criteria: { ...criteria, [field]: value } })
  }
  const selects = {
    registrationType: 'Registration type',
    age: 'Age group',
    gender: 'Gender',
    attendance: 'Confirmed attendance',
    ...locations,
  }
  const label = filterTitle(filters)
  function write(next: Filters[], description: string) {
    if (!key) return
    try {
      window.localStorage.setItem(key, JSON.stringify(next))
      setSaved(next)
      setError('')
      notify(description)
    } catch {
      setError('Unable to save filters. Check your browser’s storage permission.')
    }
  }
  function load(item: Filters) {
    if (memberUnits.some((kind) => item.groups[kind] && !isEnabled(data.orgSettings, kind))) {
      setError('This preset includes a disabled unit type. Review the organization settings first.')
      return
    }
    setError('')
    onLoad(item)
  }
  return (
    <div className="directory-advanced">
      <div className="directory-fields">
        {(Object.keys(selects) as Array<keyof typeof selects>).map((field) => {
          const options: string[] =
            field in choices
              ? choices[field as keyof typeof choices]
              : locationOptions(data.members, field as keyof typeof locations)
          const value = criteria[field] || ''
          return (
            <label key={field}>
              {selects[field]}
              <select value={value} onChange={(e) => update(field, e.target.value)}>
                <option value="">Any</option>
                {value && !options.includes(value) && (
                  <option value={value}>{value} (unavailable)</option>
                )}
                {options.map((option) => (
                  <option key={option}>{option}</option>
                ))}
              </select>
            </label>
          )
        })}
        <label>
          Registered from
          <input
            type="date"
            value={criteria.from ?? ''}
            onChange={(e) => update('from', e.target.value)}
          />
        </label>
        <label>
          Registered through
          <input type="date" value={criteria.to ?? ''} onChange={(e) => update('to', e.target.value)} />
        </label>
        <label>
          Sort by
          <select value={order} onChange={(e) => onChange({ ...filters, order: e.target.value })}>
            {orderOptions.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </select>
        </label>
      </div>
      {key && (
        <>
          <div className="actions">
            <Button
              variant="outline"
              size="sm"
              disabled={
                saved.length >= 12 ||
                saved.some((item) => filterTitle(item) === label) ||
                label === 'All people' ||
                !!(criteria.from && criteria.to && criteria.from > criteria.to)
              }
              onClick={() => write([...saved, filters], 'Filter saved.')}
            >
              <Bookmark /> Save filters
            </Button>
            <small>
              For your account on this browser. Excludes search text and selections. {saved.length} of 12
              saved.
            </small>
          </div>
          {!!saved.length && (
            <div aria-label="Saved filters" role="group" className="directory-presets">
              {saved.map((item, i) => (
                <div key={i}>
                  <button type="button" onClick={() => load(item)}>
                    {filterTitle(item)}
                  </button>
                  <button
                    type="button"
                    aria-label={'Remove saved filter ' + filterTitle(item)}
                    onClick={() =>
                      write(
                        saved.filter((_, n) => n !== i),
                        'Saved filter removed.',
                      )
                    }
                  >
                    <X size={15} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
