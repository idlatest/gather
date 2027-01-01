import { useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, Building2, LockKeyhole, ShieldCheck } from 'lucide-react'
import type { Workspace } from '../../../shared/types'
import { validUsername, usernameHint } from './roles'
import { Brand, Chapel } from '../../components/Brand'
import { Button } from '../../components/ui/button'
import { api, ApiError, message } from '../../lib/api'
import type { Station } from '../../lib/use-station'
import { confirmedPassword, NewPassword, PasswordField } from './PasswordField'
import { MfaCode } from './MfaCode'
import { MemberAccess, AccessForm, type AccessMode } from '../portal/Access'

type Props = { station: Station; workspace: Workspace; onRefresh: () => Promise<void> }

export function SignIn({ station, workspace, onRefresh }: Props) {
  const setup = !workspace.configured
  const [hash, setHash] = useState(() => (typeof window === 'undefined' ? '' : window.location.hash))
  useEffect(() => {
    const onHash = () => setHash(window.location.hash)
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  const member = !setup && workspace.mode !== 'demo' && hash === '#member'
  const [access, setAccess] = useState<AccessMode>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [reset, setReset] = useState(false)
  const [secondStep, setSecondStep] = useState(false)
  const [notice, setNotice] = useState('')
  const [setupCode, setSetupCode] = useState(() =>
    setup && typeof window !== 'undefined'
      ? (new URLSearchParams(window.location.hash.slice(1)).get('setup') ?? '')
      : '',
  )
  function changeScreen(recovery: boolean) {
    setReset(recovery)
    setSecondStep(false)
    setNotice('')
    setError('')
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const values = new FormData(form)
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const username = String(values.get('username') ?? '')
        .trim()
        .toLowerCase()
      if (setup) {
        if (!validUsername(username)) throw new Error(usernameHint)
        await api('setup', {
          churchName: String(values.get('churchName')).trim(),
          id: username,
          name: String(values.get('name')).trim(),
          setupCode: String(values.get('setupCode')).trim(),
          password: confirmedPassword(values),
        })
        if (new URLSearchParams(window.location.hash.slice(1)).has('setup'))
          window.history.replaceState(
            window.history.state,
            '',
            window.location.pathname + window.location.search,
          )
      } else if (reset) {
        await api('recover', {
          username,
          recoveryCode: values.get('recoveryCode'),
          password: confirmedPassword(values),
          code: secondStep ? values.get('code') : undefined,
        })
        form.reset()
        changeScreen(false)
        setNotice('Password updated. Sign in with your new password. Use a fresh code if prompted.')
        return
      } else {
        await api('login', {
          username,
          password: values.get('password'),
          code: secondStep ? values.get('code') : undefined,
          lostAuthenticator: values.has('lostAuthenticator') || undefined,
        })
      }
      form.reset()
      await onRefresh()
    } catch (e) {
      if (!setup && e instanceof ApiError && e.status === 428) {
        setSecondStep(true)
        if (reset) setError(message(e))
        return
      }
      if (setup && e instanceof ApiError && e.status === 403) {
        setSetupCode('')
        const code = form.elements.namedItem('setupCode')
        if (code instanceof HTMLInputElement) {
          code.value = ''
          code.focus()
        }
      }
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className="gather-entry">
      <div className={'gather-entry-card' + (setup ? ' gather-entry-setup' : '')}>
        <div className="gather-entry-intro">
          <Brand />
          <div className="gather-entry-message">
            <span className="gather-entry-kicker">
              {setup
                ? 'Church administration'
                : workspace.mode === 'demo'
                  ? 'Demo workspace'
                  : member
                    ? 'Member portal'
                    : 'Church workspace'}
            </span>
            <h2>{setup ? 'Your church register' : workspace.churchName}</h2>
            <p>
              {setup
                ? 'Add members, record attendance and give each team member their own account.'
                : member
                  ? 'Your personal profile, digital card and attendance history.'
                  : 'Membership, attendance and follow-up in one place.'}
            </p>
          </div>
          <Chapel />
        </div>
        {member && access ? (
          <AccessForm
            mode={access}
            back={(message) => {
              setAccess(undefined)
              setError('')
              setNotice(message ?? '')
            }}
          />
        ) : (
          <form className="gather-form gather-entry-form" onSubmit={submit} aria-busy={busy}>
            <div>
              <h1>
                {setup
                  ? 'Set up your church'
                  : reset
                    ? 'Reset password'
                    : member
                      ? 'Member sign in'
                      : 'Sign in'}
              </h1>
              <p>
                {setup ? (
                  'Create the first system administrator account for an empty church register.'
                ) : workspace.mode === 'demo' ? (
                  'Use a demo account with fictional records.'
                ) : reset ? (
                  'Use an unused recovery code saved from your account. If two-step verification is on, you will also need your authenticator or another code at sign-in.'
                ) : secondStep ? (
                  'Enter a new code from your authenticator app to finish signing in.'
                ) : (
                  <>
                    Use your account for <strong>{workspace.churchName}</strong>.
                  </>
                )}
              </p>
            </div>
            {notice && (
              <p role="status" className="callout">
                {notice}
              </p>
            )}
            {setup && (
              <label>
                Church name
                <input name="churchName" required autoComplete="organization" maxLength={120} />
              </label>
            )}
            <div className={setup ? 'gather-form-pair' : 'gather-field'}>
              {setup && (
                <label>
                  Your full name
                  <input name="name" autoComplete="name" required maxLength={120} />
                </label>
              )}
              <label>
                {member ? 'Membership number or assigned username' : 'Username'}
                <input
                  name="username"
                  required
                  onChange={() => setSecondStep(false)}
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={120}
                />
              </label>
            </div>
            {setup ? (
              <>
                <div className="gather-form-pair">
                  <NewPassword label="Password" />
                </div>
                <div className="gather-field">
                  <label>
                    Setup code
                    <input
                      name="setupCode"
                      type="password"
                      required
                      defaultValue={setupCode}
                      autoComplete="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      aria-describedby="setup-code-hint"
                    />
                  </label>
                  <small id="setup-code-hint">
                    {setupCode
                      ? 'The code from your setup link is filled in.'
                      : workspace.mode === 'local'
                        ? 'Use the latest setup link or code from the Terminal window running Gather.'
                        : 'Ask your deployment administrator for the setup code.'}
                  </small>
                </div>
              </>
            ) : reset ? (
              <>
                <MfaCode mode="recovery" />
                {secondStep && <MfaCode mode="authenticator" />}
                <NewPassword />
              </>
            ) : (
              <>
                <PasswordField current name="password" label="Password" />
                {secondStep && <MfaCode mode="either" login />}
              </>
            )}
            {(error || station.error) && <p role="alert">{error || station.error}</p>}
            {station.online ? (
              <Button disabled={busy}>
                {busy
                  ? 'Please wait…'
                  : setup
                    ? 'Create workspace'
                    : reset
                      ? 'Reset password'
                      : 'Sign in'}
                <ArrowRight />
              </Button>
            ) : (
              <Button type="button" variant="outline" onClick={onRefresh}>
                Retry connection
              </Button>
            )}
            {!setup && workspace.mode !== 'demo' && (
              <Button type="button" disabled={busy} variant="link" onClick={() => changeScreen(!reset)}>
                {reset ? 'Back to sign in' : 'Forgot password?'}
              </Button>
            )}
            {!setup &&
              !reset &&
              !secondStep &&
              !busy &&
              workspace.mode !== 'demo' &&
              (member ? (
                <MemberAccess onChoose={setAccess} />
              ) : (
                <a className="portal-link" href="/member">
                  Member sign in and registration
                </a>
              ))}
            <small className="gather-entry-help">
              {setup ? (
                <>
                  <ShieldCheck size={16} />
                  Your administrator can manage access to all church records.
                </>
              ) : workspace.mode === 'demo' ? (
                <>
                  <Building2 size={16} />
                  Try admin with the password demo-church.
                </>
              ) : (
                <>
                  <LockKeyhole size={15} />
                  {reset
                    ? 'No recovery code? Ask your system administrator for a password reset.'
                    : 'Only enter your credentials on your church’s trusted Gather site.'}
                </>
              )}
            </small>
          </form>
        )}
      </div>
    </main>
  )
}
