import { useEffect, useEffectEvent, useState } from 'react'
import type { Desk } from '../../../shared/types'
import { useChurch } from '../../components/common'
import { api } from '../../lib/api'

// Conditional bootstrap gets the current roster, permissions and pause status.
// The heartbeat only describes this browser. It never uploads scans or names.
export function useDeskActivity(eventId?: string) {
  const { data, station } = useChurch()
  const { desk, user, workspace } = data
  const [delayed, setDelayed] = useState(false)
  const refresh = useEffectEvent(async () => {
    if (!station.busy) await station.reload()
  })
  useEffect(() => {
    if (!station.online) return
    let running = false
    const timer = window.setInterval(async () => {
      if (running || document.visibilityState !== 'visible') return
      running = true
      try {
        await refresh()
      } finally {
        running = false
      }
    }, 5000)
    return () => window.clearInterval(timer)
  }, [station.online])

  const heartbeat = useEffectEvent(async () => {
    if (!desk || !workspace) return
    const result = await api<Desk>('stations/heartbeat', {
      id: desk.id,
      workspaceId: workspace.workspaceId,
      userId: user.id,
      eventId,
      pending: station.pending.length,
    })
    if (result.version !== desk.version) await refresh()
  })
  useEffect(() => {
    if (!station.online || !desk || !workspace) return
    let alive = true,
      running = false
    const send = async () => {
      if (running || document.visibilityState !== 'visible') return
      running = true
      try {
        await heartbeat()
        if (alive) setDelayed(false)
      } catch {
        if (alive) setDelayed(true)
      } finally {
        running = false
      }
    }
    void send()
    const timer = window.setInterval(send, 12000)
    document.addEventListener('visibilitychange', send)
    return () => {
      alive = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', send)
    }
  }, [desk?.id, workspace?.workspaceId, user.id, eventId, station.online, desk?.paused])
  return delayed && station.online
}
