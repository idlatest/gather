import { api } from './api'
export async function logExport(
  report: string,
  format: 'CSV' | 'Excel' | 'Print' | 'Text' | 'JSON',
  count: number,
) {
  await api('reports/exports', { report, format, count })
}
