import { useEffect, useRef, useState } from 'react'
import { Edit3, Printer, QrCode, Replace, Download, Combine } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { departed, type Member } from '../../shared/types'
import { isEnabled, unitNames } from '../../shared/organization'
import { unitLabel, memberUnits } from './registration/UnitFilters'
import { MemberHistory } from './milestones'
import { Portrait, usePortrait } from './branding/Portrait'
import { PhotoEditor } from './branding/PhotoEditor'
import { saveCard } from './branding/saveCard'
import { cardTime, printEntry } from './branding/card-printing'
import { PrintConfirmation } from './branding/PrintConfirmation'
import { Avatar, Button, Dialog, Empty, Paginated, Person, useChurch } from '../components/common'
import { api, message } from '../lib/api'
import {
  displayDate,
  download,
  fullName,
  isRegistered,
  membershipId,
  nameWithMiddle,
} from '../lib/analytics'

import { CardDistribution } from './branding/CardDistribution'
import { AttendanceExpectation } from './directory/AttendanceExpectation'
import { AttendanceCalendar } from './directory/Activity'
import { logExport } from '../lib/export-audit'

export { Directory } from './directory/Directory'

export function MemberProfile({ member: m }: { member: Member }) {
  const { data, admin, open, stats, manageCare, station, notify } = useChurch()
  const self = data.user.role === 'member',
    personal = admin || self,
    edit = admin || (self && !data.directEditsDisabled)
  const family = m.household
    ? data.members.filter((p) => p.id !== m.id && p.household === m.household)
    : []
  const records = data.attendance
    .filter((r) => r.memberId === m.id)
    .sort((a, b) => b.at.localeCompare(a.at))
  const info = [
    ['Phone', m.phone],
    ['Email', m.email],
    ['Joined', displayDate(m.registrationDate, true)],
    ['Registration type', m.registrationType],
    ...memberUnits
      .filter((kind) => isEnabled(data.orgSettings, kind))
      .map((kind) => [unitLabel(kind), unitNames(m, kind).join(', ')]),
    ['Birthday', m.dob && displayDate(m.dob, true)],
    ['Anniversary', m.anniversary && displayDate(m.anniversary, true)],
    ['State of origin', m.stateOfOrigin],
    ['Local government area (LGA)', m.lga],
    ['Baptism year', m.baptismYear],
    ['Household', m.household],
    ['Relationship', m.relationship],
    ['Occupation', m.occupation],
    ['Skills', m.skills],
    [
      'Contact permission',
      m.contactConsent === undefined ? '' : m.contactConsent ? 'Granted' : 'Not granted',
    ],
  ]
  return (
    <div className="profile stack">
      <div className="person profile-head">
        <Portrait id={m.id}>
          <Avatar name={fullName(m)} />
        </Portrait>
        <span>
          <h2>{nameWithMiddle(m)}</h2>
          <small>
            {membershipId(m)} · {m.status}
          </small>
        </span>
      </div>
      <div className="actions">
        {edit && (
          <Button variant="outline" size="sm" onClick={() => open({ type: 'edit', member: m })}>
            <Edit3 />
            Edit profile
          </Button>
        )}
        {personal && !departed(m) && (
          <Button size="sm" onClick={() => open({ type: 'card', member: m })}>
            <QrCode />
            Membership card
          </Button>
        )}
        {manageCare && !departed(m) && (
          <Button variant="outline" size="sm" onClick={() => open({ type: 'task', member: m })}>
            Assign follow-up
          </Button>
        )}
        {edit && <PhotoEditor key={m.id} id={m.id} />}
      </div>
      {admin && isRegistered(m) && (
        <>
          <CardDistribution member={m} />
          <AttendanceExpectation member={m} />
        </>
      )}
      <dl className="details">
        {info.map(([label, value]) =>
          value ? (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ) : null,
        )}
      </dl>
      {personal && <MemberHistory key={m.id} member={m} />}
      {family.length > 0 && (
        <div>
          <h3>Household members</h3>
          <div className="family">
            {family.map((p) => (
              <Person key={p.id} member={p} />
            ))}
          </div>
        </div>
      )}
      {data.user.role !== 'care' && (
        <div>
          <h3>
            {station.online ? 'Attendance history' : 'Today’s attendance'} · {records.length}
          </h3>
          {station.online && <AttendanceCalendar key={m.id} memberId={m.id} />}
          <Paginated
            limit={4}
            items={records}
            render={(rows) => (
              <>
                {rows.map((r) => {
                  const s = stats.eventById.get(r.eventId)
                  return (
                    <div className="mini-line" key={r.id}>
                      {s?.name}
                      <span>
                        {s && displayDate(s.date, true)} · {r.method}
                      </span>
                    </div>
                  )
                })}
              </>
            )}
          />
        </div>
      )}
      {personal && (
        <div className="actions">
          {admin && (
            <Button size="sm" variant="ghost" onClick={() => open({ type: 'merge', member: m })}>
              <Combine />
              Merge duplicate
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={async () => {
              try {
                await logExport('Member profile', 'JSON', 1)
              } catch (err) {
                notify(message(err))
                return
              }
              const { qrHash, publicId, ...profile } = m
              const id = membershipId(m)
              download(id + '.json', JSON.stringify({ ...profile, id }, null, 2), 'application/json')
            }}
          >
            <Download />
            Export profile
          </Button>
        </div>
      )}
    </div>
  )
}
export function CardDialog({ member }: { member: Member }) {
  const { close, admin, station, church, notify, data } = useChurch()
  const branding = data.branding
  const publicId = membershipId(member)
  const name = nameWithMiddle(member)
  const photo = usePortrait(member.id, !!branding?.cardPhoto)
  const trackPrint = admin && isRegistered(member)
  const printedAt = data.cardPrints?.[member.id]
  const [review, setReview] = useState<ReturnType<typeof printEntry>>()
  const [token, setToken] = useState(''),
    [error, setError] = useState(''),
    [saving, setSaving] = useState(false),
    [replace, setReplace] = useState(false)
  const ref = useRef<SVGSVGElement>(null)
  useEffect(() => {
    let alive = true
    api<{ token: string }>('members/' + member.id + '/card')
      .then((r) => {
        if (alive) setToken(r.token)
      })
      .catch((e) => setError(message(e)))
    return () => {
      alive = false
    }
  }, [member.id])
  async function reissue() {
    try {
      const result = await api<{ token: string }>('members/' + member.id + '/reissue', {})
      setToken(result.token)
      setReplace(false)
      setError('')
      notify('Card replaced. The old code is revoked.')
      await station.reload()
    } catch (e) {
      setError(message(e))
    }
  }
  async function save() {
    if (!ref.current || saving) return
    setSaving(true)
    setError('')
    try {
      await saveCard(ref.current, { id: publicId, name, church, photo: photo.src }, branding)
    } catch {
      setError('Unable to save a card on this device. Try Print card instead.')
    } finally {
      setSaving(false)
    }
  }
  return (
    <Dialog title="Membership card" onClose={close}>
      <div className="stack">
        {error && <p role="alert">{error}</p>}
        {photo.error && <p role="alert">Photo unavailable. Reopen the card to retry before printing.</p>}
        <div className="membership-card card-design" style={{ color: branding?.accent }}>
          {branding?.logo && <img src={branding.logo} className="card-logo" alt="" />}
          <h3>{church}</h3>
          {token ? (
            <QRCodeSVG ref={ref} value={token} level="M" marginSize={4} size={208} />
          ) : (
            <Empty>Preparing card…</Empty>
          )}
          <div className="card-owner">
            {photo.src && <img src={photo.src} alt="Member portrait" />}
            <div>
              <h2>{name}</h2>
              <p>{publicId}</p>
            </div>
          </div>
          {branding?.cardNote && <div className="card-note">{branding.cardNote}</div>}
        </div>
        {review ? (
          <PrintConfirmation
            cards={[review]}
            onCancel={() => setReview(undefined)}
            onConfirmed={() => setReview(undefined)}
          />
        ) : (
          <>
            {trackPrint && printedAt && (
              <p className="callout">
                Last print confirmed {cardTime(printedAt)}. Printing again creates another copy.
              </p>
            )}
            <div className="actions">
              <Button disabled={!token || photo.loading || photo.error || saving} onClick={save}>
                <Download />
                {saving ? 'Preparing…' : 'Save card'}
              </Button>
              <Button
                variant="outline"
                disabled={!token || photo.loading || photo.error}
                onClick={() => {
                  window.print()
                  if (trackPrint) {
                    setReplace(false)
                    setReview(printEntry(member, data))
                  }
                }}
              >
                <Printer />
                Print card
              </Button>
              <Button
                disabled={!token}
                variant="outline"
                onClick={() =>
                  ref.current &&
                  download(
                    publicId + '-qr.svg',
                    new XMLSerializer().serializeToString(ref.current),
                    'image/svg+xml',
                  )
                }
              >
                <Download />
                Save QR
              </Button>
              {admin && (
                <Button disabled={saving} variant="ghost" onClick={() => setReplace(!replace)}>
                  <Replace />
                  Replace card
                </Button>
              )}
            </div>
          </>
        )}
        {replace && (
          <div className="callout warning">
            The current QR code will stop working. Refresh offline stations when they reconnect.
            <div className="actions">
              <Button disabled={saving} variant="destructive" size="sm" onClick={reissue}>
                Revoke and replace
              </Button>
              <Button variant="outline" size="sm" onClick={() => setReplace(false)}>
                Cancel
              </Button>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  )
}
export function MergeDialog({ member }: { member: Member }) {
  const { data, close, station, notify } = useChurch()
  const [error, setError] = useState('')
  return (
    <Dialog title="Merge duplicate" onClose={close}>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault()
          try {
            await api(
              'members/' + member.id + '/merge',
              Object.fromEntries(new FormData(e.currentTarget)),
            )
            await station.reload()
            close()
            notify('Duplicate merged and recorded in the activity log.')
          } catch (e) {
            setError(message(e))
          }
        }}
      >
        <p>
          Keep{' '}
          <b>
            {nameWithMiddle(member)} · {membershipId(member)}
          </b>{' '}
          and its profile details. Attendance and follow-ups will move here. The duplicate profile and
          its card will be retired. Its photo will be removed.
        </p>
        <label>
          Duplicate record
          <select name="sourceId" required defaultValue="">
            <option value="">Choose a record to retire</option>
            {data.members
              .filter((m) => m.id !== member.id)
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {nameWithMiddle(m)} · {membershipId(m)}
                </option>
              ))}
          </select>
        </label>
        <label>
          Reason
          <textarea required name="reason" maxLength={500} />
        </label>
        <label className="check-label">
          <input required type="checkbox" />I verified both records belong to the same person.
        </label>
        {error && <p role="alert">{error}</p>}
        <Button variant="destructive">Merge records</Button>
      </form>
    </Dialog>
  )
}
