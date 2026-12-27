import assert from 'node:assert/strict'

export async function checkCare(page) {
  const button = (root, name) => root.getByRole('button', { name, exact: true })
  const dialog = (root, name) => root.getByRole('dialog', { name, exact: true })
  const read = (root) => root.evaluate(() => fetch('/api/bootstrap').then((r) => r.json()))
  const fit = async (root) => {
    await root.setViewportSize({ width: 340, height: 780 })
    assert(
      await root.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'Care viewport overflow',
    )
    await root.setViewportSize({ width: 1440, height: 900 })
  }
  const person = 'CH-000261'
  const before = await read(page)
  const original = before.members.find((m) => m.id === person)
  assert.equal(original.status, 'Visitor')
  const name = original.firstName + ' ' + original.surname
  await page.locator('nav button[title="Follow-up"]').click()
  await page.getByRole('button', { name: /^Escalated/ }).click()
  await page
    .locator('.care-entry')
    .filter({ hasText: before.members.find((m) => m.id === 'CH-000004').publicId })
    .getByText(/Awaiting review/)
    .waitFor()
  await fit(page)
  await button(page, 'Welcome').click()
  const queue = page.getByRole('region', { name: 'Welcome queue' })
  const search = queue.getByLabel('Search name or member ID…')
  await search.fill('CH-000268')
  const row = queue.getByRole('article')
  await row.getByText('Contact restricted').waitFor()
  assert.equal(await button(row, 'Assign').count(), 0)
  await search.fill(original.publicId)
  await fit(page)
  await button(row, 'Assign').click()
  const assign = dialog(page, 'Assign follow-up')
  assert.equal(await assign.getByLabel('Follow-up type').inputValue(), 'Visitor welcome')
  await assign.getByLabel('Follow-up officer').selectOption('care')
  const day = new Date(Date.now() + 3600000).toISOString().slice(0, 10)
  await assign.getByLabel('Reminder date').fill(day)
  await button(assign, 'Assign follow-up').click()
  await page.getByText('Follow-up assigned.').waitFor()
  const officer = await page.context().browser().newContext()
  try {
    const login = await officer.request.post(new URL('/api/login', page.url()).href, {
      data: { username: 'care', password: 'demo-church' },
    })
    assert.equal(login.status(), 200)
    const desk = await officer.newPage()
    desk.setDefaultTimeout(12000)
    await desk.goto(new URL('/#follow-up/reminders', page.url()).href)
    const entry = desk.locator('.care-entry').filter({ hasText: original.publicId })
    await button(entry, 'Review').click()
    assert.equal(await button(desk, 'Welcome').count(), 0)
    const review = dialog(desk, 'Review follow-up')
    await review.locator('select[name=status]').selectOption('In progress')
    await review.locator('select[name=result]').selectOption('Unable to reach')
    await button(review, 'Save update').click()
    await desk.getByText('Follow-up updated.').waitFor()
    await button(entry, 'Review').click()
    await button(review, 'Escalate now').click()
    await review.getByLabel('Escalation reason').fill('Please confirm who can assist.')
    await button(review, 'Send escalation').click()
    await desk.getByText('Follow-up escalated.').waitFor()

    await page.reload()
    await button(page, 'Notifications').click()
    const bell = dialog(page, 'Notifications')
    await bell.getByText(/Awaiting acknowledgement/).waitFor()
    await bell.locator('.list-line').filter({ hasText: name }).click()
    const supervisor = dialog(page, 'Review follow-up')
    await button(supervisor, 'Acknowledge escalation').click()
    await supervisor.getByLabel('Supervisor note').fill('Agreed on a welcome meeting.')
    await button(supervisor, 'Confirm acknowledgement').click()
    await page.getByText('Escalation acknowledged.').waitFor()
    await desk.reload()
    await entry.getByText(/Acknowledged/).waitFor()
    await button(entry, 'Review').click()
    await review.locator('select[name=status]').selectOption('Completed')
    await review.locator('select[name=result]').selectOption('Welcomed')
    await review.getByLabel('Outcome or contact attempt').fill('Welcome meeting held.')
    await button(review, 'Save update').click()
    await desk.getByText('Follow-up updated.').waitFor()
    const after = await read(desk)
    assert.equal(after.members.find((m) => m.id === person).phone, undefined)
    const task = after.tasks.find((t) => t.memberId === person)
    assert.equal(task.status, 'Completed')
    assert.deepEqual(
      task.history.map((h) => h.event),
      ['update', 'escalation', 'acknowledgement', 'update'],
    )
    assert.equal(task.escalation, undefined)
  } catch (error) {
    const desk = officer.pages()[0]
    if (desk)
      console.error('Synthetic officer view', (await desk.locator('body').innerText()).slice(-1500))
    throw error
  } finally {
    await officer.close()
  }
  await page.reload()
  await search.fill(person)
  await button(row, 'Register as member').click()
  const registration = dialog(page, 'Register as member')
  assert.equal(await registration.locator('[name=registrationType]').inputValue(), 'New Member')
  await button(registration, 'Continue').click()
  await button(registration, 'Continue').click()
  for (const field of ['consent', 'contactConsent']) {
    const control = registration.locator('[name=' + field + ']')
    assert.equal(await control.isChecked(), false)
    await control.check()
  }
  const signature = registration.locator('[name=signature]')
  assert.equal(await signature.inputValue(), '')
  await signature.fill(name)
  await button(registration, 'Save changes').click()
  await page.getByText('Profile updated · ' + original.publicId).waitFor()
  await row.getByText('Awaiting assignment').waitFor()
  const after = await read(page)
  const member = after.members.find((m) => m.id === person)
  assert.equal(member.status, 'New Member')
  assert.equal(member.publicId, original.publicId)
  assert.equal(member.qrHash, original.qrHash)
  assert.equal(after.priorVisitorRegistrations[person], original.registrationDate)
  assert.deepEqual(
    after.attendance.filter((r) => r.memberId === person),
    before.attendance.filter((r) => r.memberId === person),
  )
  assert.equal(after.tasks.find((t) => t.memberId === person).status, 'Completed')
  console.log(
    'Welcome, officer reminders, supervisor escalation, completion and visitor conversion passed.',
  )
}
