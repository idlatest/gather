import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { summarize } from '../shared/analytics'
import type { Bootstrap, Member, Task, User } from '../shared/types'
import type { ContextValue, Panel } from '../src/components/common'

const officer: User = { id: 'care', name: 'First officer', role: 'care' }
const other: User = { id: 'care2', name: 'Second officer', role: 'care' }
const pastor: User = { id: 'pastor', name: 'Supervisor', role: 'pastor' }
const admin: User = { id: 'admin', name: 'Manager', role: 'admin' }
const member: Member = {
  id: 'CH-000001',
  firstName: 'Sample',
  surname: 'Member',
  registrationType: 'Existing Member',
  registrationDate: '2025-05-30',
  status: 'Active Member',
  contactConsent: true,
  preferredChannel: 'Email',
  email: 'member@example.invalid',
  phone: '08000000111',
  whatsapp: '08000000222',
}
const task: Task = {
  id: 'case',
  version: 7,
  memberId: member.id,
  officer: officer.id,
  reason: 'Check in',
  due: '2090-03-08',
  status: 'Open',
  history: [],
}
const at = '2026-05-31T23:30:00.000Z'
const escalated: Task = {
  ...task,
  escalation: { at, cause: 'Requested' },
  history: [{ at, by: officer.name, event: 'escalation', outcome: 'Arrange a supervisor review' }],
}

test('follow-up dialog', async (t) => {
  const { window } = new JSDOM('<body/>', { url: 'http://localhost/', pretendToBeVisual: true })
  Object.assign(globalThis, { window })
  for (const key of [
    'document',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLTextAreaElement',
    'Node',
    'EventTarget',
    'Element',
    'ShadowRoot',
    'NodeFilter',
    'MutationObserver',
    'CustomEvent',
    'FormData',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
  ] as const)
    Object.defineProperty(globalThis, key, { value: window[key], configurable: true })
  const { createElement: h } = await import('react')
  const { render, screen, cleanup, fireEvent, waitFor } = await import('@testing-library/react')
  const { WorkspaceContext } = await import('../src/components/common')
  const { TaskDialog } = await import('../src/features/care/TaskDialog')
  t.after(() => {
    cleanup()
    window.close()
  })
  let responseStatus = 200
  const requests: { url: string; method?: string; body: Record<string, unknown> }[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    requests.push({ url, method: init.method, body: JSON.parse(String(init.body)) })
    return Response.json({ error: 'The assignment changed.' }, { status: responseStatus })
  })
  let notice = ''
  let opened: Panel | undefined
  let reloads = 0
  function show(
    user: User,
    assignment?: Task,
    person = member,
    permitted = true,
    tasks = assignment ? [assignment] : [],
    officers = [officer, other],
  ) {
    cleanup()
    responseStatus = 200
    notice = ''
    requests.length = reloads = 0
    opened = undefined
    const data: Bootstrap = {
      user,
      members: [person],
      tasks,
      officers,
      demo: false,
      contactEligibility: { [person.id]: permitted },
      expiresAt: 0,
      events: [],
      attendance: [],
      audit: [],
    }
    const value = {
      data,
      stats: summarize(data),
      station: {
        reload: async () => {
          reloads++
        },
      },
      close: () => {},
      notify: (message: string) => {
        notice = message
      },
      open: (panel: Panel) => {
        opened = panel
      },
      manageCare: user.role === 'admin' || user.role === 'pastor',
    } as ContextValue
    render(
      h(
        WorkspaceContext.Provider,
        { value },
        h(TaskDialog, assignment ? { task: assignment } : { member: person }),
      ),
    )
  }
  const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
  const edit = (name: string, value: string) =>
    fireEvent.change(screen.getByLabelText(name), { target: { value } })
  const click = (name: string) => fireEvent.click(button(name))
  const saved = async (text: string) => {
    await waitFor(() => assert.equal(notice, text))
    assert.equal(reloads, 1)
    assert.equal(requests.length, 1)
    assert.equal(requests[0].url, '/api/tasks' + (requests[0].method === 'PATCH' ? '/case' : ''))
    return requests[0].body
  }

  await t.test(
    'assignment respects contact permission, kind, duplicate prevention and reminder date',
    async () => {
      const visitor: Member = { ...member, status: 'Visitor', registrationType: 'First-Time Visitor' }
      show(pastor, undefined, visitor, false)
      assert.ok(button('Assign follow-up').disabled)
      edit('Follow-up type', 'General')
      assert.ok(button('Assign follow-up').disabled)
      show(admin, undefined, { ...member, status: 'New Member' }, false)
      assert.ok(button('Assign follow-up').disabled)
      edit('Follow-up type', 'General')
      assert.ok(!button('Assign follow-up').disabled)
      show(admin, undefined, member, true, [task])
      assert.ok(button('Assign follow-up').disabled)
      click('Review existing follow-up')
      assert.deepEqual(opened, { type: 'task', task })
      show(pastor, undefined, visitor)
      assert.doesNotMatch(document.body.textContent!, /0800000|example.invalid/)
      edit('Reason', 'Welcome call')
      edit('Follow-up officer', 'care')
      edit('Due date', '2090-03-08')
      assert.equal((screen.getByLabelText('Reminder date') as HTMLInputElement).value, '2090-03-07')
      edit('Reminder date', '2090-03-04')
      click('Assign follow-up')
      assert.deepEqual(await saved('Follow-up assigned.'), {
        memberId: member.id,
        reason: 'Welcome call',
        kind: 'Visitor welcome',
        officer: officer.id,
        due: '2090-03-08',
        remindOn: '2090-03-04',
      })
      assert.equal(requests[0].method, 'POST')
    },
  )

  await t.test(
    'limits contact details and results to the permitted profile and preferred channel',
    () => {
      for (const restricted of [
        { ...member, status: 'On Leave' as const },
        { ...member, status: 'Transferred' as const },
        { ...member, dob: '2090-01-01' },
        { ...member, contactConsent: false },
        member,
      ]) {
        show(officer, task, restricted, restricted !== member)
        screen.getByText(/Direct contact is restricted/)
        assert.doesNotMatch(document.body.textContent!, /0800000|example.invalid|Contacted/)
        screen.getByRole('option', { name: 'Referred' })
      }
      show(officer, task, { ...member, preferredChannel: 'WhatsApp' })
      screen.getByText('WhatsApp · ' + member.whatsapp)
      assert.doesNotMatch(document.body.textContent!, /08000000111|example.invalid/)
      show(officer, task, { ...member, email: undefined })
      assert.doesNotMatch(document.body.textContent!, /0800000|example.invalid/)
      show(officer, task)
      screen.getByText('Email · ' + member.email)
      assert.doesNotMatch(document.body.textContent!, /0800000/)
      show(other, task)
      screen.getByText(/no longer available/)
      assert.doesNotMatch(document.body.textContent!, /0800000|example.invalid|Check in/)
    },
  )

  await t.test('officer records a typed outcome and reminder without assignment rights', async () => {
    show(officer, task)
    assert.equal(screen.queryByLabelText('Follow-up officer'), null)
    assert.equal(screen.queryByLabelText('Due date'), null)
    edit('Status', 'In progress')
    edit('Outcome', 'Unable to reach')
    edit('Reminder date', '2090-03-05')
    edit('Outcome or contact attempt', 'Try again later')
    click('Save update')
    assert.deepEqual(await saved('Follow-up updated.'), {
      version: 7,
      status: 'In progress',
      outcome: 'Try again later',
      result: 'Unable to reach',
      remindOn: '2090-03-05',
    })
    assert.equal(requests[0].method, 'PATCH')
  })

  await t.test(
    'escalation and supervisor acknowledgement send only a required note and current version',
    async () => {
      show(officer, task)
      edit('Status', 'Completed')
      assert.ok((screen.getByLabelText('Outcome or contact attempt') as HTMLTextAreaElement).required)
      click('Escalate now')
      edit('Escalation reason', '   ')
      click('Send escalation')
      assert.equal(requests.length, 0)
      edit('Escalation reason', 'Arrange a supervisor review')
      click('Send escalation')
      assert.deepEqual(await saved('Follow-up escalated.'), {
        action: 'escalate',
        version: 7,
        outcome: 'Arrange a supervisor review',
      })
      show(officer, escalated)
      assert.equal(screen.queryByRole('button', { name: 'Acknowledge escalation' }), null)
      show(pastor, escalated)
      screen.getByText('Arrange a supervisor review')
      screen.getByText(/1 Jun 2026/)
      click('Acknowledge escalation')
      edit('Supervisor note', 'Let us review next week')
      click('Confirm acknowledgement')
      assert.deepEqual(await saved('Escalation acknowledged.'), {
        action: 'acknowledge',
        version: 7,
        outcome: 'Let us review next week',
      })
    },
  )

  await t.test(
    'completed history is read-only for officers and managers can reopen and reassign',
    async () => {
      const completed: Task = {
        ...task,
        status: 'Completed',
        history: [{ at, by: officer.name, result: 'Contacted', outcome: 'Agreed to follow up' }],
      }
      show(officer, completed)
      screen.getByText('Contacted')
      screen.getByText('Agreed to follow up')
      assert.equal(screen.queryByRole('button', { name: 'Save update' }), null)
      show(admin, completed)
      edit('Status', 'Open')
      edit('Follow-up officer', 'care2')
      click('Save update')
      assert.deepEqual(await saved('Follow-up updated.'), {
        officer: 'care2',
        status: 'Open',
        version: 7,
        due: task.due,
      })
    },
  )

  await t.test('supervisors can close an unavailable officer’s task with no replacement', async () => {
    show(pastor, task, member, true, [task], [])
    screen.getByRole('option', { name: 'care · Unavailable' })
    edit('Status', 'Completed')
    edit('Outcome or contact attempt', 'Reviewed by supervisor')
    click('Save update')
    assert.deepEqual(await saved('Follow-up updated.'), {
      officer: 'care',
      status: 'Completed',
      version: 7,
      outcome: 'Reviewed by supervisor',
    })
    const completed: Task = { ...task, status: 'Completed' }
    show(pastor, completed, member, true, [completed], [other])
    edit('Status', 'Open')
    assert.ok(button('Save update').disabled)
    edit('Follow-up officer', 'care2')
    assert.ok(!button('Save update').disabled)
  })

  await t.test('refreshes and hides old contact details when assignment access changes', async () => {
    for (const status of [403, 404]) {
      show(officer, task)
      responseStatus = status
      edit('Outcome', 'Referred')
      click('Save update')
      await screen.findByText(/no longer available/)
      assert.equal(reloads, 1)
      assert.doesNotMatch(document.body.textContent!, /0800000|example.invalid|Check in/)
    }
  })

  await t.test('prevents stale updates after a conflict or a refreshed assignment', async () => {
    show(officer, task)
    responseStatus = 409
    edit('Outcome', 'Referred')
    click('Save update')
    await screen.findByText('The assignment changed.')
    assert.equal(reloads, 1)
    assert.ok(button('Save update').disabled)
    assert.ok(button('Escalate now').disabled)
    const updated = { ...task, version: 8 }
    show(admin, task, member, true, [updated])
    assert.equal(screen.queryByRole('button', { name: 'Save update' }), null)
    click('Review latest version')
    assert.deepEqual(opened, { type: 'task', task: updated })
  })
})
