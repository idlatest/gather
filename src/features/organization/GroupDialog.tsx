import { useState, type FormEvent } from 'react'
import { Archive, ChevronRight } from 'lucide-react'
import {
  departed,
  type Appointment,
  type Member,
  type OrgKind,
  type OrgUnit,
} from '../../../shared/types'
import { hasUnit, isEnabled, isMultiple, unitNames } from '../../../shared/organization'
import { Avatar, Button, Dialog, Paginated, SearchBox, useChurch } from '../../components/common'
import { fullName, memberMatches, membershipId, today } from '../../lib/analytics'
import { api, ApiError, message } from '../../lib/api'
import { byName, canHaveBranch, labels, unitKinds, type Group } from './directory'

export type Action =
  | { type: 'create'; kind: OrgKind; branchId: string }
  | { type: 'edit' | 'leader' | 'appoint' | 'add'; group: Group }
  | { type: 'end'; group: Group; position: Appointment }
  | { type: 'relationship' | 'remove'; group: Group; member: Member }

type Props = {
  action: Action
  branches: OrgUnit[]
  close: () => void
  saved: (notice: string, id?: string) => void
}

const descriptions = {
  committee:
    'A team responsible for a project or decision, such as the building committee. Members can join several committees.',
  zone: 'A residential area used to coordinate local care. Each member can belong to one zone.',
  department: 'An ongoing service team, such as a choir. Members can serve in several departments.',
  fellowship: 'A group that meets for support and worship. Members can join several fellowships.',
  branch: 'A church campus or congregation. Each member can have one primary branch.',
}

function MemberPicker({
  group,
  leader,
  selected,
  choose,
}: {
  group: Group
  leader: boolean
  selected?: Member
  choose: (person?: Member) => void
}) {
  const { data } = useChurch()
  const [query, setQuery] = useState('')
  const household = group.unit.kind === 'household'
  if (selected)
    return (
      <div className="org-selected">
        <Avatar name={fullName(selected)} />
        <span>
          <strong>{fullName(selected)}</strong>
          <small>{membershipId(selected)}</small>
        </span>
        <Button type="button" size="sm" variant="outline" onClick={() => choose()}>
          Change
        </Button>
      </div>
    )
  const candidates = (leader ? group.people : data.members)
    .filter((person) => {
      if ((leader || !household) && (departed(person) || person.status === 'Visitor')) return false
      if (
        !leader &&
        (hasUnit(person, group.unit.kind, group.unit.name) ||
          (group.branch && person.branch !== group.branch.name))
      )
        return false
      return memberMatches(person, query)
    })
    .sort(byName)
  return (
    <div className="org-picker">
      {leader ? (
        <small>
          Select a registered member on this roster. This role does not grant account permissions.
        </small>
      ) : (
        group.branch && (
          <small>
            Only members of {group.branch.name} can join. Add the member to that branch first.
          </small>
        )
      )}
      <SearchBox value={query} onChange={setQuery} placeholder="Search by name, ID or phone…" />
      <Paginated
        key={query}
        limit={5}
        items={candidates}
        empty={
          query
            ? 'No matching people.'
            : leader
              ? 'Add a current member to this roster first.'
              : 'No more eligible people to add.'
        }
        render={(rows) => (
          <ul>
            {rows.map((person) => (
              <li key={person.id}>
                <button type="button" onClick={() => choose(person)}>
                  <Avatar name={fullName(person)} />
                  <span>
                    <strong>{fullName(person)}</strong>
                    <small>
                      {membershipId(person)} ·{' '}
                      {leader
                        ? person.status
                        : unitNames(person, group.unit.kind).join(', ') || 'Unassigned'}
                    </small>
                  </span>
                  <ChevronRight size={15} />
                </button>
              </li>
            ))}
          </ul>
        )}
      />
    </div>
  )
}

export function GroupDialog({ action, branches, close, saved }: Props) {
  const { station, data, stats } = useChurch()
  const group = action.type === 'create' ? undefined : action.group
  const unit = group?.unit
  const [kind, setKind] = useState(action.type === 'create' ? action.kind : action.group.unit.kind)
  const [selected, choose] = useState('member' in action ? action.member : undefined)
  const [archive, setArchive] = useState(false)
  const [vacant, setVacant] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const household = kind === 'household'
  const term = household ? 'household' : 'unit'
  const adding = action.type === 'add'
  const previous = adding && !isMultiple(kind) ? selected?.[kind] : undefined
  const retained = adding && selected && isMultiple(kind) ? unitNames(selected, kind) : []
  const ending =
    selected &&
    (previous || action.type === 'remove') &&
    data.units?.find(
      (item) =>
        item.kind === kind &&
        item.name === (previous || unit?.name) &&
        (item.leaderId === selected.id || item.appointments?.some((p) => p.memberId === selected.id)),
    )
  const officeHolder = action.type === 'end' ? stats.memberById.get(action.position.memberId) : undefined
  const todayDate = today()
  const labelsByAction = {
    create: 'Create ' + term,
    edit: archive ? 'Archive ' + term : 'Edit ' + term,
    add: 'Add member',
    leader: (unit?.leaderId ? 'Change ' : 'Assign ') + 'household head',
    appoint: group?.positions.length ? 'Add position' : 'Assign leader',
    end: 'End appointment',
    relationship: 'Edit relationship',
    remove: 'Remove member',
  }
  const title = labelsByAction[action.type]
  const path = 'units/' + encodeURIComponent(unit?.id ?? '')

  function dismiss() {
    if (!busy) close()
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const values = new FormData(event.currentTarget)
    const read = (key: string) => String(values.get(key) ?? '').trim()
    setBusy(true)
    setError('')
    setConflict(false)
    try {
      let notice: string
      let id: string | undefined
      if (archive && unit) {
        await api(path + '/archive', { version: unit.version })
        id = ''
        notice = unit.name + ' archived.'
      } else if (action.type === 'create' || action.type === 'edit') {
        const name = read('name')
        if (!name) throw new Error('Enter a name.')
        const branchId = canHaveBranch(kind) ? read('branchId') || undefined : undefined
        if (unit) {
          await api(
            path,
            {
              version: unit.version,
              name,
              ...(canHaveBranch(kind) ? { branchId: branchId ?? null } : {}),
            },
            'PATCH',
          )
          notice = name + ' updated.'
        } else {
          const created = await api<OrgUnit>('units', { name, kind, branchId })
          id = created.id
          notice = name + ' created.'
        }
      } else if (action.type === 'leader') {
        if (!selected && !vacant) throw new Error('Choose a member first.')
        await api(path, { version: action.group.unit.version, leaderId: selected?.id ?? null }, 'PATCH')
        notice = selected
          ? fullName(selected) + ' assigned as household head.'
          : 'Household head removed.'
      } else if (action.type === 'appoint') {
        if (!selected) throw new Error('Choose a member first.')
        const position = read('position')
        if (!position) throw new Error('Enter a position.')
        await api(path + '/appointments', {
          version: action.group.unit.version,
          memberId: selected.id,
          position,
          startDate: read('startDate'),
          endDate: read('endDate') || undefined,
        })
        notice = fullName(selected) + ' appointed as ' + position + '.'
      } else if (action.type === 'end') {
        await api(path + '/appointments', {
          version: action.group.unit.version,
          endId: action.position.id,
        })
        notice = action.position.position + ' appointment ended.'
      } else {
        if (!selected) throw new Error('Choose a member first.')
        const reason = read('reason')
        if (!reason) throw new Error('Enter the reason for this change.')
        const remove = action.type === 'remove'
        await api(path + '/members', {
          memberId: selected.id,
          profileVersion: selected.profileVersion,
          action: remove ? 'remove' : 'assign',
          relationship: household && !remove ? read('relationship') || undefined : undefined,
          reason,
        })
        notice = remove
          ? 'Member removed from roster.'
          : adding
            ? 'Member added to roster.'
            : 'Relationship updated.'
      }
      await station.reload()
      saved(notice, id)
    } catch (e) {
      setError(message(e))
      setConflict(e instanceof ApiError && e.status === 409)
    } finally {
      setBusy(false)
    }
  }
  const memberChange = action.type === 'remove' || action.type === 'relationship' || adding
  const disabled =
    busy ||
    ((memberChange || action.type === 'leader' || action.type === 'appoint') && !selected && !vacant)
  return (
    <Dialog title={title} onClose={dismiss}>
      <form className="org-form" onSubmit={submit} aria-busy={busy}>
        {archive && unit ? (
          <p>
            Archive <strong>{unit.name}</strong>? It will leave the directory. Attendance history stays
            intact.
          </p>
        ) : action.type === 'create' || action.type === 'edit' ? (
          <>
            {!household && !unit && (
              <>
                <label>
                  Unit type
                  <select
                    value={kind}
                    onChange={(e) => setKind(e.target.value as OrgKind)}
                    aria-describedby="unit-type-help"
                  >
                    {unitKinds
                      .filter((value) => isEnabled(data.orgSettings, value))
                      .map((value) => (
                        <option key={value} value={value}>
                          {labels[value]}
                        </option>
                      ))}
                  </select>
                </label>
                <small id="unit-type-help">{descriptions[kind]}</small>
              </>
            )}
            <label>
              {labels[kind]} name
              <input name="name" required maxLength={120} autoComplete="off" defaultValue={unit?.name} />
            </label>
            {canHaveBranch(kind) && branches.length > 0 && (
              <label>
                Branch
                <select
                  name="branchId"
                  defaultValue={action.type === 'create' ? action.branchId : (unit?.branchId ?? '')}
                >
                  <option value="">All branches</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {unit && !!group?.people.length ? (
              <small>Renaming this {term} updates its name on the linked profiles.</small>
            ) : (
              <small>Choose a distinct name so members can be linked to the right {term}.</small>
            )}
          </>
        ) : action.type === 'appoint' ? (
          <>
            <p>
              <strong>{unit?.name}</strong>
            </p>
            <MemberPicker group={action.group} leader selected={selected} choose={choose} />
            {selected && (
              <>
                <label>
                  Position
                  <input
                    name="position"
                    required
                    maxLength={120}
                    autoComplete="off"
                    defaultValue={action.group.positions.length ? '' : 'Leader'}
                    placeholder="Chairperson, secretary…"
                  />
                </label>
                <div className="two org-term">
                  <label>
                    Appointment date
                    <input
                      type="date"
                      name="startDate"
                      required
                      defaultValue={todayDate}
                      min={selected.registrationDate}
                      max={todayDate}
                    />
                  </label>
                  <label>
                    Term ends (optional)
                    <input type="date" name="endDate" min={todayDate} />
                  </label>
                </div>
                <small>
                  Leave the end date blank for an open term. A dated term includes its final day.
                </small>
              </>
            )}
          </>
        ) : action.type === 'end' ? (
          <p>
            End the appointment of{' '}
            <strong>{officeHolder ? fullName(officeHolder) : action.position.memberId}</strong> as{' '}
            {action.position.position} for {unit?.name} today? They will stay on the roster and keep any
            other positions.
          </p>
        ) : action.type === 'leader' ? (
          <>
            <p>
              <strong>{unit?.name}</strong>
              {group?.leader && ' · Current household head is ' + fullName(group.leader)}
            </p>
            {!vacant && <MemberPicker group={action.group} leader selected={selected} choose={choose} />}
            {!selected && unit?.leaderId && (
              <label className="check-label">
                <input type="checkbox" checked={vacant} onChange={(e) => setVacant(e.target.checked)} />
                Leave this role vacant
              </label>
            )}
          </>
        ) : (
          <>
            {adding && (
              <>
                <p>
                  Add to <strong>{unit?.name}</strong>
                </p>
                <MemberPicker group={action.group} leader={false} selected={selected} choose={choose} />
                {previous && (
                  <p className="callout warning">
                    This moves {selected && fullName(selected)} from <strong>{previous}</strong> to{' '}
                    <strong>{unit?.name}</strong>.
                  </p>
                )}
                {retained.length > 0 && (
                  <p>
                    This keeps {selected && fullName(selected)} in <strong>{retained.join(', ')}</strong>{' '}
                    too.
                  </p>
                )}
              </>
            )}
            {action.type === 'remove' && (
              <p>
                Remove <strong>{fullName(action.member)}</strong> from {unit?.name}? Their profile and
                attendance history will stay in the directory.
              </p>
            )}
            {ending && (
              <p className="callout warning">
                {household
                  ? 'This also removes them as head of '
                  : 'This also ends their leadership roles in '}
                {ending.name}.
              </p>
            )}
            {action.type === 'relationship' && (
              <p>
                <strong>{fullName(action.member)}</strong> · {unit?.name}
              </p>
            )}
            {selected && (
              <div className="org-form" key={selected.id}>
                {household && action.type !== 'remove' && (
                  <label>
                    Relationship (optional)
                    <input
                      name="relationship"
                      autoComplete="off"
                      maxLength={120}
                      defaultValue={action.type === 'relationship' ? selected.relationship : ''}
                      placeholder="Parent, child, spouse…"
                    />
                  </label>
                )}
                <label>
                  Reason for change
                  <textarea name="reason" rows={2} required maxLength={500} />
                </label>
              </div>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        {conflict && (
          <Button
            variant="link"
            type="button"
            disabled={busy}
            onClick={async () => {
              await station.reload()
              close()
            }}
          >
            Close and refresh
          </Button>
        )}
        <div className="org-dialog-actions">
          {!archive &&
            action.type === 'edit' &&
            !action.group.people.length &&
            !action.group.hasChildren && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setError('')
                  setArchive(true)
                }}
              >
                <Archive />
                Archive
              </Button>
            )}
          <Button
            variant="outline"
            type="button"
            disabled={busy}
            onClick={() => (archive ? setArchive(false) : close())}
          >
            {archive ? 'Back' : 'Cancel'}
          </Button>
          <Button
            disabled={disabled}
            variant={
              archive || action.type === 'remove' || action.type === 'end' || vacant
                ? 'destructive'
                : 'default'
            }
          >
            {busy
              ? 'Saving…'
              : vacant
                ? 'Remove assignment'
                : action.type === 'relationship' || (!archive && action.type === 'edit')
                  ? 'Save changes'
                  : previous
                    ? 'Move member'
                    : title}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
