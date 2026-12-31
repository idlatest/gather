// Exercise the same first-run UI as a real local workspace in an isolated browser and database.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import fastifyStatic from '@fastify/static'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import { createApp } from '../server/app.ts'
import { checkSchedules } from './check-schedules-browser.mjs'
const code = randomUUID()
const ownerPassword = randomUUID()
const app = await createApp({
  sqlitePath: ':memory:',
  env: { NODE_ENV: 'test', GATHER_MODE: 'local', SETUP_CODE: code },
})
let browser, page, supervisor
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
  page = await context.newPage()
  page.on('response', (r) => {
    if (r.status() >= 400) console.log(new URL(r.url()).pathname, r.status())
  })
  page.setDefaultTimeout(12000)
  page.on('pageerror', (err) => errors.push(err.message))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const input = (name) => page.locator('input[name="' + name + '"]')
  const password = async (value) => {
    await input('password').fill(value)
    await input('confirmation').fill(value)
  }
  const mobile = async () => {
    await page.setViewportSize({ width: 340, height: 780 })
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'Mobile layout overflow',
    )
    await page.setViewportSize({ width: 1400, height: 900 })
  }
  const state = () =>
    page.evaluate(async () => {
      const r = await fetch('/api/bootstrap')
      if (!r.ok) throw new Error('Bootstrap returned ' + r.status)
      const d = await r.json()
      return {
        role: d.user.role,
        ids: d.members.map((m) => m.id),
        events: d.events.length,
        attendance: d.attendance.length,
        demo: d.demo,
      }
    })
  await page.goto(url + '/#setup=' + code)
  await button('Create workspace').waitFor()
  await mobile()
  assert.equal(await input('setupCode').inputValue(), code)
  await input('churchName').fill('Harmony Parish')
  await input('name').fill('Ada Admin')
  await input('username').fill('owner')
  await password(ownerPassword)
  await button('Create workspace').click()
  await button('Add member').waitFor()
  assert(!page.url().includes(code))
  assert.deepEqual(await state(), { role: 'system', ids: [], events: 0, attendance: 0, demo: false })
  await mobile()
  await button('Add member').click()
  await page.locator('select[name=registrationType]').selectOption('Distant Member')
  assert.equal(await page.locator('select[name=status]').inputValue(), 'Active Member')
  await input('stateOfOrigin').fill('Ogun')
  await input('lga').fill('Abeokuta South')
  await input('state').fill('Lagos')
  await mobile()
  await input('firstName').fill('Ada')
  await input('middleName').fill('Oluwadarasimi')
  await input('surname').fill('Example')
  const month = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Lagos' }).format().slice(5, 7)
  await input('dob').fill('1987-' + month + '-01')
  await input('anniversary').fill('2014-' + month + '-01')
  await button('Continue').click()
  await input('branch').fill('North')
  await input('committee').fill('Building')
  await button('Add another committee').click()
  await input('committee-1').fill('Welfare')
  await mobile()
  await input('department').fill('Choir')
  await input('household').fill('Example Family')
  await button('Continue').click()
  await input('consent').check()
  await input('signature').fill('Ada Example')
  await page.locator('.reg-footer button[type=submit]').click()
  await page.locator('.reg-form').waitFor({ state: 'hidden' })
  assert.deepEqual((await state()).ids, ['CH-000001'])
  await button('Organization').click()
  await button('Open committee Building').waitFor()
  await button('Open committee Welfare').click()
  await button('Membership history').click()
  await page.getByRole('dialog').getByText('Ada Example · Joined').waitFor()
  await mobile()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await button('All units').click()
  await button('Open department Choir').click()
  await button('Assign leader').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: /^Ada Example/ }).click()
  await input('position').fill('Music Director')
  await dialog.getByRole('button', { name: 'Assign leader', exact: true }).click()
  await button('Add position').waitFor()
  await button('End appointment for Music Director').waitFor()
  await mobile()
  await button('Families').click()
  await button('Open household Example Family').click()
  await page.getByText('Ada Example', { exact: true }).first().waitFor()
  await mobile()
  await button('Calendar').click()
  await page.getByText('1 birthday', { exact: true }).waitFor()
  await page.getByText('1 anniversary', { exact: true }).waitFor()
  await mobile()
  const png = {
    name: 'test.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      await page.evaluate(() => {
        const c = document.createElement('canvas')
        c.getContext('2d').fillRect(0, 0, 300, 150)
        return c.toDataURL().split(',')[1]
      }),
      'base64',
    ),
  }
  await button('Administration').click()
  await page.locator('.branding-panel summary').click()
  await page.getByLabel('Choose logo').setInputFiles(png)
  await page.getByLabel('Show profile photos on membership cards').check()
  await button('Indigo').click()
  await button('Save branding').click()
  await page.locator('.brand-mark').waitFor()
  await mobile()
  await button('Members').click()
  const cardName = 'Ada Oluwadarasimi Example'
  await page.getByRole('button', { name: new RegExp('^' + cardName) }).waitFor()
  await button('View profile').click()
  for (const detail of ['Distant Member', 'Ogun', 'Abeokuta South']) {
    await page.locator('.profile .details').getByText(detail, { exact: true }).waitFor()
  }
  await mobile()
  const [publicId] = (await page.locator('.profile-head small').innerText()).split(' · ')
  assert.match(publicId, /^COC-[2-9]{4}-[A-HJ-NP-Z]{2}$/)
  const [profileFile] = await Promise.all([
    page.waitForEvent('download'),
    button('Export profile').click(),
  ])
  assert.equal(profileFile.suggestedFilename(), publicId + '.json')
  const profile = JSON.parse(await readFile(await profileFile.path(), 'utf8'))
  assert.equal(profile.id, publicId)
  assert.equal(profile.registrationType, 'Distant Member')
  assert.equal(profile.stateOfOrigin, 'Ogun')
  assert.equal(profile.lga, 'Abeokuta South')
  assert.equal(profile.state, 'Lagos')
  assert.equal(profile.qrHash, undefined)
  await page.getByLabel('Choose photo').setInputFiles(png)
  await button('Save photo').click()
  await page.locator('.profile-head img.member-portrait').waitFor()
  await button('Membership history').click()
  await button('Add milestone').click()
  await page.locator('.member-history [name=kind]').selectOption('Discipleship')
  await page.locator('.member-history [name=detail]').fill('Foundations course')
  await button('Save milestone').click()
  await page.getByText('Foundations course', { exact: true }).waitFor()
  await button('Membership card').click()
  assert.equal(await page.locator('.membership-card .card-owner h2').innerText(), cardName)
  assert.equal(await page.locator('.membership-card .card-owner p').textContent(), publicId)
  await page.setViewportSize({ width: 340, height: 780 })
  const fits = await page.locator('.membership-card').evaluate((card) => {
    const name = card.querySelector('.card-owner h2')
    const number = card.querySelector('.card-owner p')
    const photo = card.querySelector('.card-owner img')
    return (
      card.scrollWidth <= card.clientWidth &&
      name.scrollWidth <= name.clientWidth &&
      name.getBoundingClientRect().bottom <= number.getBoundingClientRect().top &&
      (!photo || photo.getBoundingClientRect().right <= name.getBoundingClientRect().left)
    )
  })
  assert.ok(fits, 'The full name should fit beside the photo and above the membership number')
  await mobile()
  const [qrFile] = await Promise.all([page.waitForEvent('download'), button('Save QR').click()])
  assert.equal(qrFile.suggestedFilename(), publicId + '-qr.svg')
  // Capture the actual text drawn by Save card, including names wrapped across lines.
  const takeCardText = await page.evaluateHandle(() => {
    const canvas = CanvasRenderingContext2D.prototype
    const draw = canvas.fillText
    const lines = []
    canvas.fillText = function (text, ...args) {
      lines.push(text)
      return draw.call(this, text, ...args)
    }
    return () => {
      canvas.fillText = draw
      return lines.join(' ')
    }
  })
  const [file] = await Promise.all([page.waitForEvent('download'), button('Save card').click()])
  const drawnText = await takeCardText.evaluate((take) => take())
  await takeCardText.dispose()
  assert.ok(drawnText.includes(cardName), 'Downloaded card must include the full member name')
  assert.equal(file.suggestedFilename(), publicId + '-card.png')
  assert.equal(await file.failure(), null)
  // Decode the actual download. The attendance desk never reads profile data or an API token.
  await page.addScriptTag({ path: resolve('node_modules/jsqr/dist/jsQR.js') })
  const credential = await page.evaluate(
    async (png) => {
      const img = new Image()
      img.src = 'data:image/png;base64,' + png
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = img.width
      canvas.height = img.height
      const ctx = canvas.getContext('2d')
      ctx.drawImage(img, 0, 0)
      const bitmap = ctx.getImageData(0, 0, img.width, img.height)
      return window.jsQR(bitmap.data, img.width, img.height)?.data
    },
    await readFile(await file.path(), 'base64'),
  )
  assert(
    credential && /^[A-Za-z0-9_-]{43}$/.test(credential),
    'The downloaded QR credential must be scannable',
  )
  await button('Close').click()
  await button('Services').click()
  await button('New service').click()
  await input('name').fill('Community gathering')
  await page.locator('select[name=type]').selectOption('Special')
  await button('Create service').click()
  await page.getByLabel('Service', { exact: true }).waitFor()
  assert.equal((await state()).events, 1)
  await checkSchedules(page)
  await button('Administration').click()
  await button('Add account').waitFor()
  await mobile()
  await button('Add account').click()
  const temp = randomUUID()
  await input('id').fill('desk')
  await page.getByRole('dialog').locator('input[name="name"]').fill('Grace Officer')
  await page.getByRole('dialog').locator('select').first().selectOption('attendance')
  await password(temp)
  await mobile()
  await button('Create account').click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await button('Account and sign out').click()
  await button('Sign out').click()
  await input('username').fill('desk')
  await input('password').fill(temp)
  await button('Sign in').click()
  await input('currentPassword').fill(temp)
  assert.deepEqual((await state()).ids, [])
  await password(randomUUID())
  await button('Save and continue').click()
  await page.getByLabel('Service', { exact: true }).waitFor()
  assert.equal((await state()).role, 'attendance')
  assert.equal(await button('Administration').count(), 0)
  assert.equal(await button('Stations').count(), 0)
  await button('Start kiosk').click()
  const kiosk = page.getByRole('region', { name: 'Attendance kiosk' })
  await kiosk.waitFor()
  await page.reload()
  await kiosk.waitFor()
  await page.keyboard.press('Control+k')
  assert.equal(await page.getByRole('dialog').count(), 0)
  assert.equal(await page.locator('.sidebar').count(), 0)
  await mobile()
  await button('Exit kiosk').click()

  // A separate browser profile has its own station and an administrator session.
  supervisor = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  supervisor.setDefaultTimeout(15000)
  supervisor.on('pageerror', (err) => errors.push(err.message))
  const manage = (name) => supervisor.getByRole('button', { name, exact: true })
  await supervisor.goto(url)
  await supervisor.locator('input[name=username]').fill('owner')
  await supervisor.locator('input[name=password]').fill(ownerPassword)
  await manage('Sign in').click()
  await manage('Attendance').click()
  await manage('Stations').click()
  const desk = supervisor.locator('.desk-row').filter({ hasText: 'Grace Officer' })
  await desk.getByRole('button', { name: 'Rename' }).click()
  await supervisor.getByLabel('Station name').fill('North entrance')
  await manage('Save name').click()
  await desk.getByText('North entrance', { exact: true }).waitFor()
  await page.getByText(/North entrance · West Africa Time/).waitFor()
  await manage('Live monitor').click()
  await supervisor.getByLabel('0 confirmed').waitFor()
  await mobile()
  // Count real Web Audio starts in the isolated browser, across desk and kiosk.
  const scanSounds = await page.evaluateHandle(() => {
    let count = 0
    const start = OscillatorNode.prototype.start
    OscillatorNode.prototype.start = function (...args) {
      start.apply(this, args)
      count++
    }
    return () => count
  })
  const beepCount = () => scanSounds.evaluate((count) => count())
  assert.equal(await button('Scan sound').getAttribute('aria-pressed'), 'true')
  await input('token').fill('unrecognized-card')
  await input('token').press('Enter')
  await page.getByText('Card not recognized', { exact: true }).waitFor()
  assert.equal(await beepCount(), 0)
  // Simulate a backend outage with the network adapter still attached. There
  // will be no browser "online" event when requests start succeeding again.
  await page.route('**/api/**', (route) => route.abort('connectionfailed'))
  await input('token').fill(credential)
  await input('token').press('Enter')
  const feedback = page.locator('.scanner-well.confirmed [role=status]')
  await feedback.getByText('Check-in saved', { exact: true }).waitFor()
  await feedback.getByText(/Ada Example .*Waiting to sync/).waitFor()
  assert.equal(await beepCount(), 1)
  await mobile()
  await page.getByText(/Offline check-in ·/).waitFor()
  await page.getByText('Pending', { exact: true }).waitFor()
  await button('Live monitor').click()
  await page.getByLabel('0 confirmed').waitFor()
  await page.getByText(/1 pending on this device/).waitFor()
  await mobile()
  await button('Desk').click()
  await manage('Stations').click()
  await desk.getByRole('button', { name: 'Pause' }).click()
  await manage('Pause station').click()
  await desk.getByText('Paused', { exact: true }).waitFor()
  await page.unroute('**/api/**')
  await page.getByText(/Station paused. Saved check-ins/).waitFor({ timeout: 20000 })
  await page.getByText('Pending', { exact: true }).waitFor()
  assert.equal((await state()).attendance, 0)
  await desk.getByRole('button', { name: 'Resume' }).click()
  await manage('Resume station').click()
  await desk.getByRole('button', { name: 'Pause', exact: true }).waitFor()
  await manage('Live monitor').click()
  await button('Sync status · All synced').waitFor({ timeout: 20000 })
  assert.equal((await state()).attendance, 1)
  assert.equal(
    await page.evaluate(async () => (await (await fetch('/api/bootstrap')).json()).attendance[0].method),
    'QR',
  )
  await supervisor.getByLabel('1 confirmed').waitFor()
  await supervisor.locator('.live-breakdown').getByText('North entrance', { exact: true }).waitFor()
  await button('Start kiosk').click()
  await page.getByLabel('QR scanner input').fill(credential)
  await page.getByLabel('QR scanner input').press('Enter')
  await kiosk.getByText('Already checked in').waitFor()
  assert.equal(await beepCount(), 1, 'Retries and duplicate scans must stay silent')
  await button('Scan sound').click()
  assert.equal(await button('Scan sound').getAttribute('aria-pressed'), 'false')
  assert.equal((await state()).attendance, 1)
  await button('Exit kiosk').click()
  // The same card can check in to a second service without a network, including
  // a full reload of the kiosk before the device regains connectivity.
  await manage('New service').click()
  await supervisor.locator('input[name=name]').fill('Evening gathering')
  await supervisor.locator('input[name=time]').fill('18:00')
  await manage('Create service').click()
  await supervisor.getByLabel('0 confirmed').waitFor()
  const evening = await supervisor.getByLabel('Service', { exact: true }).inputValue()
  await page.getByLabel('Service', { exact: true }).selectOption(evening)
  await button('Start kiosk').click()
  await kiosk.getByRole('heading', { name: 'Evening gathering' }).waitFor()
  assert.equal(await button('Scan sound').getAttribute('aria-pressed'), 'false')
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await context.setOffline(true)
  await kiosk.getByText(/Offline · 0 pending/).waitFor()
  await page.getByLabel('QR scanner input').fill(credential)
  await page.getByLabel('QR scanner input').press('Enter')
  await kiosk.getByText('Welcome, Ada', { exact: true }).waitFor()
  await kiosk.getByText(/Saved on this device · Offline · Waiting to sync/).waitFor()
  assert.equal(await beepCount(), 1, 'A muted station still shows successful check-ins')
  await scanSounds.dispose()
  await kiosk.getByText(/Offline · 1 pending/).waitFor()
  await page.reload()
  await kiosk.getByRole('heading', { name: 'Evening gathering' }).waitFor()
  await kiosk.getByText(/Offline · 1 pending/).waitFor()
  assert.equal(await page.locator('.sidebar').count(), 0)
  await context.setOffline(false)
  await kiosk.getByText('All synced', { exact: true }).waitFor()
  await supervisor.getByLabel('1 confirmed').waitFor()
  assert.equal((await state()).attendance, 2)
  await button('Exit kiosk').click()
  assert.deepEqual(errors, [])
  console.log(
    'Schedules, persistent kiosk, two-station monitoring, remote pause during an outage and automatic recovery passed.',
  )
  console.log(
    'Setup, registration, groups, calendar, photo, milestones, branded card decoding, staff access and QR check-in during an API outage passed.',
  )
} catch (error) {
  console.error('Browser errors:', errors)
  if (supervisor)
    console.error(
      'Supervisor:',
      (
        await supervisor
          .locator('body')
          .innerText({ timeout: 2000 })
          .catch(() => '')
      ).slice(0, 1200),
    )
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
