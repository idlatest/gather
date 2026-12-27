import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// Run only inside check-browser's disposable demo with synthetic profiles.
export async function checkImport(page) {
  const read = () => page.evaluate(() => fetch('/api/bootstrap').then((r) => r.json()))
  const button = (root, name) => root.getByRole('button', { name, exact: true })
  const upload = (root, label, name, data) =>
    root.getByLabel(label, { exact: true }).setInputFiles({
      name,
      mimeType: 'text/csv',
      buffer: Buffer.from(data),
    })
  async function download(root, label) {
    const [file] = await Promise.all([page.waitForEvent('download'), button(root, label).click()])
    return readFile(await file.path(), 'utf8')
  }
  const before = await read()
  assert(before.demo)
  const today = new Date(Date.now() + 3600000).toISOString().slice(0, 10)
  const past = before.events.find((e) => e.date < today && e.name === 'Sunday Worship')
  assert(past, 'Expected a past Sunday service')
  const dob = '1992' + today.slice(4)
  const email = 'ada.example@example.org'
  const registration =
    'legacyId,firstName,surname,registrationDate,registrationType,status,phone,consent,signature,signedDate,dob,email,preferredChannel,contactConsent\r\n' +
    [
      '00042',
      'Ada',
      'Example',
      past.date,
      'Existing Member',
      'Active Member',
      '08000900001',
      'yes',
      'Ada Example',
      past.date,
      dob,
      email,
      'Email',
      'yes',
    ].join(',')
  await button(page, 'Members').click()
  await button(page, 'Import CSV').click()
  const members = page.getByRole('dialog', { name: 'Import members' })
  await upload(members, 'Choose CSV file', 'profiles.csv', registration)
  await button(members, 'Review columns').click()
  await button(members, 'Apply columns').click()
  await button(members, 'Import selected (1)').click()
  await members.getByText('Imported', { exact: true }).waitFor()
  const mapping = await download(members, 'Download reconciliation CSV')
  await button(members, 'Done').click()
  const person = (await read()).members.find((m) => m.email === email)
  assert(person)
  assert.equal(person.dob, dob)
  assert.equal(person.preferredChannel, 'Email')
  assert.equal(person.contactConsent, true)
  assert.equal(person.legacyId, undefined)
  assert.match(person.publicId, /^COC-[2-9]{4}-[A-HJ-NP-Z]{2}$/)
  assert(mapping.includes('00042') && mapping.includes(person.publicId))
  assert(!mapping.includes(email) && !mapping.includes(person.id))
  for (const number of [person.id, person.publicId]) {
    await page.getByLabel('Search by name, ID or phone…').fill(number)
    await page.getByText(person.publicId, { exact: true }).waitFor()
  }
  await button(page, 'Services').click()
  await button(page, 'Import attendance').click()
  const dialog = page.getByRole('dialog', { name: 'Import attendance' })
  const visits =
    'legacyId,date,time,service,present,checkIn\r\n' +
    ['00042', past.date, past.time, past.name, 'yes', ''].join(',')
  await upload(dialog, 'Member ID mapping CSV', 'mapping.csv', mapping)
  await upload(dialog, 'Attendance CSV', 'attendance.csv', visits)
  await button(dialog, 'Review attendance').click()
  await dialog.getByText(/Scheduled time ·/).waitFor()
  assert(await dialog.getByLabel('Select row 2').isChecked())
  await page.setViewportSize({ width: 340, height: 780 })
  assert(
    await dialog.locator('.reg-body').evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    'Import dialog overflow',
  )
  await button(dialog, 'Import selected').click()
  await dialog.getByRole('status').filter({ hasText: '1 imported' }).waitFor()
  const result = await download(dialog, 'Download results')
  assert(result.includes('Scheduled time') && result.includes(person.publicId))
  assert(!result.includes(person.id))
  await page.setViewportSize({ width: 1440, height: 900 })
  await button(dialog, 'Review attendance').click()
  await dialog.getByText('Existing', { exact: true }).waitFor()
  assert(await button(dialog, 'Import selected').isDisabled())
  await button(dialog, 'Close').click()
  const found = (await read()).attendance.filter(
    (row) => row.eventId === past.id && row.memberId === person.id,
  )
  assert.equal(found.length, 1)
  assert.equal(found[0].station, 'CSV import · scheduled time')
  assert(result.includes(found[0].id))
  console.log('Profile import, member ID mapping, historical attendance and duplicate review passed.')
  return person
}
