import { useEffect, useRef, useState } from 'react'
import {
  Edit3,
  Printer,
  QrCode,
  Replace,
  Upload,
  UserPlus,
  UserRoundPlus,
  Download,
  Combine,
} from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { departed, type Member } from '../../shared/types'
import { isEnabled, unitNames } from '../../shared/organization'
import {
  AssignmentFilters,
  matchesUnits,
  unitSummary,
  unitLabel,
  memberUnits,
  type UnitFilters,
} from './registration/UnitFilters'
import { MemberHistory } from './milestones'
import { DuplicateReview } from './DuplicateReview'
import { Portrait, usePortrait } from './branding/Portrait'
import { PhotoEditor } from './branding/PhotoEditor'
import { saveCard } from './branding/saveCard'
import { BulkCards } from './branding/BulkCards'
import { cardTime, printEntry } from './branding/card-printing'
import { PrintConfirmation } from './branding/PrintConfirmation'
import {
  Avatar,
  Button,
  Dialog,
  Empty,
  PageTitle,
  Paginated,
  Person,
  SearchBox,
  useChurch,
} from '../components/common'
import { api, message } from '../lib/api'
import {
  displayDate,
  download,
  fullName,
  isRegistered,
  memberMatches,
  membershipId,
  nameWithMiddle,
} from '../lib/analytics'

export function Directory({ visitors }: { visitors: boolean }) {
  const { data, admin, open, stats } = useChurch()
  const [printing, setPrinting] = useState(false)
  const [query, setQuery] = useState(''),
    [filter, setFilter] = useState(visitors ? 'Visitors' : 'All people'),
    [groups, setGroups] = useState<UnitFilters>({})
  const reviewing = admin && filter === 'Possible duplicates'
  const members = data.members
    .filter(
      (m) =>
        memberMatches(m, query) &&
        matchesUnits(m, groups, data.orgSettings) &&
        (reviewing ||
          filter === 'All people' ||
          (filter === 'Visitors'
            ? m.status === 'Visitor'
            : filter === 'Incomplete'
              ? !m.phone
              : filter === 'Members'
                ? m.status !== 'Visitor'
                : m.status === filter)),
    )
    .sort(
      (a, b) =>
        b.registrationDate.localeCompare(a.registrationDate) || a.firstName.localeCompare(b.firstName),
    )
  const last = new Map<string, string>()
  for (const r of data.attendance) {
    const date = stats.eventById.get(r.eventId)?.date
    if (date && date > (last.get(r.memberId) || '')) last.set(r.memberId, date)
  }
  return (
    <>
      <PageTitle
        title="Members"
        subtitle={stats.members.length + ' registered members · ' + stats.visitors.length + ' visitors'}
      >
        {admin && (
          <>
            <Button variant="outline" disabled={!stats.members.length} onClick={() => setPrinting(true)}>
              <Printer />
              Print cards
            </Button>
            <Button variant="outline" onClick={() => open({ type: 'import' })}>
              <Upload />
              Import CSV
            </Button>
            <Button variant="outline" onClick={() => open({ type: 'visitor' })}>
              <UserRoundPlus />
              Add visitor
            </Button>
            <Button onClick={() => open({ type: 'new' })}>
              <UserPlus />
              Add member
            </Button>
          </>
        )}
      </PageTitle>
      {admin && printing && (
        <BulkCards query={query} groups={groups} filter={filter} onClose={() => setPrinting(false)} />
      )}
      <section className="surface">
        <div className="toolbar member-filters">
          <SearchBox value={query} onChange={setQuery} placeholder="Search by name, ID or phone…" />
          <select
            value={filter}
            aria-label="Filter by status"
            onChange={(e) => setFilter(e.target.value)}
          >
            {[
              'All people',
              'Members',
              'Visitors',
              'New Member',
              'Active Member',
              'Student',
              'On Leave',
              'Transferred',
              'Exited',
              ...(admin ? ['Incomplete', 'Possible duplicates'] : []),
            ].map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
          <AssignmentFilters
            members={data.members}
            settings={data.orgSettings}
            filters={groups}
            onChange={setGroups}
          />
        </div>
        {filter === 'Incomplete' && (
          <p className="callout">Missing phone number. Check with the person before adding details.</p>
        )}
        {reviewing ? (
          <DuplicateReview filters={JSON.stringify([query, groups])} members={members} />
        ) : (
          <Paginated
            key={JSON.stringify([query, filter, groups])}
            items={members}
            render={(slice) => (
              <div className="scroll-table">
                <table>
                  <thead>
                    <tr>
                      <th>Member</th>
                      <th>Status</th>
                      <th>Assignments</th>
                      {admin && <th>Phone</th>}
                      <th>Last attended</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {slice.map((m) => (
                      <tr key={m.id}>
                        <td>
                          <Person member={m} showMiddleName />
                        </td>
                        <td>
                          <span
                            className={
                              'badge ' +
                              (m.status === 'Active Member'
                                ? 'green'
                                : m.status === 'Visitor'
                                  ? 'purple'
                                  : 'grey')
                            }
                          >
                            {m.status}
                          </span>
                        </td>
                        <td className="wrap-text">{unitSummary(m, data.orgSettings) || '—'}</td>
                        {admin && <td>{m.phone || 'Missing'}</td>}
                        <td>{last.get(m.id) ? displayDate(last.get(m.id)!, true) : '—'}</td>
                        <td>
                          <Button
                            variant="link"
                            size="sm"
                            onClick={() => open({ type: 'member', member: m })}
                          >
                            View profile
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          />
        )}
      </section>
    </>
  )
}

export function MemberProfile({ member: m }: { member: Member }) {
  const { data, admin, open, stats, manageCare, station } = useChurch()
  const self = data.user.role === 'member',
    edit = admin || self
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
        {edit && !departed(m) && (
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
      {edit && <MemberHistory member={m} />}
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
      {edit && (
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
            onClick={() => {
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
