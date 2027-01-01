import { useEffect, useState, type FormEvent } from 'react'
import { ChevronDown, MonitorSmartphone, RefreshCw, ShieldCheck } from 'lucide-react'
import {
  limitations,
  recoveryChecks,
  type ActiveSession,
  type Limitation,
  type SecurityOverview,
} from '../../../shared/governance'
import { Button, Paginated, SearchBox, useChurch } from '../../components/common'
import { api, message } from '../../lib/api'
import { displayDate, today } from '../../lib/analytics'
import { roleLabels } from './roles'

type SectionProps = { info: SecurityOverview; refresh: () => void }

function Access({ info, refresh }: SectionProps) {
  const { notify, station } = useChurch()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { policy } = info
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      await api(
        'security/policy',
        {
          version: policy.version,
          restricted: fields.getAll('restricted'),
          reviewDays: Number(fields.get('reviewDays')),
          auditDays: Number(fields.get('auditDays')),
        },
        'PATCH',
      )
      notify('Access and retention settings saved.')
      await station.reload()
      refresh()
    } catch (error) {
      setError(message(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={save} className="security-form">
      <div className="security-metrics">
        <span>
          <strong>
            {info.mfa} / {info.accounts}
          </strong>
          Accounts with two-step verification
        </span>
        <span>
          <strong>{info.systemMissingMfa}</strong>System administrators without it
        </span>
        <span>
          <strong>
            {info.minors} / {info.ageUnknown}
          </strong>
          Under 18 / age unknown
        </span>
      </div>
      <fieldset disabled={busy}>
        <legend>Restrict access</legend>
        <p>
          Checked options narrow existing role permissions. Changes take effect on the next server
          request. Refresh connected devices after saving.
        </p>
        <div className="security-fields">
          {(Object.keys(limitations) as Limitation[]).map((key) => (
            <label key={key} className="security-check">
              <input
                type="checkbox"
                name="restricted"
                value={key}
                defaultChecked={policy.restricted.includes(key)}
              />
              {limitations[key]}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset disabled={busy}>
        <legend>Storage and retention review</legend>
        <p>
          {(info.databaseBytes / 1048576).toFixed(1)} MB database · {info.members.toLocaleString()}{' '}
          profiles · {info.photos.toLocaleString()} photos · {info.audit.toLocaleString()} audit entries
        </p>
        <div className="security-fields">
          <label>
            Review pending requests after (days)
            <input
              name="reviewDays"
              type="number"
              required
              min={1}
              max={3650}
              defaultValue={policy.reviewDays}
            />
            <small>{info.pendingReview} due under the saved policy</small>
          </label>
          <label>
            Review audit records after (days)
            <input
              name="auditDays"
              type="number"
              required
              min={1}
              max={3650}
              defaultValue={policy.auditDays}
            />
            <small>{info.auditReview} due under the saved policy</small>
          </label>
        </div>
        <p>
          Use Activity log to review member requests. These reminders do not erase records or backups.
        </p>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <Button disabled={busy}>{busy ? 'Saving…' : 'Save access and retention'}</Button>
    </form>
  )
}

const labels = { backup: 'Backup verification', restore: 'Isolated restore test' }
function Recovery({ info, refresh }: SectionProps) {
  const { notify } = useChurch()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function record(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      await api('security/checks', {
        kind: fields.get('kind'),
        checkedOn: fields.get('checkedOn'),
        reference: fields.get('reference'),
        passed: fields.get('result') === 'pass',
        confirmed: fields.has('confirmed'),
      })
      notify('Recovery check recorded.')
      refresh()
    } catch (error) {
      setError(message(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="security-form" onSubmit={record}>
      <div className="security-fields">
        {recoveryChecks.map((kind) => {
          const check = info.checks.find((item) => item.kind === kind)
          return (
            <div key={kind} className="security-result">
              <strong>{labels[kind]}</strong>
              {check ? (
                <>
                  <p className={!check.passed ? 'security-failed' : ''}>
                    {check.passed ? 'Passed' : 'Failed'} · {displayDate(check.checkedOn, true)}
                  </p>
                  <small>
                    {check.reference} · Recorded by {check.by}
                  </small>
                </>
              ) : (
                <p>No result recorded</p>
              )}
            </div>
          )
        })}
      </div>
      <fieldset disabled={busy}>
        <legend>Record a manual check</legend>
        <p>
          Verify the backup job and archive separately. Test recovery in an isolated environment with
          delivery disabled. These results are entered by administrators. Gather cannot check your
          storage provider here.
        </p>
        <div className="security-fields">
          <label>
            Check type
            <select name="kind">
              {recoveryChecks.map((kind) => (
                <option key={kind} value={kind}>
                  {labels[kind]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Check date
            <input
              type="date"
              name="checkedOn"
              required
              min="2000-01-01"
              max={today()}
              defaultValue={today()}
            />
          </label>
          <label>
            Run or ticket ID
            <input
              name="reference"
              placeholder="DR-123"
              required
              minLength={3}
              maxLength={80}
              autoComplete="off"
            />
            <small>Exclude secrets, links and names.</small>
          </label>
          <label>
            Result
            <select name="result" defaultValue="" required>
              <option value="" disabled>
                Choose result
              </option>
              <option value="pass">Passed</option>
              <option value="fail">Failed</option>
            </select>
          </label>
        </div>
        <label className="security-check">
          <input type="checkbox" name="confirmed" required />I reviewed the evidence for this result.
        </label>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <Button disabled={busy}>{busy ? 'Recording…' : 'Record check'}</Button>
    </form>
  )
}

const timestamp = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Africa/Lagos',
})
function Sessions() {
  const { notify } = useChurch()
  const [rows, setRows] = useState<ActiveSession[]>()
  const [error, setError] = useState('')
  const [selected, setSelected] = useState('')
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let active = true
    api<ActiveSession[]>('security/sessions')
      .then((data) => {
        if (active) setRows(data)
      })
      .catch((error) => {
        if (active) setError(message(error))
      })
    return () => {
      active = false
    }
  }, [])
  async function revoke(id: string) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await api('security/sessions/' + id + '/revoke', {})
      setRows((items) => items?.filter((row) => row.id !== id))
      setSelected('')
      notify('Session ended. New server requests will require sign-in.')
    } catch (error) {
      setError(message(error))
    } finally {
      setBusy(false)
    }
  }
  const filtered = rows?.filter((row) =>
    [row.accountId, row.name, row.device, roleLabels[row.role]]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  )
  return (
    <div className="security-form">
      <div className="security-heading">
        <h3>
          <MonitorSmartphone size={18} /> Active sessions{rows && ' (' + rows.length + ')'}
        </h3>
        <SearchBox value={query} onChange={setQuery} placeholder="Find signed-in accounts…" />
      </div>
      <p>
        Approximate browser details · Times in WAT. Ending a session blocks further online access.
        Offline copies can remain on a device until it reconnects.
      </p>
      {error && <p role="alert">{error}</p>}
      {!filtered ? (
        !error && <p role="status">Loading sessions…</p>
      ) : (
        <Paginated
          items={filtered}
          key={query}
          limit={8}
          empty="No sessions match."
          render={(slice) => (
            <div>
              {slice.map((row) => (
                <div key={row.id} className="security-session">
                  <div>
                    <strong>{row.name}</strong> · {row.accountId}
                    <small>
                      {roleLabels[row.role]} · {row.device || 'Browser'}
                    </small>
                    <small>
                      {row.issuedAt ? 'Signed in ' + timestamp.format(row.issuedAt) + ' · ' : ''}Expires{' '}
                      {timestamp.format(row.expiresAt)}
                    </small>
                  </div>
                  {row.current ? (
                    <strong>This session</strong>
                  ) : selected === row.id ? (
                    <div className="security-choice">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => setSelected('')}
                      >
                        Cancel
                      </Button>
                      <Button size="sm" disabled={busy} onClick={() => revoke(row.id)}>
                        Confirm sign out
                      </Button>
                    </div>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => setSelected(row.id)}
                    >
                      End session
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        />
      )}
    </div>
  )
}

const panels = ['Access & storage', 'Sessions', 'Recovery'] as const
function SecurityPanel() {
  const [panel, setPanel] = useState<(typeof panels)[number]>(panels[0])
  const [info, setInfo] = useState<SecurityOverview>()
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const refresh = () => setVersion((n) => n + 1)
  useEffect(() => {
    let active = true
    setError('')
    setInfo(undefined)
    if (panel === 'Sessions') return
    api<SecurityOverview>('security')
      .then((info) => {
        if (active) setInfo(info)
      })
      .catch((error) => {
        if (active) setError(message(error))
      })
    return () => {
      active = false
    }
  }, [version, panel])
  return (
    <div className="security-form">
      <div className="security-heading">
        <div className="security-choice" role="group" aria-label="Security controls">
          {panels.map((label) => (
            <Button
              size="sm"
              key={label}
              aria-pressed={panel === label}
              variant={panel === label ? 'default' : 'outline'}
              onClick={() => setPanel(label)}
            >
              {label}
            </Button>
          ))}
        </div>
        <Button variant="ghost" size="sm" onClick={refresh}>
          <RefreshCw />
          Refresh security
        </Button>
      </div>
      {panel === 'Sessions' ? (
        <Sessions key={version} />
      ) : error ? (
        <p role="alert">{error}</p>
      ) : !info ? (
        <p role="status">Loading security overview…</p>
      ) : panel === 'Recovery' ? (
        <Recovery info={info} refresh={refresh} />
      ) : (
        <Access info={info} refresh={refresh} />
      )}
    </div>
  )
}

export function Security() {
  const [open, setOpen] = useState(false)
  return (
    <section className="surface padded security-section">
      <button className="security-opener" onClick={() => setOpen(!open)} aria-expanded={open}>
        <ShieldCheck size={19} />
        <span>
          Security &amp; recovery
          <small>Access restrictions, active sessions, storage and backup checks</small>
        </span>
        <ChevronDown size={18} />
      </button>
      {open && <SecurityPanel />}
    </section>
  )
}
