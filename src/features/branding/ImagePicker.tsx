import { useRef, useState } from 'react'
import { ImagePlus, Trash2 } from 'lucide-react'
import { Button } from '../../components/common'
import { message } from '../../lib/api'
import { acceptedFiles, prepareImage, type Artwork } from './artwork'

export function ImagePicker({
  kind,
  present,
  busy,
  onChange,
  onPrepare,
}: {
  kind: 'logo' | 'photo'
  present: boolean
  busy: boolean
  onChange: (next: Artwork | null) => void
  onPrepare: (preparing: boolean) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  async function changed(file: File | undefined) {
    if (!file) return
    onPrepare(true)
    setError('')
    try {
      onChange(await prepareImage(file, kind))
    } catch (e) {
      setError(message(e))
    } finally {
      onPrepare(false)
    }
  }
  return (
    <>
      <input
        hidden
        type="file"
        aria-label={'Choose ' + kind}
        ref={input}
        accept={acceptedFiles}
        disabled={busy}
        onChange={(e) => {
          const file = e.currentTarget.files?.[0]
          e.currentTarget.value = ''
          void changed(file)
        }}
      />
      <Button
        type="button"
        disabled={busy}
        variant="outline"
        size="sm"
        onClick={() => input.current?.click()}
      >
        <ImagePlus />
        {present ? 'Change' : 'Add'} {kind}
      </Button>
      {present && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() => {
            setError('')
            onChange(null)
          }}
        >
          <Trash2 />
          Remove {kind}
        </Button>
      )}
      {error && (
        <p role="alert" className="artwork-error">
          {error}
        </p>
      )}
    </>
  )
}
