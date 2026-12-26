import { useState, type FormEvent } from 'react'
import { Network } from 'lucide-react'
import { defaultOrgSettings, optionalKinds } from '../../../shared/organization'
import { Button, useChurch } from '../../components/common'
import { api, message } from '../../lib/api'

const details = {
  branch: ['Branches', 'One primary place of worship'],
  department: ['Departments', 'One or more service teams'],
  fellowship: ['Fellowships', 'One or more fellowship groups'],
}

export function OrganizationSettings() {
  const { data, station, notify } = useChurch()
  const current = data.orgSettings ?? defaultOrgSettings
  const [values, setValues] = useState(current)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const changed = optionalKinds.some((k) => current[k] !== values[k])
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !changed) return
    setBusy(true)
    setError('')
    try {
      await api('organization/settings', values, 'PATCH')
      await station.reload()
      notify('Organization settings updated.')
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="surface padded org-options" onSubmit={save} aria-busy={busy}>
      <h2>
        <Network size={19} />
        Organization settings
      </h2>
      <p>
        Every member can join several committees and one residential zone. Choose which other groups your
        church uses.
      </p>
      <fieldset disabled={busy} aria-label="Optional groups">
        {optionalKinds.map((kind) => (
          <label key={kind}>
            <input
              type="checkbox"
              checked={values[kind]}
              aria-label={details[kind][0]}
              onChange={(e) => {
                setValues({ ...values, [kind]: e.target.checked })
                setError('')
              }}
            />
            <span>
              {details[kind][0]}
              <small>{details[kind][1]}</small>
            </span>
          </label>
        ))}
      </fieldset>
      <div>
        <small>Only unused categories can be hidden. You can show them again at any time.</small>
        <Button type="submit" variant="outline" disabled={!changed || busy}>
          {busy ? 'Saving…' : 'Save organization settings'}
        </Button>
      </div>
      {error && <p role="alert">{error}</p>}
    </form>
  )
}
