import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { strFromU8, unzipSync } from 'fflate'

// Compare the exported register to the independent, unmodified demo roster.
export async function checkServiceReport(page, data) {
  assert(data.demo && data.user.role === 'admin')
  const button = (name) => page.getByRole('button', { name, exact: true })
  const today = new Date(Date.now() + 3600000).toISOString().slice(0, 10)
  const service = data.events
    .filter((e) => e.date < today && e.name === 'Sunday Worship')
    .sort((a, b) => b.date.localeCompare(a.date))[0]
  const checkedIn = new Set(
    data.attendance.filter((r) => r.eventId === service.id).map((r) => r.memberId),
  )
  const present = data.members.filter((m) => m.status !== 'Visitor' && checkedIn.has(m.id))
  const expected = new Set(present.map((m) => m.publicId))
  assert(expected.size > 50, 'Expected a multi-page Sunday register')
  function checkRegister(text, format) {
    const ids = text.match(/COC-[2-9]{4}-[A-HJ-NP-Z]{2}/g) ?? []
    assert.equal(ids.length, expected.size, format + ' register size')
    assert.equal(new Set(ids).size, ids.length, format + ' contains duplicate entries')
    assert(
      ids.every((id) => expected.has(id)),
      format + ' includes someone outside the filter',
    )
    assert(
      !/CH-\d+|@example|0800000\d{4}|qrHash|scan-service-/.test(text),
      format + ' exposes private fields',
    )
  }
  async function download(label, extension) {
    const [file] = await Promise.all([page.waitForEvent('download'), button(label).click()])
    assert(file.suggestedFilename().endsWith(extension))
    return readFile(await file.path())
  }

  await button('Services').click()
  await button('Past services').click()
  const sunday = page.getByRole('row').filter({ hasText: service.name }).first()
  await sunday.getByRole('button', { name: 'View report', exact: true }).click()
  const report = page.locator('.service-report')
  await report.getByRole('heading', { name: service.name }).first().waitFor()
  assert.equal(new URL(page.url()).hash, '#reports/service/' + service.id)
  assert.equal(await page.getByLabel('Report service').inputValue(), service.id)
  const times = report.getByRole('figure', { name: 'Check-ins by time' })
  const mix = report.getByRole('figure', { name: 'Members and visitors present' })
  assert(
    await times
      .locator('.report-rule span')
      .evaluateAll(
        (labels) =>
          labels.length > 0 &&
          labels.every(
            (label) => label.clientHeight <= parseFloat(getComputedStyle(label).lineHeight) + 1,
          ),
      ),
    'An arrival chart axis label wraps across lines',
  )
  assert((await times.getByRole('button', { name: /Peak/ }).count()) > 0)
  const first = times.getByRole('button').first()
  await first.click()
  assert.equal(await first.getAttribute('aria-pressed'), 'true')
  assert.equal(await times.locator('figcaption').innerText(), await first.getAttribute('aria-label'))
  const originalMix = await mix.innerText()
  await report.getByRole('button', { name: /^Members present · / }).click()
  assert.equal(await page.getByLabel('Register status').inputValue(), 'present')
  const heading = report.getByRole('heading', { name: 'Attendance register', exact: true })
  await page.waitForFunction(
    (h) => document.activeElement === h && h.getBoundingClientRect().top < innerHeight,
    await heading.elementHandle(),
  )
  const search = page.getByLabel('Search register')
  await search.fill(present[0].publicId)
  await report.getByText(present[0].publicId, { exact: true }).first().waitFor()
  assert.equal(await mix.innerText(), originalMix, 'Register search changed the service summary')
  await search.clear()
  await page.setViewportSize({ width: 340, height: 780 })
  assert(
    await report.evaluate(
      (node) =>
        document.documentElement.scrollWidth <= innerWidth && node.scrollWidth <= node.clientWidth + 1,
    ),
    'Service report overflows on mobile',
  )
  await page.setViewportSize({ width: 1440, height: 900 })
  const csv = await download('Export CSV', '.csv')
  checkRegister(csv.toString('utf8'), 'CSV')
  const workbook = unzipSync(await download('Export Excel', '.xlsx'))
  assert.match(strFromU8(workbook['xl/workbook.xml']), /name="Register"/)
  assert(workbook['xl/worksheets/sheet2.xml'])
  checkRegister(
    Object.values(workbook)
      .map((part) => strFromU8(part))
      .join('\n'),
    'Excel',
  )

  await button('Print or save PDF').waitFor()
  await page.emulateMedia({ media: 'print' })
  const printed = page.locator('.service-print-register')
  await printed.waitFor()
  checkRegister(await printed.innerText(), 'Print')
  assert.equal(await page.locator('.sidebar').isVisible(), false)
  const pdf = await page.pdf({ printBackground: true, preferCSSPageSize: true })
  assert(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length > 1, 'Expected a multi-page PDF')
  await page.emulateMedia({ media: 'screen' })
  await page.getByLabel('Register status').selectOption('summary')
  const summary = (await download('Export CSV', '.csv')).toString('utf8')
  assert.match(summary, /Total present/)
  assert.doesNotMatch(summary, /Membership number|COC-[2-9]{4}-/)
  await page.emulateMedia({ media: 'print' })
  assert.equal(await report.locator('table').count(), 0)
  assert(
    (await times.isVisible()) && (await mix.isVisible()),
    'Summary printout omitted the service charts',
  )
  await page.emulateMedia({ media: 'screen' })
  console.log('Service selection, mobile layout, filtered CSV, Excel and multi-page PDF passed.')
}
