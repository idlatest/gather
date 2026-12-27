import { useState } from 'react'
import { Download, FileUp } from 'lucide-react'
import { historyLimit, type HistoryResult } from '../../../shared/history-import'
import { useChurch } from '../../components/common'
import { csv, download, today } from '../../lib/analytics'
import { ApiError, api, message } from '../../lib/api'
import { Dialog } from '../registration/Dialog'
import { readHistory, template, type HistoryRow } from './csv'

async function read(file: File) {
  if (file.size > 1_000_000) throw Error('Use CSV files of up to 1 MB.')
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
  } catch {
    throw Error('Save each file as UTF-8 CSV and try again.')
  }
}

function report(rows: HistoryRow[]) {
  download(
    'attendance-reconciliation-' + today() + '.csv',
    csv([
      ['sourceRow', 'memberId', 'eventId', 'attendanceId', 'status', 'timeSource', 'notes'],
      ...rows.map(
        ({ row, item, displayId, attendanceId, status, warning, detail, selected, timeSource }) => [
          row,
          displayId ?? '',
          item?.eventId ?? '',
          attendanceId ?? '',
          status === 'Ready' && !selected ? 'Not selected' : status,
          timeSource ?? '',
          detail || (warning ? 'Check registration date or status.' : ''),
        ],
      ),
    ]),
  )
}

export function HistoryImportDialog({ onClose }: { onClose: () => void }) {
  const { admin, data, station, notify } = useChurch()
  const [scope] = useState(() => ({ userId: data.user.id, workspaceId: data.workspace?.workspaceId }))
  const [files, setFiles] = useState<{ attendance?: File; mapping?: File }>({})
  const [rows, setRows] = useState<HistoryRow[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!admin) return null
  const selected = rows.filter((r) => r.selected)
  const count = (status: HistoryResult['status']) => rows.filter((r) => r.status === status).length
  const imported = count('Imported')

  async function submit(mode: 'preview' | 'commit') {
    if (!files.attendance || busy) return
    setError('')
    setBusy(true)
    try {
      const review =
        mode === 'preview'
          ? readHistory(await read(files.attendance), files.mapping && (await read(files.mapping)), data)
          : rows
      const items = review.flatMap((r) =>
        r.status === 'Ready' && r.item && (mode === 'preview' || r.selected) ? [r.item] : [],
      )
      if (!items.length) {
        setRows(review)
        return
      }
      const { results } = await api<{ results: HistoryResult[] }>('attendance/import', {
        mode,
        items,
        ...scope,
      })
      const byRow = new Map(results.map((r) => [r.row, r]))
      if (items.some((item) => !byRow.has(item.row)))
        throw Error('Incomplete response. Review attendance again.')
      setRows(
        review.map((row) => {
          const result = byRow.get(row.row)
          return result
            ? { ...row, ...result, selected: row.selected && result.status === 'Ready' }
            : row
        }),
      )
      if (mode === 'commit') {
        notify(
          results.some((r) => r.status === 'Imported')
            ? 'Attendance imported.'
            : 'Attendance already recorded.',
        )
        await station.reload()
      }
    } catch (cause) {
      setError(message(cause))
      if (cause instanceof ApiError && cause.status === 409) await station.reload()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      title="Import attendance"
      description="Record confirmed visits for past services in Gather."
      busy={busy}
      onClose={onClose}
    >
      <div className="reg-form history-import">
        <div className="reg-body">
          <div className="reg-import-intro">
            <p>
              Enter a member ID and the exact service date, start time and name. Set{' '}
              <strong>present</strong> to yes. Leave <strong>checkIn</strong> blank to use the scheduled
              time.
            </p>
            <p className="reg-info">
              Use YYYY-MM-DD and HH:mm in Lagos time. Use the card number or previous Gather ID in
              memberId. For external IDs, replace memberId with legacyId and attach the member
              reconciliation CSV.
            </p>
            <a
              href={'data:text/csv;charset=utf-8,' + encodeURIComponent(template)}
              download="attendance-template.csv"
            >
              <Download size={15} />
              Download template
            </a>
          </div>
          <div className="reg-grid">
            {(['attendance', 'mapping'] as const).map((key) => {
              const name = key === 'attendance' ? 'Attendance CSV' : 'Member ID mapping CSV'
              return (
                <label key={key} className="reg-upload">
                  <FileUp size={19} />
                  <strong>{name}</strong>
                  <span>
                    {files[key]?.name ||
                      (key === 'attendance'
                        ? 'Up to ' + historyLimit + ' rows · 1 MB'
                        : 'Optional · 1 MB')}
                  </span>
                  <input
                    aria-label={name}
                    type="file"
                    accept=".csv,text/csv"
                    disabled={busy}
                    onChange={(event) => {
                      setFiles({ ...files, [key]: event.target.files?.[0] })
                      setRows([])
                      setError('')
                    }}
                  />
                </label>
              )
            })}
          </div>
          {rows.length > 0 && (
            <div className="reg-rows">
              <div className="reg-map-bar">
                <strong>Review {rows.length} rows</strong>
                <button
                  type="button"
                  className="reg-report"
                  onClick={() => report(rows)}
                  disabled={busy}
                >
                  <Download size={15} />
                  Download results
                </button>
              </div>
              {rows.map(({ row, status, item, label, displayId, detail, warning, selected }) => (
                <label key={row}>
                  <input
                    type="checkbox"
                    aria-label={'Select row ' + row}
                    checked={selected}
                    disabled={busy || status !== 'Ready'}
                    onChange={() =>
                      setRows(rows.map((r) => (r.row === row ? { ...r, selected: !selected } : r)))
                    }
                  />
                  <span>
                    Row {row}
                    {item && (
                      <>
                        {' '}
                        · {label} · {displayId}
                        <small>
                          {item.service} · {item.date} · {item.time}
                        </small>
                        {status !== 'Existing' && (
                          <small>
                            {item.checkIn
                              ? 'Recorded time · ' + item.checkIn
                              : 'Scheduled time · ' + item.time}
                          </small>
                        )}
                      </>
                    )}
                    {detail && <small>{detail}</small>}
                    {warning && <small className="reg-caution">{warning}</small>}
                  </span>
                  <b>{status}</b>
                </label>
              ))}
            </div>
          )}
        </div>
        {!station.online && (
          <p role="alert" className="reg-alert">
            Connect to the server to import attendance.
          </p>
        )}
        {error && (
          <p role="alert" className="reg-alert">
            {error}
          </p>
        )}
        {rows.length > 0 && (
          <p role="status" className="history-summary">
            {selected.length} selected · {imported} imported · {count('Existing')} existing ·{' '}
            {count('Blocked')} blocked
          </p>
        )}
        <footer className="reg-footer">
          <button
            type="button"
            disabled={!files.attendance || busy || !station.online}
            className={rows.length ? '' : 'reg-primary'}
            onClick={() => submit('preview')}
          >
            Review attendance
          </button>
          {rows.length > 0 && (
            <button
              type="button"
              className="reg-primary"
              disabled={!selected.length || busy || !!error || !station.online}
              onClick={() => submit('commit')}
            >
              Import selected
            </button>
          )}
        </footer>
      </div>
    </Dialog>
  )
}
