import { useState } from 'react'
import { Button, useChurch } from '../../components/common'
import { api, message } from '../../lib/api'
import type { Artwork } from './artwork'
import { ImagePicker } from './ImagePicker'

export function PhotoEditor({ id }: { id: string }) {
  const { data, station, notify } = useChurch()
  const revision = data.photoVersions?.[id] ?? null
  const [change, setChange] = useState<{ revision: string | null; next: Artwork | null }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!station.online) return null
  async function save() {
    if (!change || busy) return
    setBusy(true)
    setError('')
    try {
      await api(
        'members/' + id + '/photo',
        { revision: change.revision, pixels: change.next?.pixels ?? null },
        'PATCH',
      )
      setChange(undefined)
      notify(change.next ? 'Profile photo saved.' : 'Profile photo removed.')
      await station.reload()
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  if (!change)
    return (
      <ImagePicker
        kind="photo"
        present={!!revision}
        busy={busy}
        onPrepare={setBusy}
        onChange={(next) => setChange({ next, revision })}
      />
    )
  return (
    <div className="photo-review">
      {change.next && <img alt="Profile photo preview" src={change.next.preview} />}
      <div>
        <p>
          {change.next
            ? 'Use this photo only with permission. Administrators and the linked member can see it.'
            : 'Remove this photo from the profile and future cards?'}
        </p>
        {change.next && data.branding?.cardPhoto && <p>The photo will appear on membership cards.</p>}
        {error && (
          <p className="artwork-error" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <Button
            size="sm"
            disabled={busy}
            variant={change.next ? 'default' : 'destructive'}
            onClick={save}
          >
            {busy ? 'Saving…' : change.next ? 'Save photo' : 'Confirm removal'}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setChange(undefined)
              setError('')
            }}
          >
            Cancel
          </Button>
        </div>
      </div>
    </div>
  )
}
