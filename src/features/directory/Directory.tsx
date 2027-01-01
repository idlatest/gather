import { useColumns, SortHeader } from './Columns'
import { useMemo, useState, useEffect } from 'react'
import {
  Users,
  SlidersHorizontal,
  Printer,
  UserPlus,
  UserRoundPlus,
  Upload,
  Download,
  ScanFace,
  ArrowDownRight,
  CreditCard,
  Mail,
} from 'lucide-react'
import { directoryMatches } from '../../../shared/dedup'
import { batchLimit } from '../../../shared/bulk-assignments'
import type { Member } from '../../../shared/types'
import { Button, PageTitle, Paginated, Person, SearchBox, useChurch } from '../../components/common'
import {
  csv,
  displayDate,
  download,
  isRegistered,
  membershipId,
  nameWithMiddle,
  today,
} from '../../lib/analytics'
import { message } from '../../lib/api'
import { logExport } from '../../lib/export-audit'
import { BulkCards } from '../branding/BulkCards'
import { DistributionDialog } from '../branding/CardDistribution'
import { AssignmentFilters, unitSummary } from '../registration/UnitFilters'
import { DuplicateReview } from '../DuplicateReview'
import { AdvancedFilters } from './AdvancedFilters'
import { AssignMembers } from './AssignMembers'
import {
  checks,
  statuses,
  duplicateFilter,
  emptyFilters,
  filterDirectory,
  latestVisits,
  qualityCounts,
  filterTitle,
  type Filters,
} from './filters'

type Props = { visitors: boolean; memory?: { current: Filters | undefined } }
export function Directory({ visitors, memory }: Props) {
  const { data } = useChurch()
  return (
    <MemberDirectory
      key={JSON.stringify([data.workspace?.workspaceId, data.user.id, data.user.role, visitors])}
      visitors={visitors}
      memory={visitors ? undefined : memory}
    />
  )
}

function Quality({ choose, active }: { choose: (status: string) => void; active: string }) {
  const { data } = useChurch()
  const counts = useMemo(
    () => [
      ...qualityCounts(data),
      {
        status: duplicateFilter,
        label: 'Profiles with a match',
        count: directoryMatches(data.members).size,
      },
    ],
    [data.members, data.photoVersions],
  )
  return (
    <section aria-label="Directory quality" className="surface directory-quality">
      <h2>Data quality</h2>
      <small>
        All {data.members.length} profiles, including visitors and former members. Select a count to
        replace the filters. Optional details can stay blank.
      </small>
      <div>
        {counts.map(({ label, status, count }) => (
          <button
            key={status}
            disabled={!count}
            aria-pressed={status === active}
            onClick={() => choose(status)}
          >
            {label}{' '}
            <strong>
              {count} {!!count && <ArrowDownRight size={16} />}
            </strong>
          </button>
        ))}
      </div>
    </section>
  )
}

function MemberDirectory({ visitors, memory }: Props) {
  const { data, admin, open, stats, station, notify, composeFor } = useChurch()
  const [filters, setFilters] = useState(
    () => memory?.current ?? emptyFilters(visitors ? 'Visitors' : 'All people'),
  )
  useEffect(() => {
    if (memory) memory.current = filters
  }, [filters, memory])
  const { style, controls } = useColumns()
  const [cleared, setCleared] = useState<Set<string>>()
  const changeOrder = (order: string) => setFilters({ ...filters, order })
  const { status, groups, criteria } = filters
  const [query, setQuery] = useState('')
  const [advanced, setAdvanced] = useState(false)
  const [quality, setQuality] = useState(false)
  const [showSelected, setShowSelected] = useState(false)
  const [selection, select] = useState(() => new Set<string>())
  const [assignment, assign] = useState<Member[]>()
  const [printing, setPrinting] = useState<string[]>()
  const [distribution, setDistribution] = useState(false)
  const [exporting, setExporting] = useState(false)
  const day = today()
  const last = useMemo(() => latestVisits(stats), [stats])
  const candidates = useMemo(
    () => filterDirectory(data, filters, query, last, day),
    [data, filters, query, last, day],
  )
  const chosen = admin ? data.members.filter((m) => selection.has(m.id) && isRegistered(m)) : []
  const reviewing = admin && status === duplicateFilter && !showSelected
  const members = showSelected ? chosen : candidates
  const available = admin ? candidates.filter((m) => isRegistered(m) && !selection.has(m.id)) : []
  const slots = batchLimit - chosen.length
  const hidden = chosen.length - candidates.filter((m) => selection.has(m.id) && isRegistered(m)).length
  const invalid = criteria.to && criteria.from && criteria.from > criteria.to
  const advancedCount = Object.values(criteria).filter(Boolean).length
  const hasFilters = query || filterTitle(filters) !== 'All people'
  function load(next: Filters) {
    setFilters(next)
    setQuery('')
    setShowSelected(false)
  }
  function changeSelection(rows: Member[], add: boolean) {
    setCleared(undefined)
    const next = new Set(chosen.map((m) => m.id))
    for (const member of rows) {
      if (!add) next.delete(member.id)
      else if (next.size < batchLimit && isRegistered(member)) next.add(member.id)
    }
    select(next)
    if (!next.size) setShowSelected(false)
  }
  async function exportMembers() {
    if (!admin || !chosen.length || exporting) return
    setExporting(true)
    try {
      await logExport('Member directory', 'CSV', chosen.length)
      const rows = chosen.map((m) => [
        m.publicId || '',
        nameWithMiddle(m),
        m.status,
        m.registrationDate,
        unitSummary(m, data.orgSettings),
        last.get(m.id) || '',
      ])
      download(
        'members-' + day + '.csv',
        csv([
          ['Membership number', 'Name', 'Status', 'Registered', 'Assignments', 'Last confirmed service'],
          ...rows,
        ]),
      )
    } catch (err) {
      notify(message(err))
    } finally {
      setExporting(false)
    }
  }
  const filterKey = JSON.stringify([filters, query, showSelected])
  return (
    <>
      <PageTitle
        title="Members"
        subtitle={stats.members.length + ' registered members · ' + stats.visitors.length + ' visitors'}
      >
        {admin && (
          <>
            <Button variant="outline" aria-expanded={quality} onClick={() => setQuality(!quality)}>
              <ScanFace /> Data quality
            </Button>
            <Button variant="outline" onClick={() => setDistribution(true)}>
              <CreditCard />
              Card distribution
            </Button>
            <Button variant="outline" disabled={!stats.members.length} onClick={() => setPrinting([])}>
              <Printer /> Print cards
            </Button>
            <Button variant="outline" onClick={() => open({ type: 'import' })}>
              <Upload /> Import CSV
            </Button>
            <Button variant="outline" onClick={() => open({ type: 'visitor' })}>
              <UserRoundPlus /> Add visitor
            </Button>
            <Button onClick={() => open({ type: 'new' })}>
              <UserPlus /> Add member
            </Button>
          </>
        )}
      </PageTitle>
      {admin && quality && <Quality choose={(status) => load(emptyFilters(status))} active={status} />}
      {admin && distribution && <DistributionDialog onClose={() => setDistribution(false)} />}
      {admin && printing && (
        <BulkCards
          query={query}
          groups={groups}
          filter={status}
          initialIds={printing.length ? printing : undefined}
          onClose={() => setPrinting(undefined)}
        />
      )}
      {admin && assignment && (
        <AssignMembers
          members={assignment}
          onClose={() => assign(undefined)}
          onSaved={(assigned) => {
            changeSelection(assigned, false)
            assign(undefined)
          }}
        />
      )}
      <section className="surface member-directory" style={style}>
        {!showSelected && (
          <>
            <div className="toolbar member-filters">
              <SearchBox value={query} onChange={setQuery} placeholder="Search by name, ID or phone…" />
              <select
                value={status}
                aria-label="Filter by status"
                onChange={(e) => setFilters({ ...filters, status: e.target.value })}
              >
                {[...statuses, ...(admin ? [...checks, duplicateFilter] : [])].map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
              <AssignmentFilters
                members={data.members}
                settings={data.orgSettings}
                filters={groups}
                onChange={(groups) => setFilters({ ...filters, groups })}
              />
              {admin && (
                <Button
                  variant="outline"
                  aria-expanded={advanced}
                  onClick={() => setAdvanced(!advanced)}
                >
                  <SlidersHorizontal /> Advanced filters{advancedCount ? ' (' + advancedCount + ')' : ''}
                </Button>
              )}
              {hasFilters && (
                <Button variant="link" size="sm" onClick={() => load(emptyFilters())}>
                  Reset filters
                </Button>
              )}
            </div>
            {admin && advanced && (
              <AdvancedFilters filters={filters} onChange={setFilters} onLoad={load} />
            )}
            {invalid ? (
              <p role="alert" className="callout warning">
                The registration end date must be on or after the start date.
              </p>
            ) : (
              admin &&
              !advanced &&
              advancedCount > 0 && <p className="directory-caption">{filterTitle(filters)}</p>
            )}
            {criteria.attendance && (
              <p className="directory-caption">
                Confirmed services only, including today. Missing scans and recent registration can
                affect results.
              </p>
            )}
            {status === 'Incomplete' && (
              <p className="callout">
                Missing phone number. Check with the person before adding details.
              </p>
            )}
          </>
        )}
        {!reviewing && controls}
        {admin && (!reviewing || !!chosen.length || cleared) && (
          <div className="directory-actions">
            {!reviewing && !showSelected && (
              <>
                <strong>
                  {members.length} {members.length === 1 ? 'result' : 'results'}
                </strong>
                <Button
                  variant="link"
                  size="sm"
                  disabled={!available.length || !slots}
                  onClick={() => changeSelection(available.slice(0, slots), true)}
                >
                  {slots && available.length > slots
                    ? 'Select first ' + slots
                    : 'Select current members'}
                </Button>
              </>
            )}
            {cleared && (
              <Button
                variant="link"
                size="sm"
                onClick={() => {
                  select(
                    new Set(
                      data.members.filter((m) => isRegistered(m) && cleared.has(m.id)).map((m) => m.id),
                    ),
                  )
                  setCleared(undefined)
                }}
              >
                Undo clear selection
              </Button>
            )}
            {(!!chosen.length || showSelected) && (
              <>
                <strong role="status">
                  {chosen.length} selected
                  {!showSelected && hidden > 0 ? ' · ' + hidden + ' outside filters' : ''}
                </strong>
                <Button variant="link" size="sm" onClick={() => setShowSelected(!showSelected)}>
                  {showSelected ? 'Back to filters' : 'Show selected'}
                </Button>
                {!!chosen.length && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!station.online}
                      onClick={() => assign(chosen)}
                    >
                      <Users /> Assign to unit
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPrinting(chosen.map((m) => m.id))}
                    >
                      <Printer /> Print selected
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!station.online || exporting}
                      onClick={exportMembers}
                    >
                      <Download /> Export selected CSV
                    </Button>
                    {composeFor && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!station.online || chosen.length > 1000}
                        onClick={() => composeFor(chosen.map((m) => m.id))}
                      >
                        <Mail />
                        Message selected
                      </Button>
                    )}
                    <Button
                      variant="link"
                      size="sm"
                      onClick={() => {
                        changeSelection(chosen, false)
                        setCleared(selection)
                      }}
                    >
                      Clear selection
                    </Button>
                  </>
                )}
              </>
            )}
          </div>
        )}
        {reviewing ? (
          <DuplicateReview filters={filterKey} members={members} />
        ) : (
          <Paginated
            key={filterKey}
            items={members}
            render={(slice) => (
              <div className="scroll-table">
                <table>
                  <thead>
                    <tr>
                      {admin && <th>Select</th>}
                      <SortHeader
                        label="Member"
                        ascending="Surname A–Z"
                        descending="Surname Z–A"
                        order={filters.order}
                        onChange={showSelected ? undefined : changeOrder}
                      />
                      <SortHeader
                        label="Status"
                        ascending="Status A–Z"
                        descending="Status Z–A"
                        order={filters.order}
                        onChange={showSelected ? undefined : changeOrder}
                      />
                      <th>Assignments</th>
                      {admin && <th>Phone</th>}
                      <SortHeader
                        label="Last attended"
                        ascending="Earliest last visit"
                        descending="Last attended"
                        order={filters.order}
                        onChange={showSelected ? undefined : changeOrder}
                      />
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {slice.map((m) => (
                      <tr key={m.id}>
                        {admin && (
                          <td>
                            {isRegistered(m) ? (
                              <input
                                type="checkbox"
                                aria-label={'Select ' + nameWithMiddle(m) + ' · ' + membershipId(m)}
                                checked={selection.has(m.id)}
                                disabled={!selection.has(m.id) && !slots}
                                onChange={(e) => changeSelection([m], e.target.checked)}
                              />
                            ) : (
                              '—'
                            )}
                          </td>
                        )}
                        <td className="directory-person">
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
