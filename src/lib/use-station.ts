import { useCallback, useEffect, useRef, useState } from 'react'
import type { Bootstrap, CheckIn, SyncResult } from '../../shared/types'
import { api, ApiError, message } from './api'
import {
  clearStation,
  pendingCheckIns,
  recordCheckIn,
  restoreStation,
  saveStation,
  syncStation,
  stationOwner,
  stationId,
} from './offline'

const authorized = (data: Bootstrap) =>
  !data.user.mustChangePassword && ['attendance', 'admin', 'system'].includes(data.user.role)
const expired = 'Session expired. Sign in again to resume syncing.'
const unavailable = 'Unable to connect. Sign in online to prepare this device for offline check-in.'
const shellUnavailable =
  'Offline reload is unavailable in this browser. Keep this tab open during check-in.'
const logoutKey = 'church-station-signout'

// A laptop can reach its own Fastify server even with Wi-Fi switched off.
// For remote stations, use the browser hint to open the saved roster immediately.
const offlineHint = () =>
  navigator.onLine === false && !['127.0.0.1', 'localhost', '[::1]'].includes(window.location.hostname)

export function useStation() {
  const [data, setData] = useState<Bootstrap | null>(null)
  const [ready, setReady] = useState(false)
  const [online, setOnline] = useState(true)
  const [checkedAt, setCheckedAt] = useState(0)
  const [pending, setPending] = useState<CheckIn[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [conflicts, setConflicts] = useState<SyncResult[]>([])
  const [canScan, setCanScan] = useState(false)
  const [shellReady, setShellReady] = useState(false)
  const [shellError, setShellError] = useState('')

  const latest = useRef<Bootstrap | null>(null)
  const tag = useRef<string | null>(null)
  const request = useRef(0)
  const ownerEpoch = useRef(0)
  const queueRevision = useRef(0)
  const signedOut = useRef(false)
  const running = useRef<Promise<void> | null>(null)
  const repeat = useRef(false)

  const forget = useCallback(() => {
    ownerEpoch.current++
    latest.current = null
    tag.current = null
    setData(null)
    setCanScan(false)
    setPending([])
    setConflicts([])
    setBusy(false)
  }, [])

  const endSession = useCallback(
    async (reason = '') => {
      request.current++
      signedOut.current = true
      repeat.current = false
      forget()
      setReady(true)
      setError(reason)
      await clearStation().catch(() => {})
    },
    [forget],
  )

  // Only the newest bootstrap may publish a roster. On an outage, downgrade
  // to the redacted station view without retaining administrative records.
  const load = useCallback(
    async (offlineOnly = false) => {
      const seq = ++request.current
      let next: Bootstrap | null = null
      let connected = false
      let nextTag: string | null = null
      try {
        if (!offlineOnly) {
          try {
            const browser = stationId()
            const response = await fetch('/api/bootstrap', {
              method: 'GET',
              cache: 'no-store',
              credentials: 'same-origin',
              signal: AbortSignal.timeout(15000),
              headers: {
                ...(tag.current && { 'If-None-Match': tag.current }),
                ...(browser && { 'X-Gather-Station': browser }),
              },
            })
            if (seq !== request.current) return false
            if (response.status === 304 && latest.current && tag.current) {
              setCheckedAt(Date.now())
              setOnline(true)
              setError('')
              return false
            }
            if (!response.ok) throw new ApiError('Could not load workspace', response.status)
            next = (await response.json()) as Bootstrap
            nextTag = response.headers.get('etag')
            connected = true
          } catch (err) {
            if (seq !== request.current) return false
            if (err instanceof ApiError && [401, 403].includes(err.status)) {
              setOnline(true)
              await endSession()
              return false
            }
          }
        }
        if (seq !== request.current) return false
        if (!connected) {
          setOnline(false)
          const cached = signedOut.current ? null : await restoreStation().catch(() => null)
          if (seq !== request.current) return false
          if (!cached || (latest.current && stationOwner(latest.current) !== stationOwner(cached))) {
            forget()
            setError(unavailable)
            return false
          }
          next = cached
        }
        if (!next || next.expiresAt <= Date.now()) {
          await endSession(expired)
          return false
        }
        if (latest.current && stationOwner(latest.current) !== stationOwner(next)) forget()
        signedOut.current = false
        const allowed = authorized(next)
        let rows: CheckIn[] = []
        let storageError = ''
        try {
          if (connected) await saveStation(next)
          if (allowed) {
            // A scan can complete while pending records are being decrypted.
            let revision: number
            do {
              revision = queueRevision.current
              rows = await pendingCheckIns(stationOwner(next))
            } while (revision !== queueRevision.current && seq === request.current)
          }
        } catch (err) {
          if (allowed) storageError = 'Cannot prepare secure check-in storage. ' + message(err)
        }
        if (seq !== request.current) return false
        tag.current = storageError ? null : nextTag
        latest.current = next
        setData(next)
        setOnline(connected)
        if (connected) setCheckedAt(Date.now())
        setPending(rows)
        setCanScan(allowed && !storageError && !next.desk?.paused)
        setError(storageError)
        return connected && !next.desk?.paused && rows.length > 0
      } finally {
        if (seq === request.current) setReady(true)
      }
    },
    [endSession, forget],
  )

  const sync = useCallback(
    (probe = false): Promise<void> => {
      if (signedOut.current || (!probe && offlineHint())) return Promise.resolve()
      if (running.current) {
        repeat.current = true
        return running.current
      }
      const pass = async () => {
        if (!latest.current && !(await load())) return
        const current = latest.current
        if (!current || signedOut.current) return
        if (current.expiresAt <= Date.now()) return endSession(expired)
        const epoch = ownerEpoch.current
        setBusy(true)
        try {
          if (authorized(current) && !current.desk?.paused) {
            const results = await syncStation(stationOwner(current))
            if (epoch !== ownerEpoch.current) return
            // A lost acknowledgement replays this station's original ID.
            // Only surface duplicates recorded by a different operation.
            const issues = results.filter(
              (r) => r.status === 'rejected' || (r.status === 'duplicate' && r.record?.id !== r.id),
            )
            if (issues.length) setConflicts((prev) => [...issues, ...prev].slice(0, 100))
            if (results.length) {
              tag.current = null
              queueRevision.current++
              const ids = new Set(results.map((r) => r.id))
              setPending((prev) => prev.filter((row) => !ids.has(row.id)))
            }
          }
          if (epoch === ownerEpoch.current) {
            const pending = await load(!probe && offlineHint())
            if (pending && current.desk?.paused) repeat.current = true
          }
        } catch (err) {
          if (epoch !== ownerEpoch.current) return
          if (err instanceof Error && 'status' in err && err.status === 401) {
            await endSession(expired)
            return
          }
          await load(offlineHint())
          if (epoch === ownerEpoch.current && !offlineHint()) setError('Sync paused. ' + message(err))
        } finally {
          if (epoch === ownerEpoch.current) setBusy(false)
        }
      }
      const run = async () => {
        do {
          repeat.current = false
          await pass()
        } while (repeat.current && !signedOut.current && !offlineHint())
      }
      running.current = run().finally(() => {
        running.current = null
      })
      return running.current
    },
    [endSession, load],
  )

  const reload = useCallback(async () => {
    if (await load()) await sync()
  }, [load, sync])

  useEffect(() => {
    let mounted = true
    if (import.meta.env?.PROD) {
      if ('serviceWorker' in navigator) {
        const worker = navigator.serviceWorker
        if (worker.controller) setShellReady(true)
        void worker
          .register('/sw.js')
          .then((registration) => {
            const installing = registration.installing
            installing?.addEventListener('statechange', () => {
              if (mounted && !registration.active && installing.state === 'redundant') {
                setShellError(shellUnavailable)
              }
            })
            return worker.ready
          })
          .then(() => {
            if (mounted) {
              setShellReady(true)
              setShellError('')
            }
          })
          .catch(() => {
            if (mounted && !worker.controller) setShellError(shellUnavailable)
          })
      } else setShellError(shellUnavailable)
    }
    if (offlineHint()) void load(true)
    else void reload()
    const offline = () => {
      setOnline(!offlineHint())
      if (!signedOut.current) void load(offlineHint())
    }
    const online = () => {
      setOnline(true)
      if (!signedOut.current) void sync()
    }
    const refresh = () => {
      if (document.visibilityState === 'visible' && !signedOut.current) void sync()
    }
    const otherTab = (e: StorageEvent) => {
      if (e.key === logoutKey) void endSession()
    }
    const timer = setInterval(refresh, 30000)
    window.addEventListener('online', online)
    window.addEventListener('offline', offline)
    window.addEventListener('storage', otherTab)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      mounted = false
      request.current++
      ownerEpoch.current++
      repeat.current = false
      clearInterval(timer)
      window.removeEventListener('online', online)
      window.removeEventListener('offline', offline)
      window.removeEventListener('storage', otherTab)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [endSession, load, reload, sync])

  // A local server or an access point can come back without an "online" event.
  // Keep pending work moving without holding the UI open on a busy indicator.
  const waiting = pending.length > 0 && !online
  useEffect(() => {
    if (!waiting) return
    const retry = setInterval(() => {
      if (document.visibilityState === 'visible' && !running.current) void sync(true)
    }, 8000)
    return () => clearInterval(retry)
  }, [waiting, sync])

  useEffect(() => {
    if (!data) return
    const timer = setTimeout(() => void endSession(expired), Math.max(0, data.expiresAt - Date.now()))
    return () => clearTimeout(timer)
  }, [data?.expiresAt, endSession])

  async function checkIn(eventId: string, input: { memberId: string } | { token: string }) {
    const current = latest.current
    if (!current || !canScan || signedOut.current || !authorized(current)) {
      throw new Error('Check-in storage is unavailable.')
    }
    const epoch = ownerEpoch.current
    const row = await recordCheckIn(stationOwner(current), eventId, input)
    if (epoch !== ownerEpoch.current)
      throw new Error('Station session changed. Check the pending queue.')
    queueRevision.current++
    setPending((prev) => (prev.some((item) => item.id === row.id) ? prev : [...prev, row]))
    if (!offlineHint()) void sync()
    return row
  }

  async function logout() {
    if (!online) throw new Error('Connect before signing out.')
    await api('logout', {})
    await endSession()
    try {
      window.localStorage.setItem(logoutKey, String(Date.now()))
    } catch {
      // The server has already revoked the session.
    }
  }

  return {
    data,
    ready,
    online,
    checkedAt,
    pending,
    busy,
    error: error || (canScan ? shellError : ''),
    conflicts,
    canScan,
    shellReady,
    reload,
    sync,
    checkIn,
    logout,
    clearConflicts: () => setConflicts([]),
  }
}

export type Station = ReturnType<typeof useStation>
