import { useId, useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'

export function PasswordField({
  label,
  name,
  current = false,
  hint,
}: {
  label: string
  name: string
  current?: boolean
  hint?: string
}) {
  const [revealed, setRevealed] = useState(false)
  const id = useId()
  return (
    <div className="gather-field">
      <label htmlFor={id}>{label}</label>
      <div className="gather-secret">
        <input
          id={id}
          name={name}
          type={revealed ? 'text' : 'password'}
          autoComplete={current ? 'current-password' : 'new-password'}
          spellCheck={false}
          autoCapitalize="off"
          required
          minLength={current ? 1 : 12}
          maxLength={256}
          aria-describedby={hint ? id + '-hint' : undefined}
        />
        <button
          type="button"
          onClick={() => setRevealed(!revealed)}
          aria-label={(revealed ? 'Hide ' : 'Show ') + label.toLowerCase()}
          aria-controls={id}
        >
          {revealed ? <EyeOff size={17} /> : <Eye size={17} />}
        </button>
      </div>
      {hint && <small id={id + '-hint'}>{hint}</small>}
    </div>
  )
}

export function NewPassword({ label = 'New password' }: { label?: string }) {
  return (
    <>
      <PasswordField name="password" label={label} hint="Use at least 12 characters." />
      <PasswordField name="confirmation" label="Confirm password" />
    </>
  )
}

export function confirmedPassword(values: FormData) {
  const password = String(values.get('password') ?? '')
  if (!password.trim() || password.length < 12 || password.length > 256)
    throw new Error('Use a password with 12 to 256 characters.')
  if (password !== values.get('confirmation'))
    throw new Error('The passwords do not match. Re-enter the confirmation.')
  return password
}
