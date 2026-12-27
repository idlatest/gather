import { useState, type FormEvent } from 'react'
import { Check, ChevronDown, Palette, QrCode, UserRound } from 'lucide-react'
import type { Branding } from '../../../shared/types'
import { Button, useChurch } from '../../components/common'
import { api, message } from '../../lib/api'
import { ImagePicker } from './ImagePicker'
import type { Artwork } from './artwork'

const colors = [
  ['Forest', '#116953'],
  ['Ocean', '#126076'],
  ['Indigo', '#414f94'],
  ['Plum', '#744b79'],
  ['Rosewood', '#923c51'],
  ['Ochre', '#8c551e'],
] as const

export function BrandingEditor() {
  const { data } = useChurch()
  return (
    <details className="surface branding-panel">
      <summary>
        <Palette aria-hidden size={20} />
        <h2>Church branding &amp; membership cards</h2>
        <ChevronDown aria-hidden size={18} />
      </summary>
      <BrandingForm key={data.branding?.revision} saved={data.branding} />
    </details>
  )
}

function BrandingForm({ saved }: { saved?: Branding }) {
  const { church, station, notify } = useChurch()
  const [accent, setAccent] = useState(saved?.accent ?? colors[0][1])
  const [cardPhoto, setCardPhoto] = useState(saved?.cardPhoto ?? false)
  const [cardNote, setCardNote] = useState(saved?.cardNote ?? '')
  const [upload, setUpload] = useState<Artwork | null>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const logo = upload === undefined ? saved?.logo : upload?.preview
  const dirty =
    upload !== undefined ||
    accent !== (saved?.accent ?? colors[0][1]) ||
    cardPhoto !== (saved?.cardPhoto ?? false) ||
    cardNote.trim() !== (saved?.cardNote ?? '')
  async function save(e: FormEvent) {
    e.preventDefault()
    if (busy || !dirty) return
    setBusy(true)
    setError('')
    try {
      await api(
        'branding',
        {
          revision: saved?.revision ?? null,
          accent,
          cardPhoto,
          cardNote: cardNote.trim(),
          pixels: upload === null ? null : upload?.pixels,
        },
        'PATCH',
      )
      await station.reload()
      notify('Church branding saved.')
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  function reset() {
    setAccent(saved?.accent ?? colors[0][1])
    setCardPhoto(saved?.cardPhoto ?? false)
    setCardNote(saved?.cardNote ?? '')
    setUpload(undefined)
    setError('')
  }
  return (
    <form className="branding-grid" onSubmit={save}>
      <fieldset className="branding-controls" disabled={busy}>
        <div className="brand-upload">
          <h3>Church logo</h3>
          <p>Use a JPEG, PNG or WebP under 8 MB. The logo appears in the workspace and on cards.</p>
          <div className="actions">
            <ImagePicker
              kind="logo"
              present={!!logo}
              busy={busy}
              onPrepare={setBusy}
              onChange={(next) => setUpload(next ?? (saved?.logo ? null : undefined))}
            />
          </div>
        </div>
        <fieldset className="branding-color">
          <legend>Accent colour</legend>
          <div>
            {colors.map(([label, value]) => (
              <button
                type="button"
                key={value}
                title={label}
                aria-label={label}
                aria-pressed={value === accent}
                style={{ background: value }}
                onClick={() => setAccent(value)}
              >
                {value === accent && <Check size={16} />}
              </button>
            ))}
          </div>
        </fieldset>
        <label>
          Card message
          <input
            placeholder="Optional · up to 84 characters"
            value={cardNote}
            maxLength={84}
            onChange={(e) => setCardNote(e.target.value)}
          />
        </label>
        <label className="brand-check">
          <input type="checkbox" checked={cardPhoto} onChange={(e) => setCardPhoto(e.target.checked)} />
          Show profile photos on membership cards
        </label>
        <p>Confirm permission before including portraits. Existing printed cards stay valid.</p>
        {error && (
          <p className="artwork-error" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <Button disabled={busy || !dirty}>{busy ? 'Please wait…' : 'Save branding'}</Button>
          <Button type="button" disabled={busy || !dirty} variant="ghost" onClick={reset}>
            Discard changes
          </Button>
        </div>
      </fieldset>
      <div className="brand-preview">
        <div className="card-design" style={{ color: accent }}>
          {logo && <img className="card-logo" src={logo} alt="Church logo preview" />}
          <h3>{church}</h3>
          <QrCode size={82} strokeWidth={1.25} aria-hidden />
          <div className="card-owner">
            {cardPhoto && <UserRound size={28} aria-hidden />}
            <div>
              <h3>Member name</h3>
              <small>COC-4827-KM</small>
            </div>
          </div>
          {cardNote.trim() && <div className="card-note">{cardNote.trim()}</div>}
        </div>
        <small>Membership card preview</small>
      </div>
    </form>
  )
}
