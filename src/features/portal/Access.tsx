import { useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, KeyRound, UserPlus } from 'lucide-react'
import type { PortalOptions } from '../../../shared/portal'
import { Button } from '../../components/ui/button'
import { api, message } from '../../lib/api'
import { NewPassword, confirmedPassword } from '../administration/PasswordField'

export type AccessMode = 'activate' | 'join'
export function MemberAccess({ onChoose }: { onChoose: (mode: AccessMode) => void }) {
  const [options, setOptions] = useState<PortalOptions>()
  useEffect(() => {
    let active = true
    api<PortalOptions>('portal/options')
      .then((result) => {
        if (active) setOptions(result)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])
  return (
    <div className="portal-access">
      {options?.activation && (
        <Button type="button" variant="outline" onClick={() => onChoose('activate')}>
          <KeyRound />
          Activate my account
        </Button>
      )}
      {options?.registration && (
        <Button type="button" variant="outline" onClick={() => onChoose('join')}>
          <UserPlus />
          Request membership
        </Button>
      )}
      <small>
        Need a login or share a phone? Ask the church office to verify your identity and link an account.
      </small>
      <a href="/">Staff sign in</a>
    </div>
  )
}

function JoinFields() {
  return (
    <>
      <div className="gather-form-pair">
        <label>
          First name
          <input required name="firstName" maxLength={120} autoComplete="given-name" />
        </label>
        <label>
          Surname
          <input required name="surname" maxLength={120} autoComplete="family-name" />
        </label>
      </div>
      <label>
        Middle name (optional)
        <input name="middleName" maxLength={120} autoComplete="additional-name" />
      </label>
      <label>
        Phone number
        <input required name="phone" type="tel" maxLength={40} autoComplete="tel" />
      </label>
      <label>
        Signature (type your full name)
        <input required name="signature" maxLength={120} />
      </label>
      <label className="portal-check">
        <input type="checkbox" required name="adult" /> I am at least 18 years old and these details are
        correct.
      </label>
      <label className="portal-check">
        <input type="checkbox" required name="consent" /> I agree that the church may use these details
        to verify and process my request, maintain my membership record and record attendance. I can ask
        the office to correct my details.
      </label>
    </>
  )
}

export function AccessForm({ mode, back }: { mode: AccessMode; back: (notice?: string) => void }) {
  const [token, setToken] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const join = mode === 'join'
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setError('')
    setBusy(true)
    const form = event.currentTarget
    const values = new FormData(form)
    try {
      if (join) {
        await api('portal/register', {
          firstName: values.get('firstName'),
          middleName: String(values.get('middleName')).trim() || undefined,
          surname: values.get('surname'),
          phone: values.get('phone'),
          signature: values.get('signature'),
          adult: values.has('adult'),
          consent: values.has('consent'),
        })
        back(
          'Request received. The church office will verify your details before creating a membership record.',
        )
      } else if (!token) {
        const reply = await api<{ token: string }>('portal/code', {
          number: values.get('number'),
          phone: values.get('phone'),
        })
        form.reset()
        setToken(reply.token)
      } else {
        await api('portal/activate', {
          token,
          code: values.get('code'),
          password: confirmedPassword(values),
        })
        back('Account activated. Sign in with your full membership number and new password.')
      }
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="gather-form gather-entry-form" onSubmit={submit}>
      <div>
        <h1>{join ? 'Request membership' : token ? 'Verify your phone' : 'Activate my account'}</h1>
        <p>
          {join
            ? 'Use this form only if you do not already have a church membership record. For children, contact the church office.'
            : token
              ? 'If the details match an eligible record, a code will arrive by SMS or WhatsApp. It expires in five minutes. Keep it private.'
              : 'Enter the number on your membership card and your registered SMS or WhatsApp number.'}
        </p>
      </div>
      {join ? (
        <JoinFields />
      ) : token ? (
        <>
          <label key="code">
            Verification code
            <input
              name="code"
              autoComplete="one-time-code"
              inputMode="numeric"
              pattern="[0-9]{6}"
              required
              maxLength={6}
            />
          </label>
          <NewPassword />
          <small>No code? Check your details after 90 seconds or contact the church office.</small>
          <Button
            type="button"
            variant="link"
            disabled={busy}
            onClick={() => {
              setError('')
              setToken('')
            }}
          >
            Check my details
          </Button>
        </>
      ) : (
        <>
          <label key="number">
            Membership number
            <input
              name="number"
              placeholder="COC-4827-KM"
              required
              autoComplete="username"
              maxLength={24}
            />
          </label>
          <label>
            Registered phone number
            <input type="tel" name="phone" required autoComplete="tel" maxLength={40} />
          </label>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <Button disabled={busy}>
        {busy
          ? 'Please wait…'
          : join
            ? 'Submit for review'
            : token
              ? 'Activate account'
              : 'Send verification code'}
      </Button>
      <Button variant="link" type="button" disabled={busy} onClick={() => back()}>
        <ArrowLeft />
        Back to sign in
      </Button>
    </form>
  )
}
