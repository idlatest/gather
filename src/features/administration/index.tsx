import { useEffect, useState, type FormEvent } from 'react'
import { Building2, Database, Pencil, UserPlus } from 'lucide-react'
import type { Account } from '../../../shared/types'
import {
  Avatar,
  Button,
  Empty,
  PageTitle,
  Paginated,
  SearchBox,
  useChurch,
} from '../../components/common'
import { api, message } from '../../lib/api'
import { Security } from './Security'
import { OrganizationSettings } from './OrganizationSettings'
import { AccountDialog } from './AccountDialog'
import { roleLabels } from './roles'
import { BrandingEditor } from '../branding/BrandingEditor'
export { SignIn } from './SignIn'
export { ChangePasswordDialog } from './ChangePasswordDialog'

function ChurchSettings() {
  const { church, station, notify, data } = useChurch()
  const [name, setName] = useState(church)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function rename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !name.trim()) return
    setBusy(true)
    setError('')
    try {
      await api('workspace', { churchName: name.trim() }, 'PATCH')
      await station.reload()
      notify('Church name updated.')
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="surface padded gather-settings">
      <form className="gather-form" onSubmit={rename} aria-busy={busy}>
        <h2>
          <Building2 size={19} />
          Church details
        </h2>
        <div className="gather-settings-row">
          <label>
            Church name
            <input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <Button disabled={busy || !name.trim() || name.trim() === church} variant="outline">
            {busy ? 'Saving…' : 'Save name'}
          </Button>
        </div>
        {error && <p role="alert">{error}</p>}
        <small>Shown at sign-in, in the workspace and on membership cards.</small>
      </form>
      <div className="gather-storage">
        <h2>
          <Database size={18} />
          {data.workspace?.mode === 'local' ? 'Local storage' : 'Server storage'}
        </h2>
        <p>
          {data.workspace?.mode === 'local' ? (
            <>
              After all scans sync, run <code>npm run backup -- ~/church.gather</code> from the project
              folder in Terminal. Use a new filename each time. Keep the encrypted archive on a separate
              device.
            </>
          ) : (
            'Keep a current backup of the church database and the separate QR issuing key. Test recovery regularly.'
          )}
        </p>
      </div>
    </section>
  )
}

function Accounts() {
  const { data, stats, station, notify } = useChurch()
  const linkedId = (id?: string) => (id ? (stats.memberById.get(id)?.publicId ?? id) : undefined)
  const [accounts, setAccounts] = useState<Account[] | null>(null)
  const [revision, refresh] = useState(0)
  const [error, setError] = useState('')
  const [dialog, setDialog] = useState<Account | 'new' | null>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('')
  useEffect(() => {
    let active = true
    setError('')
    api<Account[]>('accounts')
      .then((rows) => {
        if (active) setAccounts(rows)
      })
      .catch((e) => {
        if (active) setError(message(e))
      })
    return () => {
      active = false
    }
  }, [revision])
  const group =
    accounts?.filter((account) => {
      if ((filter === 'enabled' && account.disabled) || (filter === 'disabled' && !account.disabled))
        return false
      const search = [
        account.name,
        account.id,
        roleLabels[account.role],
        account.unit,
        account.memberId,
        linkedId(account.memberId),
      ]
        .join(' ')
        .toLowerCase()
      return search.includes(query.trim().toLowerCase())
    }) ?? []
  async function saved(notice: string) {
    setDialog(null)
    setAccounts(null)
    refresh((n) => n + 1)
    notify(notice)
    await station.reload()
  }
  return (
    <>
      <PageTitle title="Administration" subtitle="Manage church settings and access to member records.">
        <Button disabled={!accounts} onClick={() => setDialog('new')}>
          <UserPlus />
          Add account
        </Button>
      </PageTitle>
      <ChurchSettings key={data.workspace?.churchName} />
      <OrganizationSettings key={data.orgSettings?.version} />
      <BrandingEditor />
      <Security />
      <section className="surface gather-accounts">
        <div className="toolbar">
          <h2>Accounts{accounts && <span>{accounts.length}</span>}</h2>
          <SearchBox value={query} onChange={setQuery} placeholder="Search accounts…" />
          <select
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            aria-label="Account status"
          >
            <option value="">All accounts</option>
            <option value="enabled">Enabled</option>
            <option value="disabled">Disabled</option>
          </select>
        </div>
        {error ? (
          <div className="gather-load-error">
            <p role="alert">{error}</p>
            <Button variant="outline" onClick={() => refresh((n) => n + 1)}>
              Retry
            </Button>
          </div>
        ) : !accounts ? (
          <Empty>Loading accounts…</Empty>
        ) : (
          <Paginated
            key={query + filter}
            items={group}
            empty="No accounts match these filters."
            render={(rows) => (
              <ul>
                {rows.map((account) => (
                  <li className="gather-account-row" key={account.id}>
                    <div className="gather-account-name">
                      <Avatar name={account.name} />
                      <div>
                        <strong>{account.name}</strong>
                        {account.id === data.user.id && <span> · You</span>}
                        <small>{account.id}</small>
                      </div>
                    </div>
                    <div className="gather-account-role">
                      {roleLabels[account.role]}
                      {(account.unit || account.memberId) && (
                        <small>{account.unit || linkedId(account.memberId)}</small>
                      )}
                    </div>
                    <span
                      className={
                        'badge ' +
                        (account.disabled ? 'grey' : account.mustChangePassword ? 'amber' : 'green')
                      }
                    >
                      {account.disabled
                        ? 'Disabled'
                        : account.mustChangePassword
                          ? 'Password change due'
                          : 'Active'}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={'Edit account for ' + account.id}
                      onClick={() => setDialog(account)}
                    >
                      <Pencil />
                      Edit
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          />
        )}
      </section>
      {dialog && accounts && (
        <AccountDialog
          initial={dialog === 'new' ? undefined : dialog}
          accounts={accounts}
          onClose={() => setDialog(null)}
          onSaved={saved}
        />
      )}
    </>
  )
}

export function Administration() {
  const { data, station } = useChurch()
  if (data.user.role !== 'system' || data.demo || !station.online)
    return (
      <Empty>
        Account management requires an online system administrator session in your church workspace.
      </Empty>
    )
  return <Accounts />
}
