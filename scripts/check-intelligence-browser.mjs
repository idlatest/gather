import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const button = (root, name) => root.getByRole('button', { name, exact: true })
const dialog = (page) => page.getByRole('dialog', { name: 'Ask reports' })
async function ask(page, q, expected) {
  const view = dialog(page)
  await view.getByLabel('Ask about attendance').fill(q)
  await button(view, 'Ask').click()
  await view.locator('.ask-answer').filter({ hasText: expected }).waitFor({ timeout: 5000 })
}
async function narrow(page, selector) {
  await page.setViewportSize({ width: 340, height: 780 })
  try {
    assert(
      await page
        .locator(selector)
        .evaluate(
          (node) =>
            document.documentElement.scrollWidth <= innerWidth &&
            node.scrollWidth <= node.clientWidth + 1,
        ),
      'Mobile overflow in ' + selector,
    )
  } finally {
    await page.setViewportSize({ width: 1440, height: 900 })
  }
}

export async function checkIntelligence(page) {
  await button(page, 'Intelligence').click()
  const panel = page.getByRole('region', { name: 'Church intelligence' })
  await panel.getByRole('heading', { name: 'Sunday attendance forecast' }).waitFor()
  await panel.getByText('Planning range', { exact: true }).waitFor()
  await button(panel, 'Branches').click()
  await panel.getByText('Central', { exact: true }).waitFor()
  await panel.getByText('Show figures').click()
  assert.equal(await panel.locator('details[open] li').count(), 26)
  await narrow(page, '.intelligence-panel')
  await button(panel, 'Departments').click()
  await panel.getByRole('heading', { name: 'Department participation' }).waitFor()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    button(panel, 'Download briefing').click(),
  ])
  const text = await readFile(await download.path(), 'utf8')
  assert.match(text, /Planning range/)
  assert.match(text, /Mean absolute error/)
  assert.match(text, /Riverside/)
  assert.doesNotMatch(
    text,
    /CH-\d+|COC-[2-9]{4}-[A-HJ-NP-Z]{2}|@example|Emmanuel Sunday|Welcome meeting held|Unable to reach|NaN|undefined/,
  )
  await button(panel, 'Ask about trends').click()
  const view = dialog(page)
  await view.locator('.ask-answer').filter({ hasText: '1. ' }).waitFor()
  const requests = []
  const track = (req) => requests.push(req.url() + ' ' + (req.postData() ?? ''))
  page.on('request', track)
  try {
    await ask(page, 'How many people should we expect next Sunday?', /Planning range/)
    await narrow(page, '.ask-reports')
    await ask(page, 'How did attendance change over the past 14 days?', /Last 14 complete days/)
    await ask(page, 'How many visitors returned within 60 days?', /60.day/)
    await ask(page, 'Compare attendance across branches', /Central/)
    await ask(page, 'Which fellowship has the highest attendance consistency?', /Highest consistency/)
    await ask(
      page,
      'What are the three most important attendance trends leadership should know this month?',
      /This month’s attendance trends/,
    )
    await ask(page, 'Who is PrivateTestPerson CH-000001?', /available aggregate reports/)
    const [summary] = await Promise.all([
      page.waitForEvent('download'),
      button(view, 'Download leadership summary').click(),
    ])
    const body = await readFile(await summary.path(), 'utf8')
    assert.match(body, /Church-wide/)
    assert.match(body, /Planning range/)
    assert.doesNotMatch(
      body,
      /CH-\d+|COC-[2-9]{4}-[A-HJ-NP-Z]{2}|PrivateTestPerson|Welcome meeting held|@example|Emmanuel Sunday/,
    )
    assert.doesNotMatch(requests.join(' '), /PrivateTestPerson|14(%20|\+| )days|next(%20|\+| )Sunday/i)
  } finally {
    page.off('request', track)
  }
  await button(view, 'Close').click()
}

export async function checkUnitAnswers(page) {
  assert.equal(await button(page, 'Intelligence').count(), 0)
  await button(page, 'Ask reports').click()
  const view = dialog(page)
  await view.getByText(/Assigned unit only/).waitFor()
  await ask(page, 'How many follow-ups are overdue?', /available aggregate reports/)
  await ask(page, 'How many people should we expect next Sunday?', /available aggregate reports/)
  await ask(page, 'What changed in the last 30 days?', /confirmed check-in/)
  await button(view, 'Close').click()
  console.log(
    'Intelligence, aggregate questions, private prompt handling, responsive chart, briefing downloads and unit scoping passed.',
  )
}
