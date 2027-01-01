import { checkIntelligence, checkUnitAnswers } from './check-intelligence-browser.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// Operates only against the synthetic in-memory demonstration workspace.
export async function checkInsights(page) {
  const button = (name) => page.getByRole('button', { name, exact: true })
  const heading = (name) => page.getByRole('heading', { name, exact: true })
  const mobile = async (selector) => {
    await page.setViewportSize({ width: 340, height: 780 })
    assert(
      await page.evaluate((selector) => {
        const node = document.querySelector(selector)
        return (
          document.documentElement.scrollWidth <= innerWidth && node.scrollWidth <= node.clientWidth + 1
        )
      }, selector),
      'Narrow layout overflow in ' + selector,
    )
    await page.setViewportSize({ width: 1440, height: 900 })
  }
  await button('Overview').click()
  await button('Review engagement').click()
  await heading('Sunday participation').waitFor()
  const find = page.getByLabel('Search name or member ID…')
  await find.fill('CH-000004')
  const row = page.locator('.eng-row')
  const number = (await row.innerText()).match(/COC-[2-9]{4}-[A-HJ-NP-Z]{2}/)?.[0]
  assert.ok(number)
  await find.fill(number)
  await row.getByRole('button', { name: /Show dates for/ }).click()
  assert.equal(await row.locator('.eng-evidence time').count(), 18)
  await mobile('.eng-panel')
  await button('Review task').click()
  await page.getByRole('dialog', { name: 'Review follow-up' }).waitFor()
  await button('Close').click()
  await find.fill('')
  await button('Extended absence').click()
  assert.equal(
    await page.getByLabel('Attendance pattern', { exact: true }).inputValue(),
    'Extended absence',
  )
  await button('Retention').click()
  await heading('Return visits').waitFor()
  await page.getByLabel('Return window').selectOption('60')
  await button('First-time visitors').click()
  await mobile('.retention-panel')
  const [csv] = await Promise.all([
    page.waitForEvent('download'),
    button('Export retention CSV').click(),
  ])
  assert.match(csv.suggestedFilename(), /^retention-60-days-.*\.csv$/)
  assert.doesNotMatch(
    await readFile(await csv.path(), 'utf8'),
    /CH-\d+|COC-[2-9]{4}-[A-HJ-NP-Z]{2}|@example|Emmanuel Sunday/,
  )
  await checkIntelligence(page)
  await button('Leadership').click()
  const picker = page.getByLabel('Saved leadership report')
  await picker.waitFor()
  const monthly = await picker.locator('option').filter({ hasText: 'Monthly' }).getAttribute('value')
  await picker.selectOption(monthly)
  await heading('Monthly leadership report').waitFor()
  await mobile('.leadership-paper')
  await button('Regenerate').click()
  await button('Save new version').click()
  await page
    .locator('.leadership-paper')
    .getByText(/Version 2/)
    .waitFor()
  const [file] = await Promise.all([page.waitForEvent('download'), button('Download report').click()])
  assert.equal(file.suggestedFilename(), 'leadership-' + monthly + '-v2.txt')
  const content = await readFile(await file.path(), 'utf8')
  assert.match(content, /Monthly leadership report/)
  assert.match(content, /Suggested actions/)
  assert.doesNotMatch(content, /CH-\d+|COC-[2-9]{4}-[A-HJ-NP-Z]{2}|@example|Emmanuel Sunday/)
  await page.emulateMedia({ media: 'print' })
  assert.equal(await page.locator('.leadership-paper').isVisible(), true)
  assert.equal(await page.locator('.sidebar').isVisible(), false)
  assert.equal(await page.locator('.leadership-tools').isVisible(), false)
  const pdf = (await page.pdf({ printBackground: true, preferCSSPageSize: true })).toString('latin1')
  assert.equal(
    pdf.match(/\/Type\s*\/Page\b/g)?.length,
    1,
    'Expected a single page for the sample report',
  )
  await page.emulateMedia({ media: 'screen' })
  await button('Date range').click()
  const start = page.getByLabel('Start date', { exact: true })
  const end = page.getByLabel('End date', { exact: true })
  await start.fill('2024-02-28')
  await end.fill('2024-03-03')
  await button('Apply dates').click()
  await heading('Custom leadership report').waitFor()
  assert.equal(await button('Regenerate').count(), 0)
  await mobile('.leadership-tools')
  const [custom] = await Promise.all([page.waitForEvent('download'), button('Download report').click()])
  assert.equal(custom.suggestedFilename(), 'leadership-2024-02-28-to-2024-03-03.txt')
  assert.match(await readFile(await custom.path(), 'utf8'), /28 Feb – 3 Mar 2024/)
  await end.fill('2024-02-27')
  assert(await button('Apply dates').isDisabled())
  assert.equal(await button('Download report').count(), 0)
  await button('Saved reports').click()
  assert.equal(await picker.inputValue(), monthly)
  await picker.selectOption(
    await picker.locator('option').filter({ hasText: 'Weekly' }).getAttribute('value'),
  )
  await heading('Weekly leadership report').waitFor()

  // Attempt to reopen the same deep link under a unit-scoped login.
  await button('Account and sign out').click()
  await button('Sign out').click()
  await page.locator('input[name=username]').fill('leader')
  await page.locator('input[name=password]').fill('demo-church')
  await button('Sign in').click()
  await heading('Member participation').waitFor()
  assert.equal(await button('Engagement').count(), 0)
  assert.equal(await button('Leadership').count(), 0)
  await checkUnitAnswers(page)
  await button('Retention').click()
  await page
    .getByText(/Assigned unit only/)
    .first()
    .waitFor()
  console.log(
    'Engagement evidence, scoped retention and CSV, weekly and monthly reports, versioning and PDF passed.',
  )
}
