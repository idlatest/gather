import writeExcelFile, { type Cell } from 'write-excel-file/universal-single-thread'

type ReportSheet = { name: string; rows: (string | number)[][] }

const header = {
  backgroundColor: '#116953',
  textColor: '#FFFFFF',
  fontWeight: 'bold',
  height: 24,
} as const

export async function serviceWorkbook(sheets: ReportSheet[]): Promise<Blob> {
  const workbook = sheets.map(({ name, rows }) => {
    const summary = name === 'Summary'
    const columns = rows[0].map(() => ({ width: 14 }))
    const data = rows.map((row, i) =>
      row.map((value, j): Cell => {
        const column = columns[j]
        const width = String(value).length + (i === 0 ? 6 : 3)
        column.width = Math.max(column.width, Math.min(width, summary ? 72 : 48))
        const style = i === 0 ? header : i % 2 === 0 ? { backgroundColor: '#EFF7F4' } : {}
        // Keep names and IDs literal, even when they resemble formulas or numbers.
        return typeof value === 'number'
          ? { value, type: Number, ...style }
          : { value, type: String, wrap: true, ...style }
      }),
    )
    return {
      sheet: name,
      data,
      columns,
      orientation: columns.length > 4 ? ('landscape' as const) : undefined,
      stickyRowsCount: 1,
      showGridLines: false,
      autoFilter: !summary &&
        rows.length > 1 && {
          from: { row: 1, column: 1 },
          to: { row: rows.length, column: columns.length },
        },
    }
  })
  return writeExcelFile(workbook).toBlob()
}
