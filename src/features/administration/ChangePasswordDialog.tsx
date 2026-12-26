import { useState, type FormEvent } from 'react'
import { LogOut } from 'lucide-react'
import { Brand } from '../../components/Brand'
import { Button } from '../../components/ui/button'
import { Dialog } from '../../components/ui/dialog'
import { api, message } from '../../lib/api'
import type { Station } from '../../lib/use-station'
import { confirmedPassword, NewPassword, PasswordField } from './PasswordField'

export function ChangePasswordDialog({
  station,
  required,
  onClose,
}: {
  station: Station
  required: boolean
  onClose: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const values = new FormData(form)
    setBusy(true)
    setError('')
    try {
      const password = confirmedPassword(values)
      const currentPassword = values.get('currentPassword')
      if (currentPassword === password)
        throw new Error('Choose a password different from your current one.')
      await api('password', { currentPassword, password })
      form.reset()
      await station.reload()
      onClose()
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  const fields = (
    <form className="gather-form" onSubmit={submit} aria-busy={busy}>
      {required ? (
        <div>
          <h1>Choose your password</h1>
          <p>
            Enter the temporary password for <strong>{station.data?.user.id}</strong> and choose a
            private password to continue.
          </p>
        </div>
      ) : (
        <p>Changing your password signs you out on other connected devices.</p>
      )}
      <input readOnly type="hidden" autoComplete="username" value={station.data?.user.id || ''} />
      <PasswordField
        current
        name="currentPassword"
        label={required ? 'Temporary password' : 'Current password'}
      />
      <NewPassword />
      {error && <p role="alert">{error}</p>}
      <Button disabled={busy}>
        {busy ? 'Please wait…' : required ? 'Save and continue' : 'Change password'}
      </Button>
      {required && (
        <Button
          variant="ghost"
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            try {
              await station.logout()
            } catch (e) {
              setError(message(e))
            } finally {
              setBusy(false)
            }
          }}
        >
          <LogOut />
          Sign out
        </Button>
      )}
    </form>
  )
  return required ? (
    <main className="gather-entry gather-entry-reset">
      <Brand />
      {fields}
    </main>
  ) : (
    <Dialog
      title="Change password"
      onClose={() => {
        if (!busy) onClose()
      }}
    >
      {fields}
    </Dialog>
  )
}
