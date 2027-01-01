import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Member } from '../shared/types'
import { WorkspaceContext, type ContextValue } from '../src/components/common'
import { DuplicateReview } from '../src/features/DuplicateReview'

test('duplicate review shows a pair only once, preserves the counterpart in searches and is admin-only', () => {
  const original: Member = {
    id: 'internal-1',
    publicId: 'COC-1234-AB',
    firstName: 'Emmanuel',
    middleName: 'James',
    surname: 'Sunday',
    registrationType: 'Existing Member',
    registrationDate: '2025-01-01',
    status: 'Active Member',
    dob: '1990-05-25',
    phone: '08012345678',
  }
  const duplicate: Member = {
    ...original,
    id: 'internal-2',
    publicId: 'COC-4567-CD',
    phone: '+2348012345678',
  }
  const different: Member = {
    ...original,
    id: 'internal-3',
    publicId: 'COC-8798-EF',
    phone: undefined,
    middleName: 'Peter',
    dob: '1991-10-31',
  }
  const members = [original, duplicate, different]
  function show(filtered: Member[], admin = true) {
    const value = { data: { members }, admin, station: { online: true } } as ContextValue
    return renderToStaticMarkup(
      h(WorkspaceContext.Provider, { value }, h(DuplicateReview, { members: filtered, filters: '' })),
    )
  }
  const html = show(members)
  assert.match(html, /1 possible duplicate/)
  assert.match(html, /Very high confidence/)
  assert.match(html, /All three names, date of birth and primary phone match/)
  assert.doesNotMatch(html, /Peter|internal-|08012345678/)
  assert.match(show([duplicate]), /COC-1234-AB/)
  assert.match(show([different]), /No likely duplicates/)
  assert.equal(show(members, false), '')
})
