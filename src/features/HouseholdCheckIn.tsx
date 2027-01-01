import { useState } from 'react'
import { departed, type Service } from '../../shared/types'
import { Button, Dialog, useChurch } from '../components/common'
import { membershipId, nameWithMiddle } from '../lib/analytics'
import { message } from '../lib/api'

// Only administrators have household links. Use the normal check-in queue for
// each explicitly selected person, including when connectivity drops mid-batch.
export function HouseholdCheckIn({
  event,
  household,
  onClose,
}: {
  event: Service
  household: string
  onClose: () => void
}) {
  const { data, stats, station, admin } = useChurch()
  const [selected, setSelected] = useState(new Set<string>())
  const [results, setResults] = useState(new Map<string, string>())
  const [saving, setSaving] = useState(false)
  if (!admin) return null
  const members = data.members.filter((m) => m.household === household && !departed(m))
  const present = stats.byEvent.get(event.id)
  const chosen = members.filter((m) => selected.has(m.id) && !present?.has(m.id))
  async function save() {
    if (saving || !chosen.length || !station.canScan) return
    setSaving(true)
    const outcomes = new Map<string, string>()
    for (const member of chosen) {
      try {
        await station.checkIn(event.id, { memberId: member.id })
        outcomes.set(member.id, 'Saved on this device')
      } catch (e) {
        outcomes.set(member.id, message(e))
      }
    }
    setSelected(new Set())
    setResults(outcomes)
    setSaving(false)
  }
  return (
    <Dialog
      title="Household check-in"
      onClose={() => {
        if (!saving) onClose()
      }}
    >
      <div className="stack">
        <h3>
          {household} · {event.name} · {event.time} WAT
        </h3>
        <p>Select only those here for this service. A check-in records attendance only.</p>
        <div aria-live="polite">
          {members.map((m) => (
            <label key={m.id} className="check-label list-line">
              <input
                type="checkbox"
                disabled={saving || present?.has(m.id)}
                checked={selected.has(m.id) && !present?.has(m.id)}
                onChange={(e) => {
                  const next = new Set(selected)
                  if (e.target.checked) next.add(m.id)
                  else next.delete(m.id)
                  setSelected(next)
                }}
              />
              <span>
                {nameWithMiddle(m)}
                <small>
                  {membershipId(m)} · {results.get(m.id) ?? (present?.has(m.id) ? 'Present' : m.status)}
                </small>
              </span>
            </label>
          ))}
        </div>
        <div className="actions">
          <Button variant="outline" disabled={saving} onClick={onClose}>
            Done
          </Button>
          <Button disabled={saving || !chosen.length || !station.canScan} onClick={() => void save()}>
            {saving ? 'Saving…' : 'Check in selected (' + chosen.length + ')'}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
