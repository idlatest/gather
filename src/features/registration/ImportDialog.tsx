import { useState } from 'react'
import { Download, FileSpreadsheet, Upload } from 'lucide-react'
import type { Member, MemberInput, OrgSettings } from '../../../shared/types'
import { unitNames } from '../../../shared/organization'
import { download, membershipId } from '../../lib/analytics'
import {
  columns,
  columnEnabled,
  columnLabel,
  maxRows,
  mappingError,
  previewSheet,
  readSheet,
  reconciliationCSV,
  suggestedMapping,
  templateFor,
  type ImportRow,
  type Mapping,
  type Sheet,
} from './csv'
import { Dialog } from './Dialog'
import { memberUnits } from './UnitFilters'
import { multipleKinds } from './member'

type Props = {
  members: Member[]
  orgSettings?: OrgSettings
  onImport: (data: MemberInput) => Promise<Member | void>
  onClose: () => void
}
type Source = { sheet: Sheet; fields: Mapping }

function ColumnReview({
  source,
  orgSettings,
  onChange,
}: {
  source: Source
  orgSettings?: OrgSettings
  onChange: (source: Source) => void
}) {
  const { sheet, fields } = source
  return (
    <section aria-label="Column mapping">
      <h3>Match spreadsheet columns</h3>
      <p className="reg-info">
        Map each field once. Choose Ignore for unneeded columns. Map consent fields only when the source
        documents that specific permission. Applying columns resets selections.
      </p>
      <div className="reg-grid reg-mapping">
        {sheet.headers.map((header, i) => {
          const label = i + 1 + ' · ' + (header || 'Untitled column')
          return (
            <label key={i} className="reg-field">
              <span>{label}</span>
              <select
                aria-label={'Map column ' + label}
                value={fields[i]}
                onChange={(event) => {
                  const next = fields.slice()
                  next[i] = event.target.value as Mapping[number]
                  onChange({ sheet, fields: next })
                }}
              >
                <option value="">Ignore</option>
                {columns
                  .filter((column) => fields[i] === column || columnEnabled(column, orgSettings))
                  .map((column) => (
                    <option key={column} value={column}>
                      {columnLabel(column)}
                      {!columnEnabled(column, orgSettings) && ' (disabled)'}
                    </option>
                  ))}
              </select>
            </label>
          )
        })}
      </div>
    </section>
  )
}

export function ImportDialog({ members, orgSettings, onImport, onClose }: Props) {
  const listColumns = new Intl.ListFormat('en', { type: 'disjunction' }).format(
    multipleKinds.filter((kind) => columnEnabled(kind, orgSettings)),
  )
  const [rows, setRows] = useState<ImportRow[]>([])
  const [filename, setFilename] = useState('')
  const [source, setSource] = useState<Source>()
  const [editing, setEditing] = useState<Source>()
  const issue = editing && mappingError(editing.fields)
  const ignored = source?.sheet.headers.filter((_, i) => !source.fields[i]) ?? []
  const [busy, setBusy] = useState(false)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const selected = rows.filter((r) => !r.saved && !r.errors.length && r.selected)
  const saved = rows.filter((r) => r.saved).length

  function apply(next: Source) {
    const result = previewSheet(next.sheet, next.fields, members, orgSettings)
    setRows(result.rows.map((row) => ({ ...row, selected: !row.errors.length && !row.warnings.length })))
    setSource(next)
    setEditing(undefined)
    setError('')
  }

  async function load(file: File) {
    setRows([])
    setSource(undefined)
    setEditing(undefined)
    setError('')
    setReading(true)
    setFilename(file.name)
    try {
      if (file.size > 1_000_000) throw new Error('Choose a CSV file smaller than 1 MB.')
      const sheet = readSheet(await file.text())
      const fields = suggestedMapping(sheet)
      if (mappingError(fields)) setEditing({ sheet, fields })
      else apply({ sheet, fields })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not read this CSV file.')
    } finally {
      setReading(false)
    }
  }

  function update(row: number, patch: Partial<ImportRow>) {
    setRows((current) => current.map((r) => (r.row === row ? { ...r, ...patch } : r)))
  }

  async function run() {
    if (busy || !selected.length) return
    setBusy(true)
    setError('')
    for (const { data, row } of selected) {
      try {
        const result = await onImport(data)
        setSource(undefined)
        update(row, {
          saved: true,
          memberId: result ? membershipId(result) : undefined,
          selected: false,
          failure: undefined,
        })
      } catch (cause) {
        const failure = cause instanceof Error ? cause.message : 'Unable to import this record.'
        update(row, { failure })
        setError(
          `Stopped at row ${row}. ${failure} Check the directory before retrying or deselect that row to continue.`,
        )
        break
      }
    }
    setBusy(false)
  }

  return (
    <Dialog
      title="Import members"
      description="Review a CSV file before adding new profiles."
      busy={busy || reading}
      onClose={onClose}
    >
      <div className="reg-form">
        <div className="reg-body">
          <div className="reg-import-intro">
            <p className="reg-info">
              Use one row per person and YYYY-MM-DD dates. Include first name, surname, registration date
              and consent (yes or no). Members also need a signed name and date. Each saved profile gets
              a new ID.
            </p>
            <p className="reg-info">
              Separate multiple names in each {listColumns} cell with <strong>|</strong>. For example,
              enter <strong>Finance | Welfare</strong> for two committees. Use one zone
              {columnEnabled('branch', orgSettings) && ' and one branch'} per person.
            </p>
            <a
              download="member-template.csv"
              href={`data:text/csv;charset=utf-8,${encodeURIComponent(templateFor(orgSettings))}`}
            >
              <Download size={15} /> Download template
            </a>
          </div>
          {!saved && !editing && (
            <label className="reg-upload">
              <input
                type="file"
                accept=".csv,text/csv"
                disabled={busy || reading}
                aria-label="Choose CSV file"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0]
                  event.currentTarget.value = ''
                  if (file) void load(file)
                }}
              />
              <FileSpreadsheet size={24} />
              <strong>{reading ? 'Reading file…' : filename || 'Choose CSV file'}</strong>
              <span>{filename ? 'Click to replace file' : `Up to ${maxRows} records · 1 MB`}</span>
            </label>
          )}
          {editing && <ColumnReview source={editing} orgSettings={orgSettings} onChange={setEditing} />}
          {!editing && rows.length > 0 && (
            <>
              {source && (
                <div className="reg-map-bar">
                  <span>
                    {source.fields.length - ignored.length} of {source.fields.length} columns matched
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setError('')
                      setEditing(source)
                    }}
                  >
                    Review columns
                  </button>
                </div>
              )}
              {ignored.length > 0 && (
                <p className="reg-warning">Skipped columns · {ignored.join(', ')}</p>
              )}
              <div className="reg-summary" aria-live="polite">
                <strong>{rows.length} records</strong> · {selected.length} selected ·{' '}
                {rows.filter((r) => r.errors.length).length} blocked · {saved} imported
              </div>
              <p className="reg-info">
                {saved
                  ? 'Save the reconciliation CSV before closing. It links source rows and legacy IDs to new member IDs.'
                  : 'Check warnings before selecting a row. Correct errors in the original file. The reconciliation CSV shows row numbers, IDs and review notes.'}
              </p>
              {rows.some((r) => r.errors.some((error) => error.startsWith('Possible duplicate'))) && (
                <p className="reg-info">
                  Resolve very high confidence matches in the directory. For medium or high confidence
                  matches, register distinct people individually to document the exception.
                </p>
              )}
              <button
                type="button"
                className="reg-report"
                disabled={busy}
                onClick={() => download('member-reconciliation.csv', reconciliationCSV(rows))}
              >
                <Download size={15} />
                Download reconciliation CSV
              </button>
              <ul className="reg-rows">
                {rows.map(
                  ({ row, selected, data, errors, warnings, saved, failure, memberId, legacyId }) => (
                    <li key={row}>
                      <label>
                        <input
                          type="checkbox"
                          checked={selected || !!saved}
                          disabled={busy || !!saved || !!errors.length}
                          onChange={(event) => update(row, { selected: event.target.checked })}
                        />
                        <span>
                          <strong>
                            {row} ·{' '}
                            {[data.firstName, data.middleName, data.surname].filter(Boolean).join(' ')}
                          </strong>
                          {(legacyId || memberId) && (
                            <small className="reg-identity">
                              {legacyId && 'Legacy ID ' + legacyId}
                              {legacyId && memberId && ' → '}
                              {memberId}
                            </small>
                          )}
                          <small>{[data.phone, data.email].filter(Boolean).join(' · ')}</small>
                          {memberUnits.map(
                            (kind) =>
                              data[kind] && (
                                <small key={kind}>
                                  {columnLabel(kind)} · {unitNames(data, kind).join(', ')}
                                </small>
                              ),
                          )}
                          <small>
                            {data.status} · {data.registrationDate} ·{' '}
                            {data.contactConsent ? 'Messages allowed' : 'No messaging permission'}
                          </small>
                          {errors.length > 0 && <small className="reg-error">{errors.join(' ')}</small>}
                          {!saved && warnings.length > 0 && (
                            <small className="reg-caution">{warnings.join(' ')}</small>
                          )}
                          {failure && <small className="reg-error">{failure}</small>}
                        </span>
                        <b>
                          {saved
                            ? 'Imported'
                            : failure
                              ? 'Failed'
                              : errors.length
                                ? 'Blocked'
                                : warnings.length
                                  ? 'Review'
                                  : 'Ready'}
                        </b>
                      </label>
                    </li>
                  ),
                )}
              </ul>
            </>
          )}
        </div>
        {(issue || error) && (
          <div role="alert" className="reg-alert">
            {issue || error}
          </div>
        )}
        {editing ? (
          <footer className="reg-footer">
            <button
              type="button"
              onClick={() => {
                setEditing(undefined)
                if (!source) setFilename('')
              }}
            >
              {source ? 'Back' : 'Choose another file'}
            </button>
            <button
              type="button"
              className="reg-primary"
              disabled={!!issue}
              onClick={() => apply(editing)}
            >
              Apply columns
            </button>
          </footer>
        ) : (
          <footer className="reg-footer">
            <button type="button" onClick={onClose} disabled={busy || reading}>
              {saved ? 'Done' : 'Cancel'}
            </button>
            <button
              type="button"
              className="reg-primary"
              disabled={busy || !selected.length}
              onClick={run}
            >
              <Upload size={16} /> {busy ? 'Importing…' : `Import selected (${selected.length})`}
            </button>
          </footer>
        )}
      </div>
    </Dialog>
  )
}
