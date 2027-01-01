import type { Filters } from './features/directory/filters'
import { PreferencesForm, WorkspacePreferences, usePreferences } from './features/workspace/preferences'
import { WorkspaceSearch } from './features/workspace/Search'
import { CurrentPageHelp } from './features/workspace/Help'
import { MemberPortal, RequestInbox } from './features/portal'
import { careNotifications } from '../shared/care'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import {
  Bell,
  Network,
  House,
  Cake,
  ShieldCheck,
  CalendarDays,
  ChartColumn,
  CheckCircle2,
  ChevronRight,
  Church,
  CircleHelp,
  CloudCheck,
  CloudOff,
  HeartHandshake,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Mail,
  PanelLeft,
  Settings,
  KeyRound,
  RefreshCw,
  ScanLine,
  Search,
  UserRound,
  Users,
  X,
} from 'lucide-react'
import type { Bootstrap, Member, Workspace as WorkspaceInfo } from '../shared/types'
import { useStation, type Station } from './lib/use-station'
import { membershipId, summarize, today } from './lib/analytics'
import { api, message } from './lib/api'
import {
  Avatar,
  Button,
  Dialog,
  Empty,
  WorkspaceContext,
  useChurch,
  type Page,
  type Panel,
} from './components/common'
import { Brand, Chapel } from './components/Brand'
import { Overview } from './features/Overview'
import { SignIn, Administration, ChangePasswordDialog } from './features/administration'
import { roleLabels as roles } from './features/administration/roles'
import { stationOwner } from './lib/offline'
import { CardDialog, Directory, MemberProfile, MergeDialog } from './features/Members'
import { ServiceDialog } from './features/schedules'
import { Attendance, CorrectionDialog, Services, KioskSession } from './features/Attendance'
import { Alerts, Care, TaskDialog } from './features/Care'
import { AuditLog, Reports } from './features/Reports'
const RegistrationDialog = lazy(() =>
  import('./features/registration').then((m) => ({ default: m.RegistrationDialog })),
)
const ImportDialog = lazy(() =>
  import('./features/registration').then((m) => ({ default: m.ImportDialog })),
)
import { Organization } from './features/organization'
import { Celebrations } from './features/milestones'
import { MfaDialog } from './features/administration/MfaDialog'
const Messages = lazy(() => import('./features/messages').then((m) => ({ default: m.Messages })))
const pages: Record<Page, typeof Users> = {
  Overview: LayoutDashboard,
  Members: Users,
  Organization: Network,
  Families: House,
  Calendar: Cake,
  Messages: Mail,
  Attendance: ScanLine,
  Services: CalendarDays,
  'Follow-up': HeartHandshake,
  Reports: ChartColumn,
  'Activity log': History,
  'My profile': UserRound,
  Administration: Settings,
}
export function ChurchApp() {
  const station = useStation()
  if (!station.ready)
    return (
      <main className="loading">
        <Brand />
        <span>Opening your workspace…</span>
      </main>
    )
  if (!station.data) return <Entry station={station} />
  if (station.data.user.mustChangePassword)
    return <ChangePasswordDialog required station={station} onClose={() => {}} />
  const owner = JSON.stringify([
    station.data.workspace?.workspaceId,
    station.data.user.id,
    station.data.user.role,
  ])
  return (
    <WorkspacePreferences key={owner} owner={owner}>
      <Workspace station={station} source={station.data} />
    </WorkspacePreferences>
  )
}
function Entry({ station }: { station: Station }) {
  const [workspace, setWorkspace] = useState<WorkspaceInfo>()
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let alive = true
    setFailed(false)
    api<WorkspaceInfo>('workspace')
      .then((result) => {
        if (alive) setWorkspace(result)
      })
      .catch(() => {
        if (alive) setFailed(true)
      })
    return () => {
      alive = false
    }
  }, [retry, station.online])
  if (!workspace)
    return (
      <main className="loading">
        <Brand />
        {failed ? (
          <>
            <span>{station.error || 'Unable to reach the church workspace.'}</span>
            <Button
              variant="outline"
              onClick={() => {
                setRetry((v) => v + 1)
                void station.reload()
              }}
            >
              Retry connection
            </Button>
          </>
        ) : (
          <span>Opening your workspace…</span>
        )}
      </main>
    )
  return (
    <SignIn
      station={station}
      workspace={workspace}
      onRefresh={async () => {
        await station.reload()
        setRetry((v) => v + 1)
      }}
    />
  )
}
function Workspace({ source, station }: { source: Bootstrap; station: Station }) {
  const data = useMemo(() => {
    if (!station.pending.length) return source
    const existing = new Set(source.attendance.map((r) => r.eventId + '|' + r.memberId))
    return {
      ...source,
      attendance: [
        ...source.attendance,
        ...station.pending.filter((r) => !existing.has(r.eventId + '|' + r.memberId)),
      ],
    }
  }, [source, station.pending])
  const day = today()
  const stats = useMemo(() => summarize(data, day, source.attendance), [data, day, source.attendance])
  const { user } = data
  const admin = user.role === 'admin' || user.role === 'system',
    manageCare = admin || user.role === 'pastor'
  const allowed: Page[] =
    user.role === 'member'
      ? ['My profile']
      : user.role === 'attendance'
        ? ['Attendance']
        : user.role === 'care'
          ? ['Follow-up']
          : (Object.keys(pages) as Page[]).filter(
              (p) =>
                p !== 'My profile' &&
                (p !== 'Administration' || (user.role === 'system' && !data.demo)) &&
                (!['Activity log', 'Calendar', 'Messages', 'Organization', 'Families'].includes(p) ||
                  admin) &&
                (p !== 'Follow-up' || manageCare),
            )
  const [route, setRoute] = useState(() => location.hash.slice(1)),
    [panel, setPanel] = useState<Panel | null>(null)
  const [selectedEvent, selectEvent] = useState(() => {
    try {
      return sessionStorage.getItem('service:' + stationOwner(data)) || ''
    } catch {
      return ''
    }
  })
  function setSelectedEvent(id: string) {
    selectEvent(id)
    try {
      sessionStorage.setItem('service:' + stationOwner(data), id)
    } catch {
      /* Selection still works in this tab. */
    }
  }
  const kioskKey = 'kiosk:' + stationOwner(data)
  const [kioskId, setKioskId] = useState(() => {
    try {
      return sessionStorage.getItem(kioskKey) || ''
    } catch {
      return ''
    }
  })
  const kioskEvent =
    (admin || user.role === 'attendance') && kioskId ? stats.eventById.get(kioskId) : undefined
  function switchKiosk(id: string) {
    setKioskId(id)
    go('Attendance', id || kioskId)
    try {
      if (id) sessionStorage.setItem(kioskKey, id)
      else sessionStorage.removeItem(kioskKey)
    } catch {
      /* Continue without restoring kiosk mode on refresh. */
    }
  }
  const {
    settings: { compact },
    update,
  } = usePreferences()
  const [menu, setMenu] = useState(false)
  const directoryFilters = useRef<Filters>(undefined)
  const [group, setGroup] = useState({ id: '', version: 0 })
  const [audience, setAudience] = useState<string[]>()
  const [toast, notify] = useState('')
  const church = data.workspace?.churchName || 'Gather'
  const page = allowed.find((p) => slug(p) === route.split('/')[0]) || allowed[0]
  function slug(p: Page) {
    return p.toLowerCase().replaceAll(' ', '-')
  }
  function go(p: Page, eventId = '') {
    const section =
      (p === 'Reports' &&
        (['service', 'engagement', 'retention', 'leadership', 'intelligence', 'compare'].includes(
          eventId,
        ) ||
          eventId.startsWith('service/'))) ||
      (p === 'Follow-up' &&
        ['reminders', 'overdue', 'escalated', 'completed', 'review', 'welcome'].includes(eventId))
        ? '/' + eventId
        : ''
    const dest = slug(p) + (p === 'Members' && eventId === 'visitors' ? '/visitors' : section)
    if (p === 'Organization' || p === 'Families')
      setGroup((current) => ({ id: eventId, version: current.version + 1 }))
    if (p === 'Attendance' && eventId) setSelectedEvent(eventId)
    setMenu(false)
    setPanel(null)
    setRoute(dest)
    location.hash = dest
    window.scrollTo(0, 0)
  }
  useEffect(() => {
    function navigate() {
      setRoute(location.hash.slice(1))
      setMenu(false)
      setPanel(null)
    }
    function keys(e: KeyboardEvent) {
      if (kioskEvent) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && user.role !== 'member') {
        e.preventDefault()
        setPanel((current) => current ?? { type: 'search' })
      }
      if (e.key === 'Escape') setMenu(false)
    }
    window.addEventListener('hashchange', navigate)
    window.addEventListener('keydown', keys)
    return () => {
      window.removeEventListener('hashchange', navigate)
      window.removeEventListener('keydown', keys)
    }
  }, [user.role, kioskEvent])
  useEffect(() => {
    if (page !== 'Messages') setAudience(undefined)
    if (page !== 'Organization' && page !== 'Families')
      setGroup((current) => (current.id ? { id: '', version: current.version } : current))
  }, [page])
  useEffect(() => {
    if (!toast) return
    const id = setTimeout(() => notify(''), 4000)
    return () => clearTimeout(id)
  }, [toast])
  const open = (p: Panel) => {
      setPanel(p)
      setMenu(false)
    },
    close = () => setPanel(null)
  const showBell = manageCare || user.role === 'care'
  const { escalations, reminders } = careNotifications(stats.open, today(), manageCare)
  const count =
    (data.correctionRequests?.length ?? 0) +
    escalations.length +
    reminders.length +
    (manageCare ? stats.alerts.length : 0)
  const syncLabel = !station.online
    ? 'Offline'
    : station.busy
      ? 'Syncing'
      : station.pending.length
        ? station.pending.length + ' pending'
        : station.error
          ? 'Sync issue'
          : 'All synced'
  return (
    <WorkspaceContext.Provider
      value={{
        data,
        stats,
        station,
        admin,
        manageCare,
        open,
        close,
        go,
        composeFor: admin
          ? (ids) => {
              if (!ids.length || ids.length > 1000) return
              setAudience([...new Set(ids)])
              go('Messages')
            }
          : undefined,
        church,
        notify,
        selectedEvent,
        setSelectedEvent,
      }}
    >
      <div
        style={
          { '--green': data.branding?.accent, '--pine': data.branding?.accent } as React.CSSProperties
        }
        className={'workspace' + (compact ? ' condensed' : '') + (menu ? ' menu-open' : '')}
      >
        {kioskEvent ? (
          <KioskSession key={kioskEvent.id} event={kioskEvent} onExit={() => switchKiosk('')} />
        ) : (
          <>
            {menu && (
              <button
                className="menu-overlay"
                onClick={() => setMenu(false)}
                aria-label="Close navigation"
              />
            )}
            <button
              className="workspace-skip"
              onClick={() => document.getElementById('main-content')?.focus()}
            >
              Skip to main content
            </button>
            <aside className="sidebar">
              <div className="sidebar-heading">
                <Brand />
                <button aria-label="Close menu" className="mobile-menu" onClick={() => setMenu(false)}>
                  <X />
                </button>
              </div>
              <nav aria-label="Main">
                <div className="nav-label">Workspace</div>
                {allowed.map((p) => {
                  const Icon = pages[p]
                  return (
                    <div key={p}>
                      {p === 'Reports' && <div className="nav-label more">Insights</div>}
                      <button
                        className="nav-item"
                        title={p}
                        aria-current={page === p ? 'page' : undefined}
                        onClick={() => go(p)}
                      >
                        <Icon />
                        <span>{p}</span>
                        {p === 'Activity log' && !!data.portalPending && (
                          <b aria-label={data.portalPending + ' member requests'}>
                            {data.portalPending}
                          </b>
                        )}
                        {p === 'Follow-up' && stats.open.length > 0 && <b>{stats.open.length}</b>}
                      </button>
                    </div>
                  )
                })}
              </nav>
              <div className="sidebar-spacer">
                <Chapel />
              </div>
              <button
                className="nav-item support"
                title="Help & support"
                onClick={() => open({ type: 'help' })}
              >
                <CircleHelp />
                <span>Help & support</span>
              </button>
              <button
                className="account"
                onClick={() => open({ type: 'account' })}
                aria-label="Account and sign out"
              >
                <Avatar name={user.name} />
                <span>
                  <strong>{user.name}</strong>
                  <small>{roles[user.role]}</small>
                </span>
                <ChevronRight size={16} />
              </button>
            </aside>
            <div className="workspace-main">
              <header className="topbar">
                <button
                  className="desktop-toggle"
                  aria-label="Toggle sidebar"
                  onClick={() => update({ compact: !compact })}
                >
                  <PanelLeft size={19} />
                </button>
                <button className="mobile-menu" aria-label="Open menu" onClick={() => setMenu(true)}>
                  <Menu size={22} />
                </button>
                <div className="org">
                  {data.branding?.logo ? (
                    <img className="brand-mark" src={data.branding.logo} alt="" />
                  ) : (
                    <Church />
                  )}
                  <span className="org-name" title={church}>
                    {church}
                  </span>
                  {data.demo && <span className="demo-label">Demo</span>}
                </div>
                <div className="top-actions">
                  {user.role !== 'member' && (
                    <button
                      className="global-search"
                      aria-label="Search workspace"
                      onClick={() => open({ type: 'search' })}
                    >
                      <Search size={17} />
                      <span>Search workspace…</span>
                      <kbd>⌘ K</kbd>
                    </button>
                  )}
                  <button
                    className={'connection ' + (!station.online ? 'offline' : '')}
                    aria-label={'Sync status · ' + syncLabel}
                    onClick={() => open({ type: 'sync' })}
                  >
                    {!station.online ? (
                      <CloudOff />
                    ) : station.busy ? (
                      <RefreshCw className="spin" />
                    ) : (
                      <CloudCheck />
                    )}
                    <span>{syncLabel}</span>
                  </button>
                  {showBell && (
                    <button
                      className="bell"
                      aria-label="Notifications"
                      onClick={() => open({ type: 'alerts' })}
                    >
                      <Bell />
                      {count > 0 && <i />}
                    </button>
                  )}
                </div>
              </header>
              {allowed.length > 1 && (
                <nav className="mobile-pages" aria-label="Quick navigation">
                  {(['Overview', 'Members', 'Attendance', 'Reports'] as Page[])
                    .filter((item) => allowed.includes(item))
                    .map((item) => {
                      const Icon = pages[item]
                      return (
                        <button
                          key={item}
                          aria-label={'Go to ' + item}
                          aria-current={item === page ? 'page' : undefined}
                          onClick={() => go(item)}
                        >
                          <Icon size={17} />
                          {item}
                        </button>
                      )
                    })}
                  <button aria-label="More pages" onClick={() => setMenu(true)}>
                    <Menu size={17} />
                    More
                  </button>
                </nav>
              )}
              <main className="content" id="main-content" tabIndex={-1}>
                {station.error && (
                  <p className="callout warning" role="alert">
                    {station.error}
                    <Button size="sm" variant="outline" onClick={station.reload}>
                      Retry
                    </Button>
                  </p>
                )}
                {station.conflicts.length > 0 && (
                  <div className="callout warning">
                    <span>
                      {station.conflicts.length} check-in{station.conflicts.length > 1 ? 's' : ''}{' '}
                      reconciled with duplicates or errors.
                    </span>
                    <Button size="sm" variant="outline" onClick={() => open({ type: 'sync' })}>
                      Review
                    </Button>
                  </div>
                )}
                {page === 'Organization' || page === 'Families' ? (
                  <Organization
                    key={page + group.version}
                    initialGroup={group.id}
                    families={page === 'Families'}
                  />
                ) : page === 'Calendar' ? (
                  <Celebrations />
                ) : page === 'Messages' && admin ? (
                  <Suspense fallback={<p role="status">Opening messages…</p>}>
                    <Messages initialIds={audience} onConsumed={() => setAudience(undefined)} />
                  </Suspense>
                ) : page === 'Administration' ? (
                  <Administration />
                ) : page === 'Overview' ? (
                  <Overview />
                ) : page === 'Members' ? (
                  <Directory
                    key={route}
                    memory={directoryFilters}
                    visitors={route.endsWith('/visitors')}
                  />
                ) : page === 'Attendance' ? (
                  <Attendance onKiosk={switchKiosk} />
                ) : page === 'Services' ? (
                  <Services />
                ) : page === 'Reports' ? (
                  <Reports section={route.split('/')[1]} serviceId={route.split('/')[2]} />
                ) : page === 'Activity log' ? (
                  <>
                    {admin && data.portalPending !== undefined && <RequestInbox />}
                    <AuditLog />
                  </>
                ) : page === 'Follow-up' ? (
                  <Care section={route.split('/')[1]} />
                ) : (
                  <MemberPortal />
                )}
                {data.demo && <footer>Demo workspace · Fictional records only</footer>}
              </main>
            </div>
            {panel && (
              <Suspense fallback={<div className="toast">Opening…</div>}>
                <Panels panel={panel} page={page} />
              </Suspense>
            )}
            {toast && (
              <div role="status" className="toast">
                <CheckCircle2 />
                {toast}
              </div>
            )}
          </>
        )}
      </div>
    </WorkspaceContext.Provider>
  )
}

function Panels({ panel: p, page }: { panel: Panel; page: Page }) {
  const { data, close, station, notify, stats, open } = useChurch()
  const [error, setError] = useState('')
  if (
    (p.type === 'task' && p.task && !data.tasks.some((task) => task.id === p.task?.id)) ||
    ((p.type === 'member' || p.type === 'card') && !stats.memberById.has(p.member.id))
  )
    return (
      <Dialog title="Record unavailable" onClose={close}>
        <p>This record is no longer available to your account.</p>
      </Dialog>
    )
  if (p.type === 'member')
    return (
      <Dialog title="Member profile" onClose={close}>
        <MemberProfile member={stats.memberById.get(p.member.id) ?? p.member} />
      </Dialog>
    )
  if (p.type === 'card') {
    const current = stats.memberById.get(p.member.id)!
    return <CardDialog key={current.qrHash} member={current} />
  }
  if (p.type === 'merge') return <MergeDialog member={p.member} />
  if (p.type === 'new' || p.type === 'edit' || p.type === 'visitor')
    return (
      <RegistrationDialog
        orgSettings={data.orgSettings}
        units={data.units}
        members={data.members}
        selfService={data.user.role === 'member'}
        initial={p.type === 'edit' ? p.member : undefined}
        visitor={p.type === 'visitor'}
        convertVisitor={p.type === 'edit' && p.convertVisitor}
        onClose={close}
        onSave={async (values) => {
          const record = await api<Member>(
            p.type === 'edit' ? 'members/' + p.member.id : 'members',
            p.type === 'edit' ? { ...values, profileVersion: p.member.profileVersion } : values,
            p.type === 'edit' ? 'PATCH' : 'POST',
          )
          await station.reload()
          notify(
            (p.type === 'edit' ? 'Profile updated' : 'Registration saved') +
              ' · ' +
              membershipId(record),
          )
        }}
      />
    )
  if (p.type === 'import')
    return (
      <ImportDialog
        orgSettings={data.orgSettings}
        members={data.members}
        onImport={(values) => api<Member>('members', values)}
        onClose={() => {
          close()
          void station.reload()
        }}
      />
    )
  if (p.type === 'task') return <TaskDialog {...p} />
  if (p.type === 'service') return <ServiceDialog service={p.service} />
  if (p.type === 'correction') return <CorrectionDialog {...p} />
  if (p.type === 'alerts')
    return (
      <Dialog title="Notifications" onClose={close}>
        <Alerts />
      </Dialog>
    )
  if (p.type === 'search') return <WorkspaceSearch />
  if (p.type === 'mfa') return <MfaDialog station={station} onClose={close} />
  if (p.type === 'password')
    return <ChangePasswordDialog required={false} onClose={close} station={station} />
  if (p.type === 'account')
    return (
      <Dialog title="Account" onClose={close}>
        <div className="stack">
          <h2>{data.user.name}</h2>
          <p>
            {roles[data.user.role]} · {data.user.unit || data.user.id}
          </p>
          <PreferencesForm />
          {data.demo && (
            <div className="callout">
              Local demonstration with fictional records. Use admin, attendance, pastor, care, leader or
              member with the password demo-church.
            </div>
          )}
          {!data.demo && station.online && (
            <Button variant="outline" onClick={() => open({ type: 'mfa' })}>
              <ShieldCheck />
              Security & recovery
            </Button>
          )}
          {!data.demo && station.online && (
            <Button variant="outline" onClick={() => open({ type: 'password' })}>
              <KeyRound />
              Change password
            </Button>
          )}
          {!!station.pending.length && (
            <p>Pending check-ins will stay encrypted until you sign back in with this account.</p>
          )}
          {error && <p role="alert">{error}</p>}
          <Button variant="outline" onClick={() => station.logout().catch((e) => setError(message(e)))}>
            <LogOut />
            Sign out
          </Button>
        </div>
      </Dialog>
    )
  if (p.type === 'sync') {
    const displayId = (id: string) => stats.memberById.get(id)?.publicId ?? id
    return (
      <Dialog title="Sync status" onClose={close}>
        <div className="stack">
          <h2>
            {station.online ? 'Connected' : 'Offline'} · {station.pending.length} pending
          </h2>
          {station.canScan && (
            <p>
              {station.shellReady
                ? 'Ready for offline check-in and reload.'
                : 'Keep this tab open. Offline reload requires an active service worker in the built app.'}
            </p>
          )}
          {station.pending.map((r) => (
            <div className="mini-line" key={r.id}>
              {displayId(r.memberId)}
              <small>
                {stats.eventById.get(r.eventId)?.name} · {r.method}
              </small>
            </div>
          ))}
          {station.conflicts.map((r) => (
            <p key={r.id} className="callout warning">
              {r.record
                ? displayId(r.record.memberId) +
                  ' · ' +
                  (stats.eventById.get(r.record.eventId)?.name || r.record.eventId)
                : r.id.slice(0, 8)}{' '}
              · {r.reason || 'Already checked in at another station. One attendance record retained.'}
            </p>
          ))}
          {station.conflicts.length > 0 && (
            <Button variant="outline" onClick={station.clearConflicts}>
              Dismiss reviewed results
            </Button>
          )}
          <Button disabled={station.busy} onClick={() => void station.sync(true)}>
            <RefreshCw />
            Sync now
          </Button>
        </div>
      </Dialog>
    )
  }
  return (
    <Dialog title="Help & support" onClose={close}>
      <div className="stack">
        <CurrentPageHelp page={page} />
        {['admin', 'system', 'attendance'].includes(data.user.role) && (
          <>
            <h3>Prepare the desk</h3>
            <p>
              Sign in online. Open sync status and check for offline readiness. Choose today’s service
              under Attendance. All dates and times use Lagos time.
            </p>
            <h3>Record a visit</h3>
            <p>
              Start the camera, scan a card with a connected reader, or use manual check-in. Confirm the
              name and service. Each person can attend multiple services per day.
            </p>
            <h3>After an outage</h3>
            <p>
              Keep this tab open until all pending check-ins sync. Sign back in as the same officer after
              expiry. Review any conflicts before clearing browser storage.
            </p>
            <h3>Correct an error</h3>
            <p>
              Open attendance history. Choose Correct on an existing row or add a missing check-in. Your
              administrator can review requests in the activity log.
            </p>
          </>
        )}
      </div>
    </Dialog>
  )
}
