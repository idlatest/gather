// Use a fresh synthetic database and Chrome profile. No configured church services are used.
import { checkImport } from './check-import-browser.mjs'
import { checkCare } from './check-care-browser.mjs'
import { checkInsights } from './check-insights-browser.mjs'
import { checkServiceReport } from './check-service-browser.mjs'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import fastifyStatic from '@fastify/static'
import { resolve } from 'node:path'
import { createApp } from '../server/app.ts'
const app = await createApp({ sqlitePath: ':memory:', env: { NODE_ENV: 'test', GATHER_MODE: 'demo' } })
let browser, page
const errors = []
try {
  await app.register(fastifyStatic, { root: resolve('dist/client'), wildcard: false })
  const url = await app.listen({ port: 0, host: '127.0.0.1' })
  browser = await chromium.launch(
    process.env.CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH }
      : { channel: 'chrome' },
  )
  const context = await browser.newContext()
  await context.setOffline(false)
  page = await context.newPage()
  page.on('response', (r) => {
    if (r.status() >= 400) console.log(new URL(r.url()).pathname, r.status())
  })
  page.on('pageerror', (err) => errors.push(err.message))
  await page.goto(url)
  await page.getByText('Attendance trends').waitFor()
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, undefined, { timeout: 12000 })
  for (const width of [1440, 1024, 390, 340]) {
    await page.setViewportSize({ width, height: 850 })
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'Layout overflow at ' + width,
    )
  }
  await page.getByRole('button', { name: 'Check in', exact: true }).click()
  await page.getByLabel('Service', { exact: true }).waitFor()
  const chosen = await page.getByLabel('Service', { exact: true }).inputValue()
  await context.setOffline(true)
  await page.getByText(/Offline check-in ·/).waitFor()
  await page.getByRole('button', { name: 'Manual check-in' }).click()
  const search = page.getByPlaceholder('Enter a name or member ID…')
  await search.fill('CH-000001')
  const number = (await page.locator('.match-list small').first().innerText()).split(' · ')[0]
  assert.match(number, /^COC-[2-9]{4}-[A-HJ-NP-Z]{2}$/)
  await search.fill(number.toLowerCase())
  await page.getByRole('button', { name: 'Check in', exact: true }).click()
  await page.getByText('Pending', { exact: true }).waitFor()
  await page.reload()
  await page.getByText('Pending', { exact: true }).waitFor()
  assert.equal(await page.getByLabel('Service', { exact: true }).inputValue(), chosen)
  await context.setOffline(false)
  await page.getByRole('button', { name: 'Sync status · All synced' }).waitFor()
  const data = await page.evaluate(() => fetch('/api/bootstrap').then((r) => r.json()))
  assert.equal(
    data.attendance.filter((r) => r.memberId === 'CH-000001' && r.eventId === chosen).length,
    1,
  )
  // Check the actual Chromium print layout and PDF in memory. The preview
  // contains synthetic membership credentials, so do not save the PDF.
  const count = data.members.filter(
    (m) => m.department === 'Choir' && !['Visitor', 'Transferred', 'Exited'].includes(m.status),
  ).length
  assert(count > 10, 'Expected enough choir members for multiple pages')
  const button = (name) => page.getByRole('button', { name, exact: true })
  await page.setViewportSize({ width: 1440, height: 900 })
  await button('Members').click()
  await button('Print cards').click()
  await page.getByLabel('Card department').selectOption('Choir')
  await button('Select matches').click()
  await button('Prepare cards').click()
  await button('Print A4 sheets').waitFor()
  await page.emulateMedia({ media: 'print' })
  const sizes = await page.locator('.bulk-sheet').evaluateAll((sheets) =>
    sheets.map(
      (sheet) =>
        [...sheet.querySelectorAll('.bulk-card')].filter((card) => {
          const { width, height } = card.getBoundingClientRect()
          // 86 × 54 mm at 96 CSS pixels per inch.
          return (
            Math.abs(width - 325) < 2 && Math.abs(height - 204) < 2 && card.querySelector('.bulk-qr')
          )
        }).length,
    ),
  )
  const pages = Math.ceil(count / 10)
  assert.deepEqual(
    sizes,
    Array.from({ length: pages }, (_, i) => Math.min(10, count - 10 * i)),
  )
  assert.equal(await page.locator('.workspace').isVisible(), false, 'Directory visible in print')
  const pdf = (await page.pdf({ printBackground: true, preferCSSPageSize: true })).toString('latin1')
  assert.equal(pdf.match(/\/Type\s*\/Page\b/g)?.length, pages, 'Unexpected number of printed pages')
  const box = pdf.match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)/)
  assert(
    box && Math.abs(Number(box[1]) - 595) < 3 && Math.abs(Number(box[2]) - 842) < 3,
    'Expected A4 portrait',
  )
  await page.emulateMedia({ media: 'screen' })
  await button('Close').click()
  // Check that the new controls remain usable on phones and smaller laptops.
  for (const width of [1024, 360, 340]) {
    await page.setViewportSize({ width, height: 800 })
    assert(
      await page
        .locator('.member-filters select')
        .evaluateAll((fields) => fields.every((field) => field.clientWidth >= 130)),
      'Collapsed directory filters at ' + width,
    )
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'Directory overflow at ' + width,
    )
  }
  await page.setViewportSize({ width: 1100, height: 860 })
  await button('Reports').click()
  await button('Compare').click()
  await page.getByRole('heading', { name: 'Attendance comparison' }).waitFor()
  assert(
    await page.locator('.report-nav').evaluate((n) => n.scrollWidth <= n.clientWidth + 1),
    'Hidden report tabs',
  )
  await page.setViewportSize({ width: 340, height: 800 })
  assert(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'Comparison overflow',
  )
  await button('Save view').click()
  await button('Remove saved view').click()
  await button('Participation').click()
  await page.getByRole('button', { name: /^Check-ins .*View people/ }).click()
  const selection = page.getByRole('dialog', { name: 'Check-ins' })
  await selection.getByRole('checkbox').first().check()
  await selection.getByRole('button', { name: 'Show selected (1)' }).click()
  assert.equal(await selection.getByRole('checkbox').count(), 1)
  await selection.getByRole('button', { name: 'Prepare message' }).click()
  await page.getByText('1 selected for this message').waitFor()
  await page.setViewportSize({ width: 1440, height: 900 })
  console.log('Directory filters, comparison views and scoped audience selection passed.')
  await checkServiceReport(page, data)
  await checkCare(page)
  const imported = await checkImport(page)
  await button('Messages').click()
  await page.getByText('Rehearsal only').waitFor()
  await page.getByLabel('Message text').fill('Welcome to the training service.')
  await button('Preview audience').click()
  await page.getByText('Review recipients').click()
  await page.getByText('Ada Example · ' + imported.publicId, { exact: true }).waitFor()
  assert.equal(await button('Schedule live message').count(), 0)
  await page.setViewportSize({ width: 340, height: 780 })
  assert(
    await page
      .locator('.msg-page')
      .evaluate(
        (node) =>
          node.scrollWidth <= node.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth,
      ),
    'Message layout overflow',
  )
  await button('Save rehearsal').click()
  await page.locator('.msg-history').getByText('Rehearsal', { exact: true }).waitFor()
  const history = await page.evaluate(() => fetch('/api/messages').then((r) => r.json()))
  assert(!history.enabled && history.batches.length === 1 && !history.batches[0].live)
  assert(!JSON.stringify(history).includes(imported.email))
  await page.setViewportSize({ width: 1440, height: 900 })
  console.log('Narrow message layout, recipient review and rehearsal passed.')
  await checkInsights(page)
  assert.deepEqual(errors, [])
  console.log('Bulk printing passed for ' + count + ' cards on ' + pages + ' A4 sheets.')
  console.log('Desktop and mobile widths, offline reload, and reconnection passed.')
} catch (error) {
  console.error('Browser errors:', errors)
  if (page)
    console.error(
      'Synthetic page:',
      (
        await page
          .locator('body')
          .innerText({ timeout: 3000 })
          .catch(() => '')
      ).slice(0, 1600),
    )
  throw error
} finally {
  await browser?.close()
  await app.close()
}
