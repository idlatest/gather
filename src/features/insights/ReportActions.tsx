import { useState } from 'react'
import { canContact } from '../../../shared/care'
import { departed } from '../../../shared/types'
import { Button, Dialog, useChurch } from '../../components/common'
import { api, message } from '../../lib/api'
import { csv, download, isRegistered, nameWithMiddle, today, dayOffset } from '../../lib/analytics'
import { useReportExport } from './useReportExport'
import { BulkCards } from '../branding/BulkCards'
import type { ReportPerson } from './ReportPeople'

type Props = { rows: ReportPerson[]; onAssigned: () => void }

export function ReportActions({ rows, onAssigned }: Props) {
  const { admin, manageCare, composeFor, station } = useChurch()
  const [panel, setPanel] = useState<'cards' | 'assign'>()
  const ids = rows.map((row) => row.member.id)
  const { busy, run } = useReportExport('Selected report people', JSON.stringify(ids))
  const cards = rows.filter((row) => isRegistered(row.member)).map((row) => row.member.id)
  const offline = !station.online
  function exportSelected() {
    return run('CSV', rows.length, () => {
      download(
        'report-people-' + today() + '.csv',
        '\uFEFF' +
          csv([
            ['Card number', 'Name', 'Membership status', 'Group', 'Detail'],
            ...rows.map(({ member, category, detail }) => [
              member.publicId ?? '',
              nameWithMiddle(member),
              member.status,
              category ?? '',
              detail ?? '',
            ]),
          ]),
      )
    })
  }
  return (
    <div className="report-actions">
      <strong>{rows.length} selected across all filters</strong>
      <div className="actions">
        <Button variant="outline" size="sm" disabled={offline || busy} onClick={exportSelected}>
          Export selected
        </Button>
        {manageCare && (
          <Button variant="outline" size="sm" disabled={offline} onClick={() => setPanel('assign')}>
            Assign follow-up
          </Button>
        )}
        {admin && composeFor && (
          <Button
            variant="outline"
            size="sm"
            disabled={offline || ids.length > 1000}
            onClick={() => composeFor(ids)}
          >
            Prepare message
          </Button>
        )}
        {admin && cards.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            disabled={offline || cards.length > 300}
            onClick={() => setPanel('cards')}
          >
            Print cards ({cards.length})
          </Button>
        )}
      </div>
      {offline && <small>Reconnect to use these actions.</small>}
      {admin && cards.length > 300 && <small>Select up to 300 current members for printing.</small>}
      {admin && ids.length > 1000 && <small>Select up to 1,000 people to prepare a message.</small>}
      {panel === 'cards' && admin && (
        <BulkCards initialIds={cards} query="" filter="" onClose={() => setPanel(undefined)} />
      )}
      {panel === 'assign' && manageCare && (
        <Dialog title="Assign selected follow-ups" onClose={() => setPanel(undefined)}>
          <Assignments rows={rows} onAssigned={onAssigned} />
        </Dialog>
      )}
    </div>
  )
}

function Assignments({ rows, onAssigned }: Props) {
  const { data, notify, station } = useChurch()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const open = new Set(data.tasks.filter((t) => t.status !== 'Completed').map((t) => t.memberId))
  const available = rows.filter(
    ({ member: m }) =>
      !departed(m) &&
      !open.has(m.id) &&
      (m.status !== 'Visitor' || (data.contactEligibility?.[m.id] ?? canContact(m, today()))),
  )
  const count = available.length
  return (
    <form
      className="stack"
      onSubmit={async (e) => {
        e.preventDefault()
        if (busy || !count || count > 100) return
        setBusy(true)
        setError('')
        try {
          const fields = Object.fromEntries(new FormData(e.currentTarget))
          await api('tasks/batch', { ...fields, memberIds: available.map((row) => row.member.id) })
          onAssigned()
          notify(count + ' follow-up' + (count === 1 ? '' : 's') + ' assigned.')
          await station.reload()
        } catch (err) {
          setError(message(err))
          setBusy(false)
        }
      }}
    >
      <p>
        {count} of {rows.length} selected. People with an open case, former members and visitors with
        contact restrictions are excluded. Check contact permissions before reaching out.
      </p>
      {count > 100 && <p role="alert">Choose at most 100 available people at a time.</p>}
      {count > 0 && count <= 100 && (
        <>
          <details>
            <summary>Review recipients ({count})</summary>
            {available.map(({ member: m }) => (
              <p key={m.id}>
                {nameWithMiddle(m)} · {m.publicId || m.status}
              </p>
            ))}
          </details>
          <label>
            Follow-up officer
            <select name="officer" required>
              <option value="">Select officer</option>
              {data.officers.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Due date
            <input type="date" name="due" required min={today()} defaultValue={dayOffset(today(), 3)} />
          </label>
          <label>
            Reason for each follow-up
            <textarea
              name="reason"
              required
              maxLength={500}
              placeholder="Keep shared instructions general."
            />
          </label>
          <Button type="submit" disabled={busy || !station.online || !data.officers.length}>
            Assign {count} follow-up{count === 1 ? '' : 's'}
          </Button>
          {!data.officers.length && <small>An active follow-up officer is needed.</small>}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </form>
  )
}
