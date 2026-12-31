import assert from 'node:assert/strict'
import { test } from 'node:test'
import { strFromU8, unzipSync } from 'fflate'
import { JSDOM } from 'jsdom'
import { serviceWorkbook } from '../src/lib/service-workbook'

test('service workbook preserves literal names and numeric totals with filterable, frozen registers', async () => {
  const file = await serviceWorkbook([
    {
      name: 'Summary',
      rows: [
        ['Service attendance', 'Value'],
        ['Total present', 2],
      ],
    },
    {
      name: 'Register',
      rows: [
        ['Name', 'Membership number'],
        ['=1+2', 'COC-4827-KM'],
        ['Chidị & Àdá', 'COC-6359-AT'],
      ],
    },
  ])
  assert.equal(file.type, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()))
  const xml = (path: string) =>
    new JSDOM(strFromU8(files['xl/' + path + '.xml']), { contentType: 'application/xml' }).window
      .document
  const tabs = xml('workbook').querySelectorAll('sheet')
  assert.deepEqual(
    Array.from(tabs, (s) => s.getAttribute('name')),
    ['Summary', 'Register'],
  )
  const summary = xml('worksheets/sheet1')
  assert.equal(summary.querySelector('c[r="B2"] v')?.textContent, '2')
  assert.equal(summary.querySelector('autoFilter'), null)
  const register = xml('worksheets/sheet2')
  assert.equal(register.querySelector('autoFilter')?.getAttribute('ref'), 'A1:B3')
  assert.equal(register.querySelector('pane')?.getAttribute('state'), 'frozen')
  assert.equal(register.querySelector('f'), null)
  const strings = xml('sharedStrings').querySelectorAll('si')
  const text = (cell: string) => {
    const node = register.querySelector('c[r="' + cell + '"]')
    assert.equal(node?.getAttribute('t'), 's')
    return strings[Number(node?.textContent)].textContent
  }
  assert.equal(text('A2'), '=1+2')
  assert.equal(text('A3'), 'Chidị & Àdá')
  assert.equal(text('B3'), 'COC-6359-AT')
})
