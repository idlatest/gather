import { useState } from 'react'
import { assignmentIssue, batchKinds } from '../../../shared/bulk-assignments'
import { isEnabled, unitNames } from '../../../shared/organization'
import type { Member, OrgUnit } from '../../../shared/types'
import { Button, Dialog, Paginated, useChurch } from '../../components/common'
import { membershipId, nameWithMiddle } from '../../lib/analytics'
import { api, ApiError, message } from '../../lib/api'
import { unitLabel } from '../registration/UnitFilters'

type Props = {
  members: Member[]
  onClose: () => void
  onSaved: (assigned: Member[]) => void
}

export function AssignMembers({ members, onClose, onSaved }: Props) {
  const { data, station, notify, admin } = useChurch()
  const [target, select] = useState<OrgUnit>()
  const [reason, describe] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)
  const [review, setReview] = useState(false)
  if (!admin) return null
  const units = data.units ?? []
  const unit = units.find(
    (u) => u.id === target?.id && u.version === target.version && isEnabled(data.orgSettings, u.kind),
  )
  const options = batchKinds.flatMap((kind) =>
    isEnabled(data.orgSettings, kind)
      ? units
          .filter((u) => u.kind === kind)
          .map((item) => ({ item, title: unitLabel(kind) + ' · ' + item.name }))
      : [],
  )
  const current = new Map(data.members.map((m) => [m.id, m.profileVersion]))
  const changed =
    stale ||
    (!!target && !unit) ||
    members.some((m) => !current.has(m.id) || m.profileVersion !== current.get(m.id))
  const rows = members.map((member) => ({ member, issue: unit && assignmentIssue(member, unit, units) }))
  const ready = rows.filter((row) => !row.issue).map((row) => row.member)
  const replacing = unit?.kind === 'zone' ? ready.filter((m) => m.zone).length : 0
  const canSave = unit && ready.length && !changed && !busy && station.online && reason.trim()
  async function save() {
    if (!unit || !canSave || !review) return
    setBusy(true)
    setError('')
    try {
      await api('units/' + unit.id + '/assignments', {
        version: unit.version,
        members: ready.map(({ id, profileVersion }) => ({ memberId: id, profileVersion })),
        reason: reason.trim(),
      })
    } catch (err) {
      const conflict = err instanceof ApiError && [404, 409].includes(err.status)
      setStale(conflict || !(err instanceof ApiError))
      setError(
        err instanceof ApiError
          ? message(err)
          : 'Save could not be confirmed. Reconnect and refresh before trying again.',
      )
      if (conflict) await station.reload().catch(() => {})
      setBusy(false)
      return
    }
    const refreshed = await station.reload().then(
      () => true,
      () => false,
    )
    notify(
      ready.length +
        ' assigned to ' +
        unit.name +
        (refreshed ? '.' : '. Refresh the directory to see changes.'),
    )
    onSaved(ready)
  }
  return (
    <Dialog
      title={review ? 'Confirm assignment' : 'Assign to unit'}
      wide
      onClose={() => {
        if (!busy) onClose()
      }}
    >
      <div className="stack">
        {options.length ? (
          <label>
            Target unit
            <select
              disabled={review || busy || changed}
              value={unit?.id ?? ''}
              onChange={(e) => {
                select(units.find((item) => item.id === e.target.value))
                setError('')
              }}
            >
              <option value="">Choose a unit</option>
              {options.map(({ item, title }) => (
                <option key={item.id} value={item.id}>
                  {title}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p>Create an enabled committee, zone, department or fellowship in Organization first.</p>
        )}
        {unit && (
          <>
            <p role="status">
              {ready.length} of {members.length} selected will be assigned.{' '}
              {members.length - ready.length} skipped.
              {unit.kind === 'zone'
                ? ' This replaces ' + replacing + ' existing zone assignments.'
                : ' Other assignments stay unchanged.'}
            </p>
            <Paginated
              key={unit.id}
              items={rows}
              limit={6}
              render={(page) => (
                <ul className="directory-review">
                  {page.map(({ member, issue }) => (
                    <li key={member.id}>
                      <div>
                        {nameWithMiddle(member)}
                        <small>
                          {membershipId(member)} ·{' '}
                          {unitNames(member, unit.kind).join(', ') || 'Unassigned'}
                        </small>
                      </div>
                      <small>
                        {issue || (unit.kind === 'zone' && member.zone ? 'Replace zone' : 'Add')}
                      </small>
                    </li>
                  ))}
                </ul>
              )}
            />
            <label>
              Reason for assignment
              <textarea
                rows={2}
                maxLength={500}
                readOnly={review}
                value={reason}
                onChange={(e) => describe(e.target.value)}
              />
            </label>
          </>
        )}
        {!station.online && <p role="alert">Connect to assign members.</p>}
        {error && <p role="alert">{error}</p>}
        {changed && <p role="alert">Close and review your selection against the latest records.</p>}
        <div className="actions">
          {review && (
            <Button variant="outline" disabled={busy} onClick={() => setReview(false)}>
              Back
            </Button>
          )}
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          {!review ? (
            <Button disabled={!canSave} onClick={() => setReview(true)}>
              Review assignment
            </Button>
          ) : (
            <Button disabled={!canSave} onClick={save}>
              {busy ? 'Saving…' : 'Confirm assignment (' + ready.length + ')'}
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  )
}
