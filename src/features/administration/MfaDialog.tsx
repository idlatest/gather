import { useEffect, useState, type FormEvent } from 'react'
import { Check, Copy, KeyRound, ShieldCheck, Smartphone } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { Dialog } from '../../components/ui/dialog'
import { Button } from '../../components/ui/button'
import { api, message } from '../../lib/api'
import type { Station } from '../../lib/use-station'
import { PasswordField } from './PasswordField'
import { MfaCode } from './MfaCode'

type Status = { enabled: boolean; remaining: number }
type Setup = { uri: string; secret: string; challenge: string }
type Action = 'start' | 'confirm' | 'codes' | 'disable'

function NewCodes({ codes, onClose }: { codes: string[]; onClose: () => void }) {
  const [copy, setCopy] = useState<'ready' | 'copied' | 'failed'>('ready')
  async function copyCodes() {
    try {
      await navigator.clipboard.writeText(codes.join('\n'))
      setCopy('copied')
    } catch {
      setCopy('failed')
    }
  }
  return (
    <div className="gather-form">
      <h3>Save your recovery codes</h3>
      <p>
        Store these in a private password manager. Each code works once to reset your password or replace
        a sign-in code. Enabling two-step verification or generating codes replaces the previous set.
      </p>
      <div className="callout warning">These codes will disappear when you close this window.</div>
      <div
        className="gather-field rounded-lg bg-slate-50 p-3 text-center font-mono text-xs leading-relaxed select-text"
        aria-label="Recovery codes"
      >
        {codes.map((value) => (
          <div key={value}>{value}</div>
        ))}
      </div>
      <Button type="button" variant="outline" onClick={copyCodes}>
        {copy === 'copied' ? (
          <>
            <Check />
            Copied
          </>
        ) : (
          <>
            <Copy />
            Copy recovery codes
          </>
        )}
      </Button>
      {copy === 'failed' && <p role="alert">Select the codes and copy them manually.</p>}
      <Button type="button" onClick={onClose}>
        I saved my codes
      </Button>
    </div>
  )
}

export function MfaDialog({ station, onClose }: { station: Station; onClose: () => void }) {
  const [status, setStatus] = useState<Status>()
  const [action, setAction] = useState<Action>()
  const [setup, setSetup] = useState<Setup>()
  const [codes, setCodes] = useState<string[]>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  useEffect(() => {
    let current = true
    api<Status>('mfa')
      .then((data) => {
        if (current) setStatus(data)
      })
      .catch((e) => {
        if (current) setError(message(e))
      })
    return () => {
      current = false
    }
  }, [])
  function choose(next?: Action) {
    setNotice('')
    setError('')
    setSetup(undefined)
    setAction(next)
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!action || busy) return
    const form = event.currentTarget
    const values = new FormData(form)
    setBusy(true)
    setError('')
    try {
      const reply = await api<Status & (Setup | { codes: string[] })>('mfa', {
        action,
        ...Object.fromEntries(values),
        ...(setup && { challenge: setup.challenge }),
      })
      form.reset()
      setStatus({ enabled: reply.enabled, remaining: reply.remaining })
      if ('challenge' in reply) {
        setSetup(reply)
        setAction('confirm')
      } else {
        choose()
        if (reply.codes.length) setCodes(reply.codes)
        setNotice(
          action === 'disable'
            ? 'Two-step verification is off. Prior recovery codes have been revoked.'
            : action === 'confirm'
              ? 'Two-step verification is on.'
              : 'New recovery codes are ready.',
        )
        void station.reload()
      }
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      title="Security & recovery"
      onClose={() => {
        if (!busy) onClose()
      }}
    >
      <div className="gather-form">
        {notice && (
          <div role="status" className="callout">
            <Check size={18} />
            {notice}
          </div>
        )}
        {!status && !error && <p role="status">Loading security settings…</p>}
        {codes ? (
          <NewCodes codes={codes} onClose={onClose} />
        ) : status && !action ? (
          <>
            <div className="gather-account-summary">
              <span className="flex items-center gap-2">
                <ShieldCheck size={19} />
                Two-step verification
              </span>
              <strong>{status.enabled ? 'On' : 'Off'}</strong>
            </div>
            <p>
              Protect <strong>{station.data?.user.id}</strong> with a six-digit code from an
              authenticator app each time you sign in.
            </p>
            {status.enabled ? (
              <Button type="button" variant="outline" onClick={() => choose('disable')}>
                Turn off two-step verification
              </Button>
            ) : (
              <Button type="button" onClick={() => choose('start')}>
                <Smartphone />
                Set up authenticator
              </Button>
            )}
            <div className="gather-field">
              <h3>Recovery codes</h3>
              <p>
                {status.remaining ? status.remaining + ' unused. ' : 'No codes saved. '}Use a code to
                reset your password or sign in if you lose your phone.
              </p>
            </div>
            <Button type="button" variant="outline" onClick={() => choose('codes')}>
              <KeyRound />
              {status.remaining ? 'Replace recovery codes' : 'Generate recovery codes'}
            </Button>
          </>
        ) : status && action ? (
          <form key={action} className="gather-form" onSubmit={submit} aria-busy={busy}>
            {setup ? (
              <>
                <h3>Connect your authenticator</h3>
                <p>
                  Scan this private QR code with your authenticator app. Enter the six-digit code within
                  ten minutes to finish setup.
                </p>
                <QRCodeSVG
                  className="mx-auto max-w-full"
                  value={setup.uri}
                  size={196}
                  level="M"
                  marginSize={4}
                  title="Authenticator setup QR code"
                />
                <details>
                  <summary className="cursor-pointer text-sm">Enter a setup key manually</summary>
                  <p>Choose a time-based key for Gather.</p>
                  <code className="text-xs select-all">{setup.secret}</code>
                </details>
                <MfaCode mode="authenticator" />
              </>
            ) : (
              <>
                <h3>
                  {action === 'disable'
                    ? 'Turn off two-step verification'
                    : action === 'codes'
                      ? 'Create recovery codes'
                      : 'Set up an authenticator'}
                </h3>
                <p>
                  {action === 'disable'
                    ? 'Your password alone will allow sign-in. All recovery codes will be revoked.'
                    : action === 'codes'
                      ? 'You will receive eight single-use codes. Existing codes will stop working.'
                      : 'Confirm your password, then connect an authenticator app. Successful setup replaces any existing recovery codes.'}
                </p>
                <input
                  type="hidden"
                  readOnly
                  autoComplete="username"
                  value={station.data?.user.id || ''}
                />
                <PasswordField current name="currentPassword" label="Current password" />
                {status.enabled && <MfaCode mode="either" />}
              </>
            )}
            <small>Saving changes signs you out on other connected devices.</small>
            <div className="gather-form-actions">
              <Button type="button" variant="ghost" disabled={busy} onClick={() => choose()}>
                Cancel
              </Button>
              <Button variant={action === 'disable' ? 'destructive' : 'default'} disabled={busy}>
                {busy
                  ? 'Please wait…'
                  : action === 'start'
                    ? 'Continue'
                    : action === 'disable'
                      ? 'Turn off'
                      : action === 'codes'
                        ? 'Generate codes'
                        : 'Verify and enable'}
              </Button>
            </div>
          </form>
        ) : null}
        {error && <p role="alert">{error}</p>}
      </div>
    </Dialog>
  )
}
