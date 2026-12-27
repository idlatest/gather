import { isEnabled, unitNames } from '../../../shared/organization'
import { departed } from '../../../shared/types'
import { useState, type FormEvent } from 'react'
import { KeyRound, UserRoundCheck, UserRoundX } from 'lucide-react'
import type { Account, Member, Role } from '../../../shared/types'
import { Button, Dialog, SearchBox, useChurch } from '../../components/common'
import { fullName, memberMatches, membershipId } from '../../lib/analytics'
import { api, message } from '../../lib/api'
import { confirmedPassword, NewPassword } from './PasswordField'
import { access, roleLabels, usernameHint, validUsername } from './roles'

function MemberPicker({
  members,
  accounts,
  initial,
  selected,
  select,
}: {
  members: Member[]
  accounts: Account[]
  initial?: Account
  selected: string
  select: (id: string) => void
}) {
  const [query, setQuery] = useState('')
  const assigned = new Set(
    accounts.flatMap((a) => (!a.disabled && a.id !== initial?.id && a.memberId ? [a.memberId] : [])),
  )
  const candidates = members.filter((m) => m.status !== 'Visitor' && !departed(m) && !assigned.has(m.id))
  const person = candidates.find((m) => m.id === selected)
  const results = candidates.filter((m) => memberMatches(m, query)).slice(0, 8)
  return (
    <div className="gather-field">
      <strong>Linked member</strong>
      {person ? (
        <div className="gather-member-choice">
          <span>
            {fullName(person)}
            <small>{membershipId(person)}</small>
          </span>
          <Button type="button" variant="outline" size="sm" onClick={() => select('')}>
            Change member
          </Button>
        </div>
      ) : (
        <>
          <SearchBox
            value={query}
            onChange={setQuery}
            placeholder="Search eligible members by name or ID"
          />
          <div className="gather-picker">
            {results.map((m) => (
              <button key={m.id} type="button" onClick={() => select(m.id)}>
                {fullName(m)} <small>{membershipId(m)}</small>
              </button>
            ))}
            {!results.length && (
              <small>No eligible member found. Check the directory and existing accounts.</small>
            )}
          </div>
          {results.length > 0 && (
            <small>Choose the correct ID. This account will have access to that person’s profile.</small>
          )}
        </>
      )}
    </div>
  )
}

export function AccountDialog({
  initial,
  accounts,
  onClose,
  onSaved,
}: {
  initial?: Account
  accounts: Account[]
  onClose: () => void
  onSaved: (notice: string) => Promise<void>
}) {
  const { data } = useChurch()
  const [mode, setMode] = useState<'edit' | 'reset' | 'status'>('edit')
  const [role, setRole] = useState<Role | ''>(initial?.role ?? '')
  const [unit, setUnit] = useState(initial?.unit ?? '')
  const [selected, select] = useState(initial?.memberId ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const self = initial?.id === data.user.id
  const allowLeader =
    isEnabled(data.orgSettings, 'department') || isEnabled(data.orgSettings, 'fellowship')
  const units = [
    ...new Set(
      data.members
        .filter((m) => !departed(m) && m.status !== 'Visitor')
        .flatMap((m) => [...unitNames(m, 'department'), ...unitNames(m, 'fellowship')]),
    ),
  ].sort()
  const subject = initial ? initial.name + ' (' + initial.id + ')' : ''
  const statusLabel = initial?.disabled ? 'Enable account' : 'Disable account'
  const outstanding =
    initial?.role === 'care'
      ? data.tasks.filter((t) => t.officer === initial.id && t.status !== 'Completed').length
      : 0
  function edit(next: typeof mode) {
    setMode(next)
    setError('')
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const values = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      const path = initial ? 'accounts/' + encodeURIComponent(initial.id) : 'accounts'
      let body: Record<string, unknown>
      let notice: string
      if (initial && mode === 'status') {
        body = { disabled: !initial.disabled }
        notice = initial.disabled ? 'Account enabled.' : 'Account disabled.'
      } else if (initial && mode === 'reset') {
        body = { password: confirmedPassword(values) }
        notice = 'Password reset. The account holder must change it at sign-in.'
      } else {
        const name = String(values.get('name') ?? '').trim()
        if (!name) throw new Error('Enter a full name.')
        body = { name }
        if (!self) {
          if (!role) throw new Error('Choose a role.')
          body.role = role
          if (role === 'leader') {
            if (!unit || !units.includes(unit))
              throw new Error('Choose a current department or fellowship.')
            body.unit = unit
          }
          if (role === 'member') {
            if (
              !selected ||
              !data.members.some((m) => m.id === selected && !departed(m) && m.status !== 'Visitor') ||
              accounts.some((a) => a.id !== initial?.id && !a.disabled && a.memberId === selected)
            )
              throw new Error('Choose an eligible member to link to this account.')
            body.memberId = selected
          }
        }
        if (!initial) {
          const id = String(values.get('id') ?? '')
            .trim()
            .toLowerCase()
          if (!validUsername(id)) throw new Error(usernameHint)
          body.id = id
          body.password = confirmedPassword(values)
        }
        notice = initial
          ? 'Account updated.'
          : 'Account created. Share the temporary password privately.'
      }
      await api(path, body, initial ? 'PATCH' : 'POST')
      await onSaved(notice)
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      title={
        !initial
          ? 'Add account'
          : mode === 'reset'
            ? 'Reset password'
            : mode === 'status'
              ? statusLabel
              : 'Edit account'
      }
      onClose={() => {
        if (!busy) onClose()
      }}
    >
      <form className="gather-form" key={mode} onSubmit={save} aria-busy={busy}>
        {mode === 'status' && initial ? (
          <>
            <p>
              {initial.disabled ? 'Restore access for ' : 'Disable access for '}
              <strong>{subject}</strong>?
            </p>
            <p>
              {initial.disabled
                ? 'The existing role and permissions will apply again.'
                : 'Online sessions will stop working. A disconnected check-in device can retain its restricted roster until session expiry.'}
            </p>
            {!!outstanding && !initial.disabled && (
              <p className="callout warning">
                Reassign {outstanding} open follow-up{outstanding === 1 ? '' : 's'} in the follow-up
                queue.
              </p>
            )}
          </>
        ) : mode === 'reset' ? (
          <>
            <p>
              Set a temporary password for <strong>{subject}</strong>. The user must change it at their
              next sign-in.
            </p>
            <NewPassword label="Temporary password" />
          </>
        ) : (
          <>
            {initial && (
              <div className="gather-account-summary">
                <span>{initial.id}</span>
                <span className={'badge ' + (initial.disabled ? 'grey' : 'green')}>
                  {initial.disabled ? 'Disabled' : 'Active'}
                </span>
              </div>
            )}
            <label>
              Full name
              <input
                name="name"
                required
                maxLength={120}
                defaultValue={initial?.name}
                autoComplete="off"
              />
            </label>
            {!initial && (
              <label>
                Username
                <input
                  name="id"
                  required
                  maxLength={120}
                  autoCapitalize="none"
                  spellCheck={false}
                  autoComplete="off"
                />
              </label>
            )}
            {self ? (
              <p>
                Use the account menu to change your own password. Another system administrator can change
                your role.
              </p>
            ) : (
              <>
                <label>
                  Role
                  <select required value={role} onChange={(e) => setRole(e.target.value as Role | '')}>
                    <option value="">Choose a role</option>
                    {Object.entries(roleLabels)
                      .filter(([id]) => id !== 'leader' || allowLeader || initial?.role === 'leader')
                      .map(([id, label]) => (
                        <option key={id} value={id}>
                          {label}
                        </option>
                      ))}
                  </select>
                </label>
                {role && <small>{access[role]}</small>}
                {role === 'leader' && (
                  <>
                    <label>
                      Department or fellowship
                      <select required value={unit} onChange={(e) => setUnit(e.target.value)}>
                        <option value="">Choose a unit</option>
                        {units.map((u) => (
                          <option key={u} value={u}>
                            {u}
                          </option>
                        ))}
                      </select>
                    </label>
                    {!units.length && (
                      <small>Add a department or fellowship to a member’s profile first.</small>
                    )}
                  </>
                )}
                {role === 'member' && (
                  <MemberPicker
                    members={data.members}
                    accounts={accounts}
                    initial={initial}
                    selected={selected}
                    select={select}
                  />
                )}
                {initial && initial.role === 'care' && role !== 'care' && !!outstanding && (
                  <p className="callout warning">
                    Reassign {outstanding} open follow-up{outstanding === 1 ? '' : 's'} after changing
                    this role.
                  </p>
                )}
              </>
            )}
            {!initial && (
              <>
                <NewPassword label="Temporary password" />
                <small>
                  Give the temporary password directly to the account holder. They must change it at
                  sign-in.
                </small>
              </>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="gather-form-actions">
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => (mode === 'edit' ? onClose() : edit('edit'))}
          >
            {mode === 'edit' ? 'Cancel' : 'Back'}
          </Button>
          <Button
            variant={mode === 'status' && !initial?.disabled ? 'destructive' : 'default'}
            disabled={busy}
          >
            {busy
              ? 'Saving…'
              : mode === 'status'
                ? statusLabel
                : mode === 'reset'
                  ? 'Reset password'
                  : initial
                    ? 'Save changes'
                    : 'Create account'}
          </Button>
        </div>
        {initial && !self && mode === 'edit' && (
          <div className="gather-account-tools">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => edit('reset')}
            >
              <KeyRound />
              Reset password
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => edit('status')}
            >
              {initial.disabled ? <UserRoundCheck /> : <UserRoundX />}
              {statusLabel}
            </Button>
          </div>
        )}
      </form>
    </Dialog>
  )
}
