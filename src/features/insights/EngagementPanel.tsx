import { ReportPeople } from './ReportPeople'
import { unitNames } from '../../../shared/organization'
import { useMemo, useState } from 'react'
import { Check, ChevronDown, Minus } from 'lucide-react'
import type { Bootstrap } from '../../../shared/types'
import { Button, Paginated, Person, SearchBox, useChurch } from '../../components/common'
import {
  displayDate,
  expectedAttendance,
  dayOffset,
  today,
  fullName,
  memberMatches,
  membershipId,
  type EngagementRow,
  type Summary,
} from '../../lib/analytics'

type Props = { data: Bootstrap; stats: Summary }
type Sundays = Summary['sundays']
const signals = ['Declining', 'Extended absence', 'Improving', 'For review'] as const
const options = [
  'All patterns',
  ...signals,
  'Consistent',
  'Occasional',
  'New',
  'Insufficient history',
  'Active follow-up',
]
const attended = (day: Sundays[number], row: EngagementRow) =>
  day.date < row.member.registrationDate
    ? null
    : day.ids.has(row.member.id)
      ? true
      : expectedAttendance(row.member, day.date)
        ? false
        : null

function Dates({ title, days, row }: { title: string; days: Sundays; row: EngagementRow }) {
  if (!days.length) return null
  return (
    <div>
      <h3>{title}</h3>
      <ul>
        {days.map((day) => {
          const present = attended(day, row)
          return (
            <li key={day.date} className={present ? 'eng-visit' : ''}>
              <time dateTime={day.date}>{displayDate(day.date, true)}</time>
              <span>
                {present ? <Check size={13} /> : <Minus size={13} />}
                {present === null
                  ? day.date < row.member.registrationDate
                    ? 'Before joining'
                    : 'Flexible'
                  : present
                    ? 'Present'
                    : 'No record'}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function Participant({ row, recent, prior }: { row: EngagementRow; recent: Sundays; prior: Sundays }) {
  const { open } = useChurch()
  const [expanded, setExpanded] = useState(false)
  const { member, score, pattern, otherVisit, assigned, review } = row
  const name = fullName(member)
  const available = recent.filter((day) => day.date >= member.registrationDate).length
  return (
    <article className="eng-row">
      <div className="eng-summary">
        <Person
          member={member}
          subtitle={[
            membershipId(member),
            member.zone,
            ...unitNames(member, 'committee'),
            ...unitNames(member, 'department'),
          ]
            .filter(Boolean)
            .join(' · ')}
        />
        <div className="eng-pattern">
          <b>{pattern}</b>
          <small>
            {row.previous === null ? 'Fewer than 12 earlier dates' : row.previous + ' of 12 previously'}
          </small>
        </div>
        <div className="eng-score">
          <strong>{score === null ? '—' : score + '%'}</strong>
          <small>{available ? row.recent + ' of ' + available : 'No dates yet'}</small>
          <span aria-hidden className="eng-strip">
            {recent.map((day) => {
              const present = attended(day, row)
              return (
                <i key={day.date} className={present ? 'present' : present === null ? 'before' : ''} />
              )
            })}
          </span>
        </div>
        <div className="eng-actions">
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={expanded}
            aria-label={(expanded ? 'Hide' : 'Show') + ' dates for ' + name}
            onClick={() => setExpanded(!expanded)}
          >
            Dates <ChevronDown />
          </Button>
          {assigned ? (
            <Button variant="outline" size="sm" onClick={() => open({ type: 'task', task: assigned })}>
              {assigned.status === 'Completed' ? 'Recent task' : 'Review task'}
            </Button>
          ) : (
            review && (
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  open({ type: 'task', member, reason: review.reason + ' · ' + review.evidence })
                }
              >
                Assign follow-up
              </Button>
            )
          )}
        </div>
      </div>
      {otherVisit && (expanded || pattern === 'Declining' || pattern === 'Extended absence') && (
        <small className="eng-other">
          Other attendance · {otherVisit.name} on {displayDate(otherVisit.date, true)}
        </small>
      )}
      {expanded && (
        <div className="eng-evidence" role="region" aria-label={'Sunday evidence for ' + name}>
          <p>
            Registered {displayDate(member.registrationDate, true)}.{' '}
            {score === null
              ? 'Six recorded Sundays since registration are needed for a score.'
              : row.previous === null
                ? 'Twelve earlier Sundays since registration are needed to measure change.'
                : null}
          </p>
          <Dates title="Recent Sundays" days={recent} row={row} />
          <Dates title="Earlier Sundays" days={prior} row={row} />
          {assigned && (
            <p>
              {assigned.status === 'Completed'
                ? 'A recent follow-up was completed.'
                : assigned.status + ' · Due ' + displayDate(assigned.due, true)}
            </p>
          )}
        </div>
      )}
    </article>
  )
}

export function EngagementPanel({ data, stats }: Props) {
  const { manageCare } = useChurch()
  if (!manageCare || !['system', 'admin', 'pastor'].includes(data.user.role)) return null
  return <Participation stats={stats} />
}

function Participation({ stats }: { stats: Summary }) {
  const { engagement: rows, engagementTotals: totals, sundays } = stats
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('All patterns')
  const recent = sundays.slice(0, 6).reverse()
  const prior = sundays.slice(6, 18).reverse()
  const dates = sundays.slice(0, 18)
  const gap = dates.some((day, i) => day.date < dayOffset(i ? dates[i - 1].date : today(), -7))
  const comparisonAvailable = rows.some((row) => row.previous !== null)
  const counts = {
    Declining: totals.declining,
    'Extended absence': totals.absent,
    Improving: totals.improving,
    'For review': rows.filter((row) => row.review).length,
  }
  const matches = useMemo(() => {
    const text = query.trim().toLowerCase()
    return rows
      .filter((row) => {
        const { member } = row
        if (text && !fullName(member).toLowerCase().includes(text) && !memberMatches(member, text))
          return false
        if (filter === 'For review') return !!row.review
        if (filter === 'Active follow-up') return row.assigned && row.assigned.status !== 'Completed'
        return filter === 'All patterns' || filter === row.pattern
      })
      .sort(
        (a, b) =>
          Number(Boolean(b.review)) - Number(Boolean(a.review)) ||
          a.member.surname.localeCompare(b.member.surname),
      )
  }, [rows, filter, query])
  return (
    <section className="surface eng-panel" aria-label="Member engagement report">
      <div className="panel-title">
        <div>
          <h2>Sunday participation</h2>
          <small>
            {recent.length
              ? displayDate(recent[0].date, true) + ' – ' + displayDate(recent.at(-1)!.date, true)
              : 'No completed Sunday records yet'}{' '}
            · {totals.scored} of {rows.length} eligible members scored
          </small>
        </div>
      </div>
      <div className="eng-signals">
        {signals.map((key, index) => {
          const comparable = key === 'Declining' || key === 'Improving'
          const ready = key === 'For review' || (comparable ? comparisonAvailable : totals.scored > 0)
          return (
            <button
              key={key}
              aria-label={key}
              aria-describedby={'eng-total-' + index}
              aria-pressed={filter === key}
              onClick={() => {
                setQuery('')
                setFilter(filter === key ? 'All patterns' : key)
              }}
            >
              <span>{key}</span>
              <strong id={'eng-total-' + index}>{ready ? counts[key] : '—'}</strong>
            </button>
          )
        })}
      </div>
      <div className="eng-explanation">
        <p>
          A score is the share of the last six recorded Sundays attended. Review service changes, missing
          scans and contact permission before reaching out.
        </p>
        {recent.length < 6 ? (
          <p>Only {recent.length} of 6 Sundays recorded. Scores and absence alerts need six.</p>
        ) : (
          prior.length < 12 && (
            <p>Only {prior.length} of 12 earlier Sundays recorded. Changes need all twelve.</p>
          )
        )}
        {gap && (
          <p>
            Some weeks have no Sunday check-ins. Verify the service calendar and sync status before
            following up.
          </p>
        )}
        <details>
          <summary>How scores work</summary>
          <p>
            Only confirmed records before today count. Sunday services on the same date count once. Dates
            without any check-ins are skipped. Visitors, transfers, exits, flexible schedules and members
            on leave are excluded. Newer members need six dates since joining.
          </p>
          <p>
            Declining means at least 8 of 12 earlier Sundays, then 1 or 2 of 6. Zero of 6 is extended
            absence. Improving means 4 or fewer of 12, then at least 4 of 6. Other scored members are
            consistent at 4 or more of 6, or occasional below that.
          </p>
          <p>
            For review includes new member welcomes, declines and absences. An open task or a follow-up
            completed in the past 30 days suppresses a repeat suggestion.
          </p>
        </details>
      </div>
      <div className="toolbar">
        <SearchBox value={query} onChange={setQuery} placeholder="Search name or member ID…" />
        <select
          aria-label="Attendance pattern"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          {options.map((option) => (
            <option key={option}>{option}</option>
          ))}
        </select>
        <ReportPeople
          title="Engagement selection"
          label="Select people by attendance pattern"
          context={filter + ' · Review individual circumstances before assigning care.'}
          disabled={!matches.length}
          people={() =>
            matches.map((row) => ({
              member: row.member,
              category: row.pattern,
              detail: row.assigned?.status,
            }))
          }
        >
          Select people
        </ReportPeople>
        <small role="status">
          {matches.length} {matches.length === 1 ? 'member' : 'members'}
        </small>
      </div>
      <Paginated
        key={JSON.stringify([query, filter])}
        limit={8}
        items={matches}
        empty={rows.length ? 'No members match these filters.' : 'No eligible members yet.'}
        render={(items) => (
          <>
            {items.map((row) => (
              <Participant key={row.member.id} row={row} recent={recent} prior={prior} />
            ))}
          </>
        )}
      />
    </section>
  )
}
