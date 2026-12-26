import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defaultOrgSettings } from '../shared/organization'
import { matchesUnits, unitSummary } from '../src/features/registration/UnitFilters'
import { previewCSV, templateFor } from '../src/features/registration/csv'
import { cleanInput, initialValues, validate } from '../src/features/registration/member'

const header =
  'First name,Surname,Registration date,Consent,Signature,Signed date,Committees,Zone,Departments,Fellowships,Branch'
const row =
  'Mercy,Daniel,2024-02-29,yes,Mercy Daniel,2024-02-29,Finance | Welfare,South,Choir| Media ,Women | Young Adults,Central'

test('CSV preserves all memberships and the first assignment for older clients', () => {
  const { rows, ignored } = previewCSV([header, row].join('\n'), [])
  assert.deepEqual(ignored, [])
  const { data, errors } = rows[0]
  assert.deepEqual(errors, [])
  assert.equal(data.committee, 'Finance')
  assert.deepEqual(data.additionalCommittees, ['Welfare'])
  assert.equal(data.department, 'Choir')
  assert.deepEqual(data.additionalDepartments, ['Media'])
  assert.equal(data.fellowship, 'Women')
  assert.deepEqual(data.additionalFellowships, ['Young Adults'])
  const member = { ...data, id: 'CH-000001' }
  assert.equal(
    matchesUnits(member, {
      committee: 'Welfare',
      department: 'Media',
      fellowship: 'Young Adults',
      zone: 'South',
      branch: 'Central',
    }),
    true,
  )
  assert.equal(matchesUnits(member, { committee: 'Welfare', department: 'Ushering' }), false)
  assert.equal(
    unitSummary(member),
    'Finance, Welfare · South · Choir, Media · Women, Young Adults · Central',
  )
})

test('normalization promotes remaining names, supports explicit clearing, and rejects duplicate or oversized assignments', () => {
  const value = {
    ...initialValues(),
    committee: '  ',
    additionalCommittees: [' Planning   Team ', ' Welfare ', ' '],
  }
  const clean = cleanInput(value)
  assert.equal(clean.committee, 'Planning Team')
  assert.deepEqual(clean.additionalCommittees, ['Welfare'])
  const cleared = cleanInput({ ...value, additionalCommittees: [] })
  assert.equal(cleared.committee, undefined)
  assert.deepEqual(cleared.additionalCommittees, [])
  assert.match(validate({ ...clean, additionalCommittees: ['planning   TEAM'] }).committee!, /only once/)
  assert.match(validate({ ...clean, additionalDepartments: ['D'.repeat(121)] }).department!, /120/)
  const names = Array.from({ length: 50 }, (_, i) => 'Group ' + i)
  assert.equal(validate({ ...clean, additionalCommittees: names.slice(1) }).committee, undefined)
  assert.match(validate({ ...clean, additionalCommittees: names }).committee!, /50/)
})

test('CSV blocks malformed memberships, duplicate names, and multiple branch or zone assignments', () => {
  for (const [value, message] of [
    [row.replace('Finance | Welfare', 'Ｆinance | finance'), /each committee only once/],
    [row.replace('Choir| Media', 'Choir||Media'), /each department name/],
    [row.replace('Central', 'Central|East'), /one branch/],
    [row.replace('South', 'South|West'), /one zone/],
    [row.replace('Young Adults', 'A'.repeat(121)), /each fellowship name/],
  ] as const) {
    const { rows } = previewCSV([header, value].join('\n'), [])
    assert.match(rows[0].errors.join(' '), message)
  }
})

test('disabled categories are omitted from the template and blocked explicitly on import', () => {
  const settings = { ...defaultOrgSettings, department: false, branch: false, fellowship: false }
  const template = templateFor(settings)
  assert.doesNotMatch(template, /department|branch|fellowship/)
  assert.match(template, /committee,zone/)
  const { rows } = previewCSV([header, row].join('\n'), [], settings)
  const { data, errors } = rows[0]
  assert.equal(errors.length, 3)
  assert.ok(errors.every((error) => error.includes('disabled')))
  assert.equal(data.department, undefined)
  assert.deepEqual(data.additionalCommittees, ['Welfare'])
  assert.equal(
    unitSummary({ ...data, id: '1', department: 'Choir' }, settings),
    'Finance, Welfare · South',
  )
})
