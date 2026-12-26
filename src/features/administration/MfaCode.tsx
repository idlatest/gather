import { useState } from 'react'
import { Button } from '../../components/ui/button'

export function MfaCode({
  mode,
  login = false,
}: {
  mode: 'authenticator' | 'recovery' | 'either'
  login?: boolean
}) {
  const [backup, setBackup] = useState(mode === 'recovery')
  return (
    <div className="gather-field">
      <label>
        {backup ? 'Recovery code' : 'Authenticator code'}
        <input
          key={String(backup)}
          name={mode === 'recovery' ? 'recoveryCode' : 'code'}
          autoComplete="one-time-code"
          spellCheck={false}
          autoCapitalize="none"
          type={backup ? 'password' : 'text'}
          inputMode={backup ? 'text' : 'numeric'}
          maxLength={backup ? 100 : 6}
          pattern={backup ? undefined : '[0-9]{6}'}
          required
          autoFocus={mode === 'either'}
          placeholder={backup ? 'Enter an unused recovery code' : '6-digit code'}
        />
      </label>
      {backup && login && (
        <div className="callout warning">
          <label style={{ display: 'flex', alignItems: 'flex-start' }}>
            <input type="checkbox" name="lostAuthenticator" />
            <span>
              I lost my authenticator. Turn off two-step verification and revoke all recovery codes after
              sign-in.
            </span>
          </label>
          <small>
            Without your authenticator, using your last code without selecting this option can lock you
            out later.
          </small>
        </div>
      )}
      {mode === 'either' && (
        <div>
          <Button type="button" variant="link" size="sm" onClick={() => setBackup(!backup)}>
            {backup ? 'Use my authenticator' : 'Use a recovery code'}
          </Button>
        </div>
      )}
    </div>
  )
}
