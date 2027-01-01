import { useMemo, useState } from 'react'
import {
  ArrowLeft,
  Building2,
  ChevronRight,
  HandHeart,
  History,
  House,
  MapPin,
  Network,
  Pencil,
  Plus,
  Unlink,
  UserRoundPlus,
  Users,
  UsersRound,
} from 'lucide-react'
import type { OrgKind } from '../../../shared/types'
import { isEnabled } from '../../../shared/organization'
import {
  Button,
  Empty,
  ExportButton,
  PageTitle,
  Paginated,
  Person,
  SearchBox,
  useChurch,
} from '../../components/common'
import { displayDate, fullName, memberMatches, membershipId, today } from '../../lib/analytics'
import { directory, exportGroups, labels, unitKinds, type Directory, type Group } from './directory'
import { GroupDialog, type Action } from './GroupDialog'
import { UnitHistory } from './UnitHistory'

const icons = {
  branch: Building2,
  committee: UsersRound,
  department: Network,
  fellowship: HandHeart,
  zone: MapPin,
  household: House,
}
const plural = {
  branch: 'Branches',
  committee: 'Committees',
  department: 'Departments',
  fellowship: 'Fellowships',
  zone: 'Zones',
}

function GroupIcon({ kind }: { kind: OrgKind }) {
  const Icon = icons[kind]
  return (
    <span className={'org-symbol org-' + kind} aria-hidden>
      <Icon size={19} />
    </span>
  )
}

function GroupList({
  groups,
  families,
  select,
}: {
  groups: Group[]
  families: boolean
  select: (id: string) => void
}) {
  return (
    <Paginated
      items={groups}
      empty={families ? 'No households match your search.' : 'No units match these filters.'}
      render={(rows) => (
        <div className="org-directory">
          <div className="org-line org-head" aria-hidden>
            <span>{families ? 'Household' : 'Unit'}</span>
            <span>{families ? 'Head of household' : 'Leadership'}</span>
            <span>People</span>
            <span>Participation</span>
          </div>
          {rows.map(({ unit, branch, leader, positions, people, rate, reached, total }) => (
            <button
              key={unit.id}
              className="org-line"
              aria-label={`Open ${labels[unit.kind].toLowerCase()} ${unit.name}`}
              aria-description={`${people.length} people. ${leader ? fullName(leader) : 'No leader assigned'}. ${positions.length > 1 ? positions.length + ' positions. ' : ''}${rate === '—' ? 'No participation data' : rate + ' participation'}.`}
              onClick={() => select(unit.id)}
            >
              <span className="org-identity">
                <GroupIcon kind={unit.kind} />
                <span>
                  <strong>{unit.name}</strong>
                  {!families && (
                    <small>
                      {labels[unit.kind]}
                      {branch && ' · ' + branch.name}
                    </small>
                  )}
                </span>
              </span>
              <span className="org-leader">
                <span className="org-mobile-label">{families ? 'Head' : 'Leadership'} · </span>
                {leader ? fullName(leader) : 'Unassigned'}
                {positions.length > 1 && <span className="badge grey">+{positions.length - 1}</span>}
              </span>
              <span className="org-size">
                <Users size={15} />
                {people.length}
              </span>
              <span
                className="org-rate"
                title={
                  rate === '—'
                    ? 'No attendance data'
                    : `${reached} of ${total} eligible members attended`
                }
              >
                <span aria-hidden>
                  <span style={{ width: rate === '—' ? '0%' : rate }} />
                </span>
                {rate}
              </span>
              <ChevronRight className="org-arrow" size={16} />
            </button>
          ))}
        </div>
      )}
    />
  )
}

function Leadership({ group, edit }: { group: Group; edit: (action: Action) => void }) {
  const { stats } = useChurch()
  return (
    <section className="surface org-leadership">
      <div className="toolbar">
        <h2>Leadership</h2>
        <Button size="sm" variant="outline" onClick={() => edit({ type: 'appoint', group })}>
          <Plus /> {group.positions.length ? 'Add position' : 'Assign leader'}
        </Button>
      </div>
      {!!group.positions.length && (
        <ul>
          {group.positions.map((position) => {
            const member = stats.memberById.get(position.memberId)
            return (
              <li key={position.id}>
                {member ? <Person member={member} /> : <span>{position.memberId}</span>}
                <div>
                  <strong>{position.position}</strong>
                  <small>
                    {position.startDate ? displayDate(position.startDate, true) : 'Start date unknown'}
                    {' – '}
                    {position.endDate ? displayDate(position.endDate, true) : 'Open term'}
                  </small>
                </div>
                <Button
                  variant="link"
                  size="sm"
                  aria-label={'End appointment for ' + position.position}
                  onClick={() => edit({ type: 'end', group, position })}
                >
                  End appointment
                </Button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function Roster({
  group,
  report,
  edit,
}: {
  group: Group
  report: Directory
  edit: (action: Action) => void
}) {
  const [query, setQuery] = useState('')
  const { open, data } = useChurch()
  const household = group.unit.kind === 'household'
  const matches = group.people.filter((m) => memberMatches(m, query))
  return (
    <section className="surface org-roster">
      <div className="toolbar">
        <h2>
          {household ? 'Household members' : 'Members'}{' '}
          <span className="badge grey">{group.people.length}</span>
        </h2>
        {group.people.length > 0 && (
          <SearchBox value={query} onChange={setQuery} placeholder="Search roster by name or ID…" />
        )}
        <Button disabled={!data.members.length} onClick={() => edit({ type: 'add', group })}>
          <UserRoundPlus />
          Add member
        </Button>
      </div>
      {!group.people.length ? (
        <div className="org-blank">
          <UsersRound size={26} />
          <h3>No members yet</h3>
          <p>
            {data.members.length
              ? 'Add someone from the directory to start this roster.'
              : 'Register a member before adding them to this roster.'}
          </p>
          {!data.members.length && (
            <Button variant="outline" onClick={() => open({ type: 'new' })}>
              Register member
            </Button>
          )}
        </div>
      ) : (
        <Paginated
          key={query}
          items={matches}
          empty="No matching members on this roster."
          render={(rows) => (
            <div>
              <div className="org-line org-head" aria-hidden>
                <span>Member</span>
                <span>{household ? 'Relationship' : 'Status'}</span>
                <span>Check-ins</span>
                <span>Last visit in period</span>
              </div>
              {rows.map((member) => {
                const visits = report.visits.get(member.id)
                const name = fullName(member)
                return (
                  <div key={member.id} className="org-line">
                    <Person
                      member={member}
                      subtitle={membershipId(member) + (household ? ' · ' + member.status : '')}
                    />
                    {household ? (
                      <button
                        className="org-relationship"
                        aria-label={'Edit relationship for ' + name}
                        onClick={() => edit({ type: 'relationship', group, member })}
                      >
                        {member.relationship || 'Set relationship'} <Pencil size={13} />
                      </button>
                    ) : (
                      <span className="org-status">{member.status}</span>
                    )}
                    <span className="org-visits">
                      {report.services ? (visits?.count ?? 0) : '—'}
                      <span> {visits?.count === 1 ? 'check-in' : 'check-ins'}</span>
                    </span>
                    <span className="org-latest">{visits ? displayDate(visits.last, true) : '—'}</span>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={'Remove ' + name}
                      title="Remove from roster"
                      onClick={() => edit({ type: 'remove', group, member })}
                    >
                      <Unlink />
                    </Button>
                  </div>
                )
              })}
            </div>
          )}
        />
      )}
    </section>
  )
}

function Workspace({ families, initialGroup }: { families: boolean; initialGroup: string }) {
  const { data, stats, notify } = useChurch()
  const [selected, select] = useState(initialGroup)
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<OrgKind | ''>('')
  const [branch, setBranch] = useState('')
  const [days, setDays] = useState(30)
  const [action, edit] = useState<Action | null>(null)
  const [history, setHistory] = useState(false)
  const end = today()
  const enabledKinds = unitKinds.filter((key) => isEnabled(data.orgSettings, key))
  const activeKind = kind && isEnabled(data.orgSettings, kind) ? kind : ''
  const activeBranch = isEnabled(data.orgSettings, 'branch') ? branch : ''
  const report = useMemo(
    () =>
      directory(
        (data.units ?? []).filter((unit) => isEnabled(data.orgSettings, unit.kind)),
        stats,
        end,
        days,
      ),
    [data.units, data.orgSettings, stats, end, days],
  )
  const groups = report.groups.filter(({ unit }) => (unit.kind === 'household') === families)
  const current = groups.find(({ unit }) => unit.id === selected)
  const match = query.trim().toLowerCase()
  const visible = groups.filter(
    ({ unit, people }) =>
      (!activeKind || activeKind === unit.kind) &&
      (!activeBranch || unit.branchId === activeBranch || unit.id === activeBranch) &&
      (!match || unit.name.toLowerCase().includes(match) || people.some((m) => memberMatches(m, match))),
  )
  const term = families ? 'household' : 'unit'
  const period = (
    <select
      aria-label="Participation period"
      value={days}
      onChange={(e) => setDays(Number(e.target.value))}
    >
      {[30, 90, 365].map((n) => (
        <option key={n} value={n}>
          Last {n} days
        </option>
      ))}
    </select>
  )
  function reset() {
    setKind('')
    setBranch('')
    setQuery('')
  }
  const measure = !report.services
    ? 'No attendance recorded in this period.'
    : 'Participation is the share of current members who attended at least one church service. Visitors, former members and people on leave are excluded.'
  const close = () => edit(null)
  return (
    <>
      {current ? (
        <>
          <Button autoFocus className="org-back" variant="link" onClick={() => select('')}>
            <ArrowLeft />
            All {term}s
          </Button>
          <div className="org-heading">
            <PageTitle
              title={current.unit.name}
              subtitle={labels[current.unit.kind] + (current.branch ? ' · ' + current.branch.name : '')}
            >
              <Button variant="outline" onClick={() => setHistory(true)}>
                <History />
                Membership history
              </Button>
              <ExportButton onClick={() => exportGroups(report, [current], families)} />
              <Button variant="outline" onClick={() => edit({ type: 'edit', group: current })}>
                <Pencil />
                Edit {term}
              </Button>
            </PageTitle>
          </div>
          <section className="surface org-report">
            <div className="org-owner">
              {families ? (
                <>
                  <h2>Head of household</h2>
                  {current.leader && <Person member={current.leader} />}
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => edit({ type: 'leader', group: current })}
                  >
                    {current.leader ? 'Change' : 'Assign'} household head
                  </Button>
                </>
              ) : (
                <h2>Attendance</h2>
              )}
              {period}
            </div>
            <div className="org-numbers">
              <div>
                <h3>Participation</h3>
                <strong>{current.rate}</strong>
                <small>
                  {report.services
                    ? current.total
                      ? `${current.reached} of ${current.total} eligible ${current.total === 1 ? 'member' : 'members'}`
                      : 'No eligible members'
                    : 'No attendance data'}
                </small>
              </div>
              <div>
                <h3>Repeat attendance</h3>
                <strong>{report.services ? current.returning : '—'}</strong>
                <small>Attended on two or more dates</small>
              </div>
              <div>
                <h3>Check-ins</h3>
                <strong>{report.services ? current.checkIns : '—'}</strong>
                <small>By eligible members</small>
              </div>
            </div>
            <p className="org-explanation">{measure}</p>
          </section>
          {!families && <Leadership group={current} edit={edit} />}
          <Roster group={current} report={report} edit={edit} />
          {history && (
            <UnitHistory key={current.unit.id} unit={current.unit} close={() => setHistory(false)} />
          )}
        </>
      ) : (
        <>
          <PageTitle
            title={families ? 'Families' : 'Organization'}
            subtitle={
              families
                ? 'Connect members of the same household and review their attendance.'
                : 'Manage committees, zones and leadership assignments.'
            }
          >
            {visible.length > 0 && (
              <ExportButton onClick={() => exportGroups(report, visible, families)} />
            )}
            <Button
              onClick={() =>
                edit({
                  type: 'create',
                  kind: families ? 'household' : activeKind || 'committee',
                  branchId: activeBranch,
                })
              }
            >
              <Plus />
              Create {term}
            </Button>
          </PageTitle>
          <section className="surface org-list">
            {groups.length ? (
              <>
                <div className="toolbar">
                  <SearchBox
                    value={query}
                    onChange={setQuery}
                    placeholder={'Search by ' + term + ' or person…'}
                  />
                  {!families && (
                    <select
                      aria-label="Unit type"
                      value={activeKind}
                      onChange={(e) => setKind(e.target.value as OrgKind | '')}
                    >
                      <option value="">All unit types</option>
                      {enabledKinds.map((key) => (
                        <option key={key} value={key}>
                          {plural[key]}
                        </option>
                      ))}
                    </select>
                  )}
                  {!families && !!report.branches.length && (
                    <select
                      value={activeBranch}
                      aria-label="Filter by branch"
                      onChange={(e) => setBranch(e.target.value)}
                    >
                      <option value="">All branches</option>
                      {report.branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  )}
                  {period}
                </div>
                <GroupList
                  key={JSON.stringify([query, branch, kind])}
                  groups={visible}
                  families={families}
                  select={select}
                />
                {!visible.length && (
                  <Button className="org-clear" variant="link" onClick={reset}>
                    Clear filters
                  </Button>
                )}
                {!!visible.length && <p className="org-explanation">{measure}</p>}
              </>
            ) : (
              <div className="org-blank">
                <GroupIcon kind={families ? 'household' : 'committee'} />
                <h2>No {term}s yet</h2>
                <p>
                  {families
                    ? 'Create a household, then add people from the directory and record their relationships.'
                    : 'Create a committee or zone, add people from the register and appoint leaders.'}
                </p>
              </div>
            )}
          </section>
        </>
      )}
      {action && (
        <GroupDialog
          action={action}
          branches={report.branches}
          close={close}
          saved={(notice, id) => {
            close()
            if (id !== undefined) {
              reset()
              select(id)
            }
            notify(notice)
          }}
        />
      )}
    </>
  )
}

export function Organization({
  families,
  initialGroup = '',
}: {
  families: boolean
  initialGroup?: string
}) {
  const { admin, station } = useChurch()
  if (!admin || !station.online)
    return <Empty>Sign in online as a church administrator to manage groups.</Empty>
  return (
    <Workspace
      key={families ? 'families' : 'organization'}
      families={families}
      initialGroup={initialGroup}
    />
  )
}
