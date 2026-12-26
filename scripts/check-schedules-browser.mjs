import assert from 'node:assert/strict'

// Runs in the isolated local onboarding flow. Keep today's service intact.
export async function checkSchedules(page) {
  const button = (name) => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog')
  const name = 'Schedule rehearsal'
  const year = new Date().getUTCFullYear() + 1
  await button('Services').click()
  await button('New service').click()
  await dialog.locator('input[name=name]').fill(name)
  await dialog.locator('select[name=type]').selectOption('Special')
  await dialog.locator('select[name=frequency]').selectOption('monthly')
  await dialog.locator('input[name=date]').fill(year + '-01-31')
  await dialog.locator('input[name=count]').fill('3')
  await button('Schedule 3 services').waitFor()
  const dates = await dialog
    .locator('ol time')
    .evaluateAll((items) => items.map((item) => item.dateTime))
  assert.deepEqual(dates, [
    year + '-01-31',
    new Date(Date.UTC(year, 2, 0)).toISOString().slice(0, 10),
    year + '-03-31',
  ])
  const viewport = page.viewportSize()
  if (viewport) {
    await page.setViewportSize({ width: 340, height: 780 })
    assert(
      await dialog.locator('.dialog-inner').evaluate((el) => el.scrollWidth <= el.clientWidth),
      'Schedule dialog overflows on mobile',
    )
    await page.setViewportSize(viewport)
  }
  await button('Schedule 3 services').click()
  await dialog.waitFor({ state: 'hidden' })
  const rows = page.getByRole('row').filter({ hasText: name })
  await rows.nth(2).waitFor()
  assert.equal(await rows.count(), 3)
  await rows.first().getByRole('button', { name: 'Manage', exact: true }).click()
  await button('Cancel service').click()
  await dialog.getByRole('combobox').selectOption('following')
  await dialog.locator('textarea[name=reason]').fill('End of scheduling rehearsal')
  await dialog.getByRole('checkbox').check()
  await button('Cancel 3 services').click()
  await dialog.waitFor({ state: 'hidden' })
  await rows.first().waitFor({ state: 'hidden' })
  assert.equal(await rows.count(), 0)
  assert.equal(
    await page.evaluate(async () => (await (await fetch('/api/bootstrap')).json()).events.length),
    1,
  )
}
