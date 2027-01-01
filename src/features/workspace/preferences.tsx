import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { Button } from '../../components/common'

const defaults = {
  dark: false,
  contrast: false,
  motion: false,
  compact: false,
  shortcuts: true,
  metrics: true,
  charts: true,
  signals: true,
  recent: true,
}
type Settings = typeof defaults
type Setting = keyof Settings
function read(key: string) {
  const preferences = { ...defaults }
  try {
    const raw = JSON.parse(window.localStorage.getItem(key) || '{}')
    for (const k of Object.keys(defaults) as Setting[]) {
      if (typeof raw?.[k] === 'boolean') preferences[k] = raw[k]
    }
  } catch {
    /* Private browsing may block storage. */
  }
  return preferences
}
const Preferences = createContext({
  settings: defaults,
  failed: false,
  update: (_patch: Partial<Settings>) => {},
})
export const usePreferences = () => useContext(Preferences)

export function WorkspacePreferences({ owner, children }: { owner: string; children: ReactNode }) {
  const key = 'gather-display-v1:' + owner
  const [settings, setSettings] = useState(() => read(key))
  const [failed, setFailed] = useState(false)
  function update(patch: Partial<Settings>) {
    const next = { ...settings, ...patch }
    setSettings(next)
    try {
      window.localStorage.setItem(key, JSON.stringify(next))
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }
  useEffect(() => {
    const root = document.documentElement
    root.classList.toggle('gather-dark', settings.dark)
    root.classList.toggle('gather-contrast', settings.contrast)
    root.classList.toggle('gather-reduce-motion', settings.motion)
    return () => root.classList.remove('gather-dark', 'gather-contrast', 'gather-reduce-motion')
  }, [settings.dark, settings.contrast, settings.motion])
  return <Preferences.Provider value={{ settings, update, failed }}>{children}</Preferences.Provider>
}

export function PreferencesForm({
  dashboard = false,
  showSignals = false,
}: {
  dashboard?: boolean
  showSignals?: boolean
}) {
  const { settings, update, failed } = usePreferences()
  const controls: Partial<Record<Setting, string>> = dashboard
    ? {
        shortcuts: 'Quick actions',
        metrics: 'Key figures',
        charts: 'Trends and engagement',
        ...(showSignals ? { signals: 'Sunday participation' } : {}),
        recent: 'Recent activity',
      }
    : { dark: 'Dark mode', contrast: 'Stronger focus and borders', motion: 'Reduce motion' }
  const keys = Object.keys(controls) as Setting[]
  return (
    <fieldset className="workspace-preferences">
      <legend>{dashboard ? 'Overview sections' : 'Display & accessibility'}</legend>
      {keys.map((k) => (
        <label key={k}>
          <input
            type="checkbox"
            checked={settings[k]}
            onChange={(e) => update({ [k]: e.target.checked })}
          />
          {controls[k]}
        </label>
      ))}
      <small>
        {failed
          ? 'Browser storage unavailable. Changes apply until you leave this workspace.'
          : 'Saved for this account in this browser.'}
      </small>
      <Button
        size="sm"
        variant="link"
        onClick={() => update(Object.fromEntries(keys.map((k) => [k, defaults[k]])))}
      >
        Restore defaults
      </Button>
    </fieldset>
  )
}
