import { useState } from 'react'
import type { Member } from '../../../shared/types'
import { Button, useChurch } from '../../components/common'
import { api, message } from '../../lib/api'
import { expectedAttendance, displayDate, today } from '../../lib/analytics'

export function AttendanceExpectation({ member }: { member: Member }) {
  const { admin, station, notify } = useChurch()
  const [mode, select] = useState<string>(member.attendanceExpectation?.mode ?? 'default')
  const [until, setUntil] = useState(member.attendanceExpectation?.until ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!admin) return null
  const flexible = member.registrationType === 'Distant Member'
  const current = member.attendanceExpectation
  const day = today()
  async function save() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await api('members/' + member.id + '/expectation', {
        mode,
        until: mode === 'flexible' && until ? until : undefined,
        profileVersion: member.profileVersion,
      })
      await station.reload()
      notify('Attendance expectation updated.')
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <details className="ops-section">
      <summary>
        Attendance expectation ·{' '}
        {member.status === 'On Leave' ? 'On leave' : expectedAttendance(member) ? 'Regular' : 'Flexible'}
      </summary>
      <p>
        Flexible attendance counts visits and excludes missed services from absence alerts and local
        participation rates. Leave takes precedence.
      </p>
      {current?.until && (
        <small>
          Flexible period {current.until < day ? 'ended' : 'through'} {displayDate(current.until, true)}
        </small>
      )}
      <div className="ops-controls">
        <label>
          Expectation
          <select value={mode} onChange={(e) => select(e.target.value)}>
            <option value="default">Default · {flexible ? 'Flexible' : 'Regular'}</option>
            <option value="regular">Regular</option>
            <option value="flexible">Flexible</option>
          </select>
        </label>
        {mode === 'flexible' && (
          <label>
            Through (optional)
            <input type="date" min={day} value={until} onChange={(e) => setUntil(e.target.value)} />
          </label>
        )}
        <Button
          size="sm"
          disabled={!station.online || busy || !!(mode === 'flexible' && until && until < day)}
          onClick={save}
        >
          Save expectation
        </Button>
      </div>
      {error && <p role="alert">{error}</p>}
    </details>
  )
}
