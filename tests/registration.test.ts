import assert from 'node:assert/strict'
import { test } from 'node:test'
import { duplicateReason, normalizePhone } from '../shared/dedup'
import type { Member, MemberInput } from '../shared/types'
import { previewCSV, template, maxRows } from '../src/features/registration/csv'
import { cleanInput, initialValues, similarName, validate } from '../src/features/registration/member'

const member: Member = {
  id: 'CH-000001',
  publicId: 'COC-4827-KM',
  firstName: 'Adé',
  surname: 'Ayo-Olu',
  qrHash: 'hidden',
  registrationType: 'Existing Member',
  registrationDate: '2024-02-29',
  status: 'Active Member',
  consent: true,
  signature: 'Adé Ayo-Olu',
  signedDate: '2024-02-29',
  phone: '0801 234 5678',
  email: 'ade@example.org',
}

test('registration sends no server identifiers or empty fields and requires an edit reason', () => {
  const input = initialValues(member)
  assert.ok(!('id' in input) && !('publicId' in input) && !('qrHash' in input))
  assert.deepEqual(validate(input), {})
  assert.ok(validate(input, true).reason)
  const clean = cleanInput({
    ...input,
    contactConsent: false,
    department: '   ',
    reason: ' Update  number ',
  })
  assert.deepEqual(validate(clean, true), {})
  assert.equal(clean.reason, 'Update number')
  assert.equal(clean.department, undefined)
  assert.equal(clean.contactConsent, false)
})

test('visitor consent is distinct from communication opt-in and full declaration', () => {
  const visitor = { ...initialValues(undefined, true), firstName: 'Ada', surname: 'Sunday' }
  assert.ok(validate(visitor).consent)
  assert.equal(visitor.contactConsent, false)
  assert.deepEqual(validate({ ...visitor, consent: true }), {})
  const issues = validate({
    ...visitor,
    consent: true,
    status: 'New Member',
    registrationType: 'New Member',
  })
  assert.ok(issues.signature && issues.signedDate)
})

test('invalid dates, email, phone numbers and suspicious baptism years are flagged', () => {
  const problems = validate({
    ...member,
    registrationDate: '2023-02-29',
    signedDate: '2035-01-01',
    email: 'example',
    dob: '2025-06-01',
    baptismYear: '2019',
    emergencyPhone: '1',
    phone: '+234000000#00',
  })
  for (const field of [
    'registrationDate',
    'signedDate',
    'email',
    'dob',
    'baptismYear',
    'emergencyPhone',
    'phone',
  ]) {
    assert.ok(field in problems, field)
  }
})

test('duplicate reasons agree across the directory and CSV checks', () => {
  const other = { firstName: 'Peter', surname: 'John' }
  assert.equal(duplicateReason(member, { firstName: 'AYO OLU', surname: 'Ade' }), 'name')
  assert.equal(duplicateReason(member, { ...other, email: 'ADE@EXAMPLE.ORG' }), 'email')
  assert.equal(normalizePhone('+234 (801) 234-5678'), '08012345678')
  assert.equal(duplicateReason(member, { ...other, phone: '+2348012345678' }), 'phone')
  assert.equal(duplicateReason(member, other), undefined)
  assert.equal(duplicateReason(member, { ...other, phone: member.phone }, member), undefined)
  assert.equal(duplicateReason(member, { ...other, email: member.email, phone: member.phone }), 'email')
  assert.ok(similarName('chika okon', 'chika okor'))
  assert.ok(similarName('chika okon', 'chika okons'))
  assert.ok(!similarName('chika okon', 'edith okon'))
})

const header = 'First Name,Last Name,Registration Date,Consent,Signature,Signed Date,Phone Number'
const row = 'Mercy,Daniel,2024-02-29,yes,Mercy Daniel,2024-02-29,07010000000'

test('CSV preview normalizes names and quoted fields, flags unknown columns and ignores identities', () => {
  const result = previewCSV(`\uFEFF${header},skills,id\r\n${row},"Music,  teaching",CH-999999\r\n`, [])
  assert.deepEqual(result.ignored, ['id'])
  assert.equal(result.rows.length, 1)
  assert.deepEqual(result.rows[0].errors, [])
  assert.equal(result.rows[0].data.skills, 'Music, teaching')
  assert.equal(result.rows[0].data.contactConsent, false)
  assert.ok(!('id' in result.rows[0].data))
  assert.ok(template.includes('signature'))
})

test('CSV detects duplicates against the directory and in a batch and handles visitor rows', () => {
  const entries = previewCSV(
    [
      header + ',status',
      row + ',Active Member',
      row.replace('Mercy,Daniel', 'Mary,John') + ',Active Member',
      'Ayo Olu,Ade,2024-01-01,true,,,08010000001,Visitor',
      'Mercie,Daniel,2024-01-01,true,,,,Visitor',
      'Mercy,Daniels,2024-01-01,true,,,08010000009,Visitor',
      'Paul,Joseph,2024-01-01,no,,,08010000008,Visitor',
    ].join('\n'),
    [member],
  ).rows
  assert.match(entries[1].errors.join(' '), /row 2/)
  assert.match(entries[2].errors.join(' '), /COC-4827-KM/)
  assert.doesNotMatch(entries[2].errors.join(' '), /CH-000001/)
  assert.equal(entries[3].data.status, 'Visitor')
  assert.match(entries[3].warnings.join(' '), /Missing phone/)
  assert.match(entries[4].warnings.join(' '), /Similar name/)
  assert.ok(entries[5].errors.length)
})

test('CSV rejects invalid structure, conflicting statuses, unknown values, and malformed data', () => {
  assert.throws(() => previewCSV('name\nPeter', []), /Missing column/)
  assert.throws(() => previewCSV(header + ',Surname\n' + row + ',John', []), /only once/)
  assert.throws(() => previewCSV(header + '\n"' + row, []), /quotation/)
  assert.throws(() => previewCSV(header + '\n' + (row + '\n').repeat(maxRows + 1), []), /files/)
  const bad = previewCSV(
    header +
      ',status,registrationType\n' +
      row +
      ',Visitor,New Member\n' +
      row +
      ',Other,Unknown\n' +
      row,
    [],
  )
  assert.ok(bad.rows.every((entry) => entry.errors.length))
})

test('registration and CSV dialogs', async (t) => {
  const { JSDOM } = await import('jsdom')
  const { window } = new JSDOM('<html><body></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  })
  // jsdom implements the element but not the browser's top layer.
  window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  window.HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
  Object.assign(globalThis, {
    window,
    document: window.document,
    HTMLElement: window.HTMLElement,
    Node: window.Node,
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
  })
  const { createElement } = await import('react')
  const { render, screen, cleanup, waitFor } = await import('@testing-library/react')
  const { default: userEvent } = await import('@testing-library/user-event')
  const { RegistrationDialog, ImportDialog } = await import('../src/features/registration')
  const user = userEvent.setup({ document: window.document })
  const button = (name: string) => screen.getByRole('button', { name })
  const input = (name: RegExp) => screen.getByLabelText(name) as HTMLInputElement
  const onClose = () => {}
  t.afterEach(cleanup)
  t.after(() => window.close())

  await t.test(
    'full form validates each step, collects optional assignments and requires a signature',
    async () => {
      const records: unknown[] = []
      render(
        createElement(RegistrationDialog, {
          members: [member],
          onClose,
          onSave: async (data) => {
            records.push(data)
          },
        }),
      )
      await user.click(button('Continue'))
      assert.ok(screen.getByText('Enter a first name.'))
      await user.type(input(/First name/), 'Paul')
      await user.type(input(/Surname/), 'Kola')
      await user.click(button('Continue'))
      await user.type(input(/Household name/), 'Kola family')
      await user.type(input(/Committee/), 'Music')
      await user.click(button('Continue'))
      await user.click(button('Add member'))
      assert.ok(screen.getByText(/Confirm the privacy declaration/))
      assert.equal(records.length, 0)
      await user.click(input(/guardian confirms/))
      await user.type(input(/Signature/), 'Paul Kola')
      await user.click(button('Add member'))
      assert.deepEqual(records, [
        {
          ...initialValues(),
          firstName: 'Paul',
          surname: 'Kola',
          household: 'Kola family',
          committee: 'Music',
          consent: true,
          signature: 'Paul Kola',
          signedDate: initialValues().registrationDate,
        },
      ])
    },
  )

  await t.test(
    'visitor can register without full member fields and exact matches are blocked',
    async () => {
      const records: unknown[] = []
      render(
        createElement(RegistrationDialog, {
          visitor: true,
          members: [member],
          onClose,
          onSave: async (data) => {
            records.push(data)
          },
        }),
      )
      await user.type(input(/First name/), 'Ade')
      assert.equal(screen.queryByLabelText(/State of origin/), null)
      assert.equal(screen.queryByLabelText(/Local government area/), null)
      assert.equal(screen.queryByRole('option', { name: 'Distant Member' }), null)
      await user.type(input(/Surname/), 'Ayo Olu')
      await user.click(input(/guardian confirms/))
      await user.click(button('Register visitor'))
      assert.equal(records.length, 0)
      assert.ok(screen.getByText(/The name matches another record. Check COC-4827-KM/))
      await user.clear(input(/Surname/))
      await user.type(input(/Surname/), 'Sunday')
      await user.click(button('Register visitor'))
      assert.equal(records.length, 1)
      assert.ok(!screen.queryByLabelText(/Signature/))
    },
  )

  await t.test('distant registration keeps origin separate from the residential address', async () => {
    const records: MemberInput[] = []
    render(
      createElement(RegistrationDialog, {
        members: [],
        onClose,
        onSave: async (data) => {
          records.push(data)
        },
      }),
    )
    await user.selectOptions(input(/Registration type/), 'Distant Member')
    assert.equal(input(/Membership status/).value, 'Active Member')
    await user.type(input(/First name/), 'Ife')
    await user.type(input(/Surname/), 'Adebayo')
    await user.type(input(/State of origin/), ' Ogun ')
    await user.type(input(/Local government area/), 'Abeokuta  South')
    await user.type(input(/^State$/), 'Lagos')
    await user.click(button('Continue'))
    await user.click(button('Continue'))
    await user.click(input(/guardian confirms/))
    await user.type(input(/Signature/), 'Ife Adebayo')
    await user.click(button('Add member'))
    assert.equal(records.length, 1)
    assert.equal(records[0].registrationType, 'Distant Member')
    assert.equal(records[0].status, 'Active Member')
    assert.equal(records[0].stateOfOrigin, 'Ogun')
    assert.equal(records[0].lga, 'Abeokuta South')
    assert.equal(records[0].state, 'Lagos')
  })

  await t.test(
    'changing registration type preserves separately selected membership statuses',
    async () => {
      render(
        createElement(RegistrationDialog, {
          initial: { ...member, status: 'On Leave' },
          members: [member],
          onClose,
          onSave: async () => {},
        }),
      )
      for (const status of ['On Leave', 'Student', 'Transferred', 'Exited']) {
        await user.selectOptions(input(/Membership status/), status)
        await user.selectOptions(input(/Registration type/), 'Distant Member')
        assert.equal(input(/Membership status/).value, status)
        await user.selectOptions(input(/Registration type/), 'Existing Member')
        assert.equal(input(/Membership status/).value, status)
      }
    },
  )

  await t.test(
    'a shared number requires a documented admin exception, while matching email remains blocked',
    async () => {
      const records: unknown[] = []
      render(
        createElement(RegistrationDialog, {
          visitor: true,
          members: [member],
          onClose,
          onSave: async (data) => {
            records.push(data)
          },
        }),
      )
      await user.type(input(/First name/), 'Joy')
      await user.type(input(/Surname/), 'West')
      await user.type(input(/Primary phone/), '08012345678')
      await user.type(input(/Email address/), member.email!)
      assert.ok(screen.getByText(/Email addresses must be unique/))
      assert.equal(screen.queryByLabelText(/different people/), null)
      await user.clear(input(/Email address/))
      await user.click(input(/different people/))
      await user.click(input(/guardian confirms/))
      await user.click(button('Register visitor'))
      assert.equal(records.length, 0)
      assert.ok(screen.getByText(/at least 8 characters/))
      await user.type(input(/Reason for the exception/), 'Family shares a phone')
      await user.click(button('Register visitor'))
      assert.equal(records.length, 1)
      assert.equal(
        (records[0] as { duplicateOverrideReason: string }).duplicateOverrideReason,
        'Family shares a phone',
      )
    },
  )

  await t.test('visitor conversion requests a separate membership declaration', async () => {
    const records: unknown[] = []
    render(
      createElement(RegistrationDialog, {
        initial: { ...member, status: 'Visitor', registrationType: 'Returning Visitor' },
        members: [member],
        onClose,
        onSave: async (data) => {
          records.push(data)
        },
      }),
    )
    await user.selectOptions(input(/Registration type/), 'New Member')
    await user.click(button('Continue'))
    await user.click(button('Continue'))
    assert.equal(input(/guardian confirms/).checked, false)
    assert.equal(input(/Signature/).value, '')
    assert.equal(input(/Date signed/).value, '')
    await user.type(input(/Reason for change/), 'Visitor joined')
    await user.click(button('Save changes'))
    assert.equal(records.length, 0)
  })

  await t.test('self-service preserves assignments and records a change reason', async () => {
    const records: unknown[] = []
    const distant: Member = {
      ...member,
      registrationType: 'Distant Member',
      stateOfOrigin: 'Abia',
      lga: 'Aba North',
    }
    render(
      createElement(RegistrationDialog, {
        initial: distant,
        selfService: true,
        members: [distant],
        onClose,
        onSave: async (data) => {
          records.push(data)
        },
      }),
    )
    assert.ok(screen.getByText(/COC-4827-KM/))
    assert.ok(input(/Membership status/).disabled)
    assert.ok(input(/Registration type/).disabled)
    assert.equal(input(/Registration type/).value, 'Distant Member')
    assert.equal(input(/State of origin/).value, 'Abia')
    assert.equal(input(/Local government area/).value, 'Aba North')
    await user.clear(input(/Local government area/))
    await user.type(input(/Local government area/), 'Aba South')
    await user.type(input(/City or town/), 'Aba')
    await user.click(button('Continue'))
    assert.ok(input(/Department/).disabled)
    await user.click(button('Continue'))
    await user.click(button('Save changes'))
    assert.equal(records.length, 0)
    await user.type(input(/Reason for change/), 'Moved')
    await user.click(button('Save changes'))
    assert.deepEqual(records, [
      { ...initialValues(distant), city: 'Aba', lga: 'Aba South', reason: 'Moved' },
    ])
  })

  await t.test(
    'edit adds and removes assignments independently and surfaces duplicates in place',
    async () => {
      const records: MemberInput[] = []
      const person = {
        ...member,
        committee: 'Finance',
        additionalCommittees: ['Planning'],
        department: 'Choir',
        additionalDepartments: ['Media'],
      }
      render(
        createElement(RegistrationDialog, {
          initial: person,
          members: [person],
          onClose,
          onSave: async (data) => {
            records.push(data)
          },
        }),
      )
      await user.click(button('Continue'))
      assert.equal(input(/^Committee 2$/).value, 'Planning')
      await user.click(button('Remove committee 1'))
      assert.equal(input(/^Committee$/).value, 'Planning')
      await user.click(button('Add another committee'))
      await user.type(input(/^Committee 2$/), ' PLANNING ')
      await user.click(button('Continue'))
      assert.ok(screen.getByText('Enter each committee only once.'))
      await user.clear(input(/^Committee 2$/))
      await user.type(input(/^Committee 2$/), 'Welfare')
      await user.click(button('Remove department 2'))
      await user.type(input(/^Fellowship$/), 'Young Adults')
      await user.click(button('Add another fellowship'))
      await user.type(input(/^Fellowship 2$/), 'Women')
      await user.click(button('Continue'))
      await user.click(button('Back'))
      assert.equal(input(/^Fellowship 2$/).value, 'Women')
      await user.click(button('Continue'))
      await user.type(input(/Reason for change/), 'Confirmed current assignments')
      await user.click(button('Save changes'))
      assert.equal(records.length, 1)
      assert.equal(records[0].committee, 'Planning')
      assert.deepEqual(records[0].additionalCommittees, ['Welfare'])
      assert.equal(records[0].department, 'Choir')
      assert.deepEqual(records[0].additionalDepartments, [])
      assert.equal(records[0].fellowship, 'Young Adults')
      assert.deepEqual(records[0].additionalFellowships, ['Women'])
    },
  )

  await t.test('self-service cannot change additional units and preserves hidden fields', async () => {
    const person = {
      ...member,
      committee: 'Finance',
      additionalCommittees: ['Welfare'],
      department: 'Choir',
      additionalDepartments: ['Media'],
    }
    const records: MemberInput[] = []
    render(
      createElement(RegistrationDialog, {
        initial: person,
        selfService: true,
        orgSettings: { branch: false, department: false, fellowship: false, version: 1 },
        members: [person],
        onClose,
        onSave: async (data) => {
          records.push(data)
        },
      }),
    )
    await user.click(button('Continue'))
    assert.ok(input(/^Committee$/).disabled)
    assert.ok(input(/^Committee 2$/).disabled)
    assert.ok(input(/^Zone$/).disabled)
    assert.equal(screen.queryByRole('button', { name: /Add another|Remove committee/ }), null)
    assert.equal(screen.queryByLabelText(/Department|Fellowship|Branch or campus/), null)
    await user.click(button('Continue'))
    await user.type(input(/Reason for change/), 'Verified data')
    await user.click(button('Save changes'))
    assert.deepEqual(records, [{ ...initialValues(person), reason: 'Verified data' }])
  })

  await t.test('retry after partial import only sends unsaved profiles', async () => {
    const names: string[] = []
    render(
      createElement(ImportDialog, {
        members: [],
        onClose,
        onImport: async (data) => {
          names.push(data.firstName)
          if (names.length === 2) throw new Error('Connection interrupted')
        },
      }),
    )
    const data = [header, row, row.replace('Mercy,Daniel', 'Paul,Samuel').replace(/0000$/, '0001')].join(
      '\n',
    )
    await user.upload(input(/Choose CSV/), new window.File([data], 'members.csv', { type: 'text/csv' }))
    await user.click(await screen.findByRole('button', { name: 'Import selected (2)' }))
    await waitFor(() => assert.match(screen.getByRole('alert').textContent || '', /Stopped at row 3/))
    await user.click(button('Import selected (1)'))
    await waitFor(() => assert.equal(screen.getAllByText('Imported').length, 2))
    assert.deepEqual(names, ['Mercy', 'Paul', 'Paul'])
  })
})

test('blank spreadsheet rows do not truncate later profiles or shift review numbers', () => {
  const input = header + '\n' + ('\n' + row + '\n').repeat(maxRows)
  const result = previewCSV(input, [])
  assert.equal(result.rows.length, maxRows)
  assert.equal(result.rows[0].row, 3)
  assert.equal(result.rows.at(-1)?.row, maxRows * 2 + 1)
  assert.throws(() => previewCSV(input + row, []), /files/)
})
