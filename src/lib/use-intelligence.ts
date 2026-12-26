import { useEffect, useMemo, useState } from 'react'
import type { Bootstrap } from '../../shared/types'
import type { IntelligenceReport } from '../../shared/intelligence'
import { api, message } from './api'
import { today } from './analytics'

type Result = {
  key: symbol
  report?: IntelligenceReport
  error?: string
}
export function useIntelligence(source: Bootstrap, enabled: boolean) {
  const [response, setResponse] = useState<Result>()
  const [request, setRequest] = useState(0)
  const day = today()
  const permitted = enabled && ['admin', 'system', 'pastor'].includes(source.user.role)
  // A fresh, opaque identity invalidates stale responses without keeping the
  // old roster in component state or exposing a session key to the report.
  const key = useMemo(() => Symbol(), [source, day, request, permitted])
  useEffect(() => {
    if (!permitted) return
    let active = true
    api<IntelligenceReport>('reports/intelligence')
      .then((report) => {
        if (active) setResponse({ key, report })
      })
      .catch((e) => {
        if (active) setResponse({ key, error: message(e) })
      })
    return () => {
      active = false
    }
  }, [key, permitted])
  // Never show the last viewer's report while a different snapshot is loading.
  const current = permitted && response?.key === key ? response : undefined
  return {
    report: current?.report,
    error: current?.error,
    retry: () => setRequest((n) => n + 1),
    loading: permitted && !current,
  }
}
