import assert from 'node:assert/strict'
import { test } from 'node:test'
import Papa from 'papaparse'
import type { MemberInput } from '../shared/types'
import {
  mappingError,
  previewCSV,
  previewSheet,
  readSheet,
  reconciliationCSV,
  suggestedMapping,
  template,
  type Mapping,
} from '../src/features/registration/csv'

const header = 'Legacy ID,Given name,Family name,Joining date,Data consent,Membership status,Mobile'
const custom = [
  'Card reference,Call name,Last name,Date joined,Declaration,Status,Mobile',
  '0001,Ivy,Example,2024-01-01,yes,Visitor,',
  '0002,John,Sample,2024-01-01,,Visitor,08000000000',
].join('\n')

test('common headings preserve original row numbers while keeping old IDs outside the profile', () => {
  const { rows, ignored } = previewCSV(
    [
      '\uFEFFMember No.,Given Name,Family Name,Joining Date,Data Consent,Signed Name,Date Signed,Mobile,Communication Consent,Campus,role,qrHash,publicId',
      '',
      '00042,Ada,Example,2024-01-05,Yes,Ada Example,2024-01-05,08000100001,no,Central,admin,fake,COC-4827-KM',
      '',
      '420,Ada,Example,2024-01-05,Yes,Ada Example,2024-01-05,08000100002,yes,Central,admin,fake,COC-4827-KM',
    ].join('\r\n'),
    [],
  )
  assert.deepEqual(ignored, ['role', 'qrHash', 'publicId'])
  assert.equal(rows[0].row, 3)
  assert.equal(rows[1].row, 5)
  assert.equal(rows[0].legacyId, '00042')
  assert.deepEqual(rows[0].errors, [])
  assert.equal(rows[0].data.branch, 'Central')
  assert.equal(rows[0].data.phone, '08000100001')
  assert.equal(rows[0].data.contactConsent, false)
  for (const key of ['legacyId', 'id', 'role', 'qrHash', 'publicId']) assert.ok(!(key in rows[0].data))
  assert.equal(rows[1].data.contactConsent, true)
  assert.match(rows[1].errors.join(' '), /duplicate of row 3/)
})

test('CSV keeps origin separate from residence and accepts Distant Member as a registration type', () => {
  const headers = template.trim().split(',')
  for (const column of ['state', 'stateOfOrigin', 'lga']) assert.ok(headers.includes(column))
  const { rows, ignored } = previewCSV(
    [
      'firstName,surname,registrationDate,consent,signature,signedDate,Registration Type,Status,State of Residence,State of Origin,Local Government Area',
      'Ivy,Example,2024-01-01,yes,Ivy Example,2024-01-01,distant member,,Lagos,Enugu, Enugu   North ',
      'Ada,Sample,2024-01-01,yes,Ada Sample,2024-01-01,,,Edo,,',
      'John,Sample,2024-01-01,yes,,,,Visitor,,,',
      'Peter,Example,2024-01-01,yes,,,Distant Member,Visitor,,,',
    ].join('\n'),
    [],
  )
  const [distant, existing, visitor, conflict] = rows
  assert.deepEqual(ignored, [])
  assert.deepEqual([...distant.errors, ...existing.errors, ...visitor.errors], [])
  assert.equal(distant.data.registrationType, 'Distant Member')
  assert.equal(distant.data.status, 'Active Member')
  assert.equal(distant.data.state, 'Lagos')
  assert.equal(distant.data.stateOfOrigin, 'Enugu')
  assert.equal(distant.data.lga, 'Enugu North')
  assert.equal(existing.data.registrationType, 'Existing Member')
  assert.equal(existing.data.stateOfOrigin, undefined)
  assert.equal(existing.data.lga, undefined)
  assert.equal(visitor.data.registrationType, 'First-Time Visitor')
  assert.match(conflict.errors.join(' '), /Visitor type and status disagree/)
  assert.doesNotMatch(reconciliationCSV([{ ...distant, selected: true }]), /Lagos|Enugu/)
})

test('origin headers resolve consistently and duplicate LGA mappings require review', () => {
  const sheet = readSheet(
    'State,State of Origin,L.G.A.,Local Government Area of Origin,Local Goverment Area\nLagos,Enugu,,,',
  )
  const fields = suggestedMapping(sheet)
  assert.deepEqual(fields, ['state', 'stateOfOrigin', 'lga', 'lga', 'lga'])
  assert.match(mappingError(fields)!, /only once.*Local government area of origin/)
})

test('mapping needs explicit declaration data, unique fields and approved registration keys', () => {
  const sheet = readSheet(custom)
  const fields = suggestedMapping(sheet)
  assert.match(mappingError(fields)!, /First name/)
  fields[1] = 'firstName'
  assert.match(mappingError(fields)!, /Privacy declaration/)
  fields[0] = fields[4] = 'consent'
  assert.match(mappingError(fields)!, /only once/)
  fields[0] = 'legacyId'
  const { rows } = previewSheet(sheet, fields, [])
  assert.deepEqual(rows[0].errors, [])
  assert.equal(rows[0].data.contactConsent, false)
  assert.match(rows[1].errors.join(' '), /privacy declaration/)
  for (const key of ['id', 'reason', 'role', 'duplicateOverrideReason'])
    assert.throws(
      () => previewSheet(sheet, [key, ...fields.slice(1)] as Mapping, []),
      /selected columns/,
    )
  assert.throws(() => previewSheet(sheet, fields.slice(1), []), /selected columns/)
  assert.throws(() => readSheet(custom.replace('Sample', 'Sam\u0000ple')), /UTF-8/)
  assert.throws(() => readSheet('x,'.repeat(100) + 'x\nvalue'), /100 columns/)
})

test('duplicate legacy IDs block every match and malformed rows never supply an ID', () => {
  const { rows } = previewCSV(
    [
      header,
      '009,Jean,Example,2024-01-01,yes,Visitor,08000100001',
      ' 009 ,Paul,Sample,2024-01-01,yes,Visitor,08000100002',
      ',Theo,Sample,2024-01-01,yes,Visitor,08000100003',
      '004,Mary,Sample,2024-01-01,yes,Visitor,08000100004,extra',
    ].join('\n'),
    [],
  )
  assert.match(rows[0].errors.join(' '), /Legacy ID repeated on row 3/)
  assert.match(rows[1].errors.join(' '), /Legacy ID repeated on row 2/)
  assert.match(rows[2].warnings.join(' '), /No legacy ID/)
  assert.match(rows[3].errors.join(' '), /Column count/)
  assert.equal(rows[3].legacyId, undefined)
})

test('unsafe legacy values are blocked and omitted from the spreadsheet report', () => {
  for (const id of [
    '=2+2',
    '+55',
    ' -2',
    '@sheet',
    "'literal",
    '＝42',
    'A\tB',
    'A\u200bB',
    'x'.repeat(121),
  ]) {
    const { rows } = previewCSV(
      header + '\n' + id + ',Elle,Sample,2024-01-01,yes,Visitor,08000100005',
      [],
    )
    assert.match(rows[0].errors.join(' '), /Check the legacy ID/)
    assert.equal(rows[0].legacyId, undefined)
    const report = reconciliationCSV([{ ...rows[0], legacyId: id, selected: false }])
    assert.equal(Papa.parse<string[]>(report).data[1][1], '')
  }
})

test('reconciliation exports only confirmed IDs and excludes names, phones and raw failure details', () => {
  const row = previewCSV(header + '\n0007,Elle,Sample,2024-01-01,yes,Visitor,08000100005', []).rows[0]
  const report = reconciliationCSV([
    { ...row, selected: false, saved: true, memberId: 'CH-000024' },
    { ...row, row: 4, legacyId: 'old,"7"', selected: true, failure: 'Sensitive error' },
    { ...row, row: 5, legacyId: '0008', selected: false, errors: ['Check the email.'] },
    { ...row, row: 6, legacyId: '0009', selected: true },
    { ...row, row: 7, legacyId: '0010', selected: false },
  ])
  assert.doesNotMatch(report, /Sensitive|Elle|Sample|08000100005/)
  assert.deepEqual(Papa.parse<string[]>(report).data, [
    ['sourceRow', 'legacyId', 'memberId', 'status', 'notes'],
    ['2', '0007', 'CH-000024', 'Imported', ''],
    ['4', 'old,"7"', '', 'Failed', 'Check the directory before retrying.'],
    ['5', '0008', '', 'Blocked', 'Check the email.'],
    ['6', '0009', '', 'Selected', ''],
    ['7', '0010', '', 'Skipped', ''],
  ])
})

test('reviewing mapped columns preserves manual selection on Back and locks IDs after a save', async (t) => {
  const { JSDOM } = await import('jsdom')
  const { window } = new JSDOM('<html><body></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  })
  window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  window.HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
  Object.assign(globalThis, {
    window,
    document: window.document,
    HTMLElement: window.HTMLElement,
    Node: window.Node,
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
  })
  const { createElement } = await import('react')
  const { render, screen, cleanup } = await import('@testing-library/react')
  const { default: userEvent } = await import('@testing-library/user-event')
  const { ImportDialog } = await import('../src/features/registration/ImportDialog')
  const user = userEvent.setup({ document: window.document })
  t.after(() => {
    cleanup()
    window.close()
  })
  const saved: MemberInput[] = []
  render(
    createElement(ImportDialog, {
      members: [],
      onClose() {},
      onImport: async (data) => {
        saved.push(data)
        return { ...data, id: 'CH-000024', publicId: 'COC-4827-KM', qrHash: 'hidden' }
      },
    }),
  )
  const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
  await user.upload(
    screen.getByLabelText('Choose CSV file'),
    new window.File([custom], 'list.csv', { type: 'text/csv' }),
  )
  await screen.findByText('Match spreadsheet columns')
  assert.equal(button('Apply columns').disabled, true)
  await user.selectOptions(screen.getByLabelText(/Map column 1/), 'legacyId')
  await user.selectOptions(screen.getByLabelText(/Map column 2/), 'firstName')
  await user.selectOptions(screen.getByLabelText(/Map column 5/), 'consent')
  await user.click(button('Apply columns'))
  const [review, blocked] = screen.getAllByRole('checkbox') as HTMLInputElement[]
  assert.equal(review.checked, false)
  assert.equal(blocked.disabled, true)
  await user.click(review)
  await user.click(button('Review columns'))
  await user.click(button('Back'))
  await user.click(button('Import selected (1)'))
  await screen.findByText('Legacy ID 0001 → COC-4827-KM')
  assert.equal(saved.length, 1)
  assert.ok(!('legacyId' in saved[0]))
  assert.equal(screen.queryByText('Review columns'), null)
  assert.equal(button('Download reconciliation CSV').disabled, false)
})
