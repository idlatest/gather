import { useEffect, useRef, useState } from 'react'
import { useChurch } from '../../components/common'
import { logExport } from '../../lib/export-audit'
import { message } from '../../lib/api'

type Format = Parameters<typeof logExport>[1]

// Wait for the audit entry, then recheck that the same report is still on screen.
// A slow connection or workbook generator should never save a stale selection.
export function useReportExport(report: string, revision: unknown) {
  const { notify, station } = useChurch()
  const [saving, setSaving] = useState<Format>()
  const running = useRef(false)
  const version = useRef(0)
  useEffect(
    () => () => {
      version.current++
    },
    [revision, station.data],
  )
  async function run(
    format: Format,
    count: number,
    write: (current: () => boolean) => void | Promise<void>,
  ) {
    if (running.current) return
    running.current = true
    const start = version.current
    const current = () => start === version.current
    setSaving(format)
    try {
      await logExport(report, format, count)
      if (current()) await write(current)
      if (!current()) notify('Report changed. Review your selection and export again.')
    } catch (error) {
      notify('Could not export this report. ' + message(error))
    } finally {
      running.current = false
      setSaving(undefined)
    }
  }
  return { busy: !!saving, saving, run }
}

export function printReport(filename: string) {
  const original = document.title
  try {
    document.title = filename
    window.print()
  } finally {
    document.title = original
  }
}
