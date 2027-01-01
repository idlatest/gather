import { Portrait } from '../features/branding/Portrait'
import { createContext, useContext, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, Search, X, FileDown, ArrowRight } from 'lucide-react'
import type { Bootstrap, Member, Task, TaskKind, Service, CheckIn } from '../../shared/types'
import {
  displayDate,
  displayTime,
  fullName,
  membershipId,
  nameWithMiddle,
  type Summary,
} from '../lib/analytics'
import type { Station } from '../lib/use-station'
import { Button } from './ui/button'
export { Button }
export { Dialog } from './ui/dialog'
export type Page =
  | 'Overview'
  | 'Members'
  | 'Attendance'
  | 'Services'
  | 'Follow-up'
  | 'Reports'
  | 'Activity log'
  | 'My profile'
  | 'Administration'
  | 'Organization'
  | 'Families'
  | 'Calendar'
  | 'Messages'
export type Panel =
  | { type: 'member' | 'merge' | 'card'; member: Member }
  | {
      type:
        | 'new'
        | 'visitor'
        | 'import'
        | 'help'
        | 'search'
        | 'alerts'
        | 'account'
        | 'sync'
        | 'password'
        | 'mfa'
    }
  | { type: 'edit'; member: Member; convertVisitor?: boolean }
  | { type: 'task'; kind?: TaskKind; task?: Task; member?: Member; reason?: string }
  | { type: 'service'; service?: Service }
  | { type: 'correction'; eventId?: string; record?: CheckIn }
export type ContextValue = {
  data: Bootstrap
  stats: Summary
  station: Station
  admin: boolean
  manageCare: boolean
  composeFor?: (ids: string[]) => void
  go: (page: Page, eventId?: string) => void
  open: (panel: Panel) => void
  close: () => void
  notify: (text: string) => void
  church: string
  selectedEvent: string
  setSelectedEvent: (id: string) => void
}
export const WorkspaceContext = createContext<ContextValue | null>(null)
export function useChurch() {
  return useContext(WorkspaceContext)!
}

export function Avatar({ name }: { name: string }) {
  const color = Array.from(name).reduce((v, c) => v + c.charCodeAt(0), 0) % 6
  return (
    <span aria-hidden className={'avatar avatar-' + color}>
      {name
        .split(' ')
        .filter(Boolean)
        .slice(0, 2)
        .map((s) => s[0])
        .join('')}
    </span>
  )
}
export function Person({
  member,
  subtitle,
  showMiddleName,
}: {
  member: Member
  subtitle?: string
  showMiddleName?: boolean
}) {
  const { open } = useChurch()
  return (
    <button className="person" onClick={() => open({ type: 'member', member })}>
      <Portrait id={member.id}>
        <Avatar name={fullName(member)} />
      </Portrait>
      <span>
        <strong>{showMiddleName ? nameWithMiddle(member) : fullName(member)}</strong>
        <small>{subtitle ?? membershipId(member)}</small>
      </span>
    </button>
  )
}
export function PageTitle({
  title,
  subtitle,
  children,
}: {
  title: string
  subtitle?: string
  children?: ReactNode
}) {
  return (
    <div className="page-title">
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      <div className="actions">{children}</div>
    </div>
  )
}
export function PanelTitle({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="panel-title">
      <h2>{title}</h2>
      {children}
    </div>
  )
}
export function ViewAll({ page }: { page: Page }) {
  const { go } = useChurch()
  return (
    <Button variant="link" size="sm" onClick={() => go(page)}>
      View all <ArrowRight />
    </Button>
  )
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>
}
export function SearchBox({
  value,
  onChange,
  placeholder = 'Search members…',
}: {
  value: string
  onChange: (v: string) => void
  placeholder?: string
}) {
  return (
    <div className="search-field">
      <Search size={17} />
      <input
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {value && (
        <button type="button" aria-label="Clear search" onClick={() => onChange('')}>
          <X size={15} />
        </button>
      )}
    </div>
  )
}
export function ExportButton({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="outline" onClick={onClick}>
      <FileDown />
      Export CSV
    </Button>
  )
}
export function Paginated<T>({
  items,
  render,
  limit = 10,
  empty = 'No records found.',
}: {
  items: T[]
  render: (slice: T[]) => ReactNode
  limit?: number
  empty?: string
}) {
  const [position, setPosition] = useState(0)
  const offset = Math.min(position, Math.max(0, Math.ceil(items.length / limit) - 1) * limit)
  if (!items.length) return <Empty>{empty}</Empty>
  return (
    <>
      {render(items.slice(offset, offset + limit))}
      {items.length > limit && (
        <div className="pagination">
          <span>
            {offset + 1}–{Math.min(offset + limit, items.length)} of {items.length}
          </span>
          <Button
            variant="outline"
            size="icon"
            aria-label="Previous page"
            disabled={!offset}
            onClick={() => setPosition(offset - limit)}
          >
            <ChevronLeft />
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label="Next page"
            disabled={offset + limit >= items.length}
            onClick={() => setPosition(offset + limit)}
          >
            <ChevronRight />
          </Button>
        </div>
      )}
    </>
  )
}
export function CheckInList({
  rows,
  allowCorrection = false,
}: {
  rows: CheckIn[]
  allowCorrection?: boolean
}) {
  const { stats, station, open } = useChurch()
  if (!rows.length) return <Empty>No check-ins to show yet.</Empty>
  return (
    <div className="scroll-table">
      <table>
        <thead>
          <tr>
            <th>Member</th>
            <th>Service</th>
            <th>Check-in</th>
            <th>Method</th>
            {allowCorrection && <th></th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const member = stats.memberById.get(r.memberId),
              event = stats.eventById.get(r.eventId)
            const pending = station.pending.some((row) => row.id === r.id)
            return (
              <tr key={r.id}>
                <td>{member ? <Person member={member} /> : r.memberId}</td>
                <td>
                  {event?.name}
                  <small>{event && displayDate(event.date)}</small>
                </td>
                <td title={r.station}>
                  {displayTime(r.at)}
                  {r.station === 'CSV import · scheduled time' && <small>Scheduled time</small>}
                </td>
                <td>
                  <span
                    className={'badge ' + (pending ? 'amber' : r.method === 'QR' ? 'green' : 'grey')}
                  >
                    {pending ? 'Pending' : r.method === 'QR' ? 'QR scan' : 'Manual'}
                  </span>
                </td>
                {allowCorrection && (
                  <td>
                    {!pending && (
                      <Button
                        size="sm"
                        variant="link"
                        onClick={() => open({ type: 'correction', record: r, eventId: r.eventId })}
                      >
                        Correct
                      </Button>
                    )}
                  </td>
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
