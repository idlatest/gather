import { useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { ArrowRight, Check, Plus, X } from 'lucide-react'
import type { Member, MemberInput, OrgUnit, OrgKind, OrgSettings } from '../../../shared/types'
import { extraKeys, isEnabled, maxAssignments, unitNames } from '../../../shared/organization'
import { duplicateDirectory } from '../../../shared/dedup'
import { membershipId } from '../../lib/analytics'
import { reviewFields } from '../../../shared/portal'
import {
  channels,
  cleanInput,
  initialValues,
  maritalStatuses,
  memberTypes,
  statuses,
  textLimit,
  today,
  validate,
  visitorTypes,
  type Errors,
  type MultipleKind,
} from './member'
import { Dialog } from './Dialog'

export { ImportDialog } from './ImportDialog'

type Props = {
  members: Member[]
  units?: OrgUnit[]
  orgSettings?: OrgSettings
  initial?: Member
  visitor?: boolean
  convertVisitor?: boolean
  selfService?: boolean
  onSave: (data: MemberInput) => Promise<void>
  onClose: () => void
}

type TextField = Exclude<
  keyof MemberInput,
  'consent' | 'contactConsent' | (typeof extraKeys)[MultipleKind]
>
type FieldOptions = {
  required?: boolean
  type?: 'date' | 'tel' | 'email'
  options?: readonly string[]
  suggestions?: string[]
  hint?: string
  wide?: boolean
}
const steps = ['Personal details', 'Church & care', 'Declaration']
const finalFields = new Set(['consent', 'contactConsent', 'signature', 'signedDate', 'reason'])
const adminFields = new Set([
  ...Object.keys(reviewFields),
  'registrationType',
  'registrationDate',
  'status',
  'branch',
  'household',
  'relationship',
  'baptismYear',
])
const churchFields = new Set([
  'baptismYear',
  'branch',
  'department',
  'committee',
  'zone',
  'fellowship',
  'household',
  'relationship',
  'occupation',
  'skills',
  'emergencyName',
  'emergencyRelationship',
  'emergencyPhone',
])

function stepOf(key: string) {
  return finalFields.has(key) ? 2 : churchFields.has(key) ? 1 : 0
}

export function RegistrationDialog({
  members,
  units,
  orgSettings,
  initial,
  visitor,
  convertVisitor,
  selfService,
  onSave,
  onClose,
}: Props) {
  const converting = convertVisitor && initial?.status === 'Visitor' && !selfService
  const [value, setValue] = useState<MemberInput>(() => {
    const values = initialValues(initial, visitor)
    if (!converting) return values
    return {
      ...values,
      registrationType: 'New Member',
      status: 'New Member',
      registrationDate: today(),
      consent: false,
      contactConsent: false,
      signature: undefined,
      signedDate: undefined,
      reason: 'Visitor registered as a member',
    }
  })
  const [step, setStep] = useState(0)
  const [errors, setErrors] = useState<Errors>({})
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [reviewed, setReviewed] = useState('')
  const body = useRef<HTMLDivElement>(null)
  const focusAfterStep = useRef<string | null>(null)
  const short = value.status === 'Visitor'
  const final = short || step === 2
  const options = useMemo(() => {
    const list = (key: OrgKind) =>
      Array.from(
        new Set([
          ...members.flatMap((m) => unitNames(m, key)),
          ...(units ?? []).filter((u) => u.kind === key).map((u) => u.name),
        ]),
      ).sort()
    return {
      branch: list('branch'),
      department: list('department'),
      fellowship: list('fellowship'),
      zone: list('zone'),
      committee: list('committee'),
      household: list('household'),
    }
  }, [members, units])

  const directory = useMemo(() => {
    const index = duplicateDirectory<Member>()
    if (!selfService) {
      for (const person of members) if (person.id !== initial?.id) index.add(person, person)
    }
    return index
  }, [members, initial?.id, selfService])
  const { firstName, surname, middleName, dob, phone, email } = value
  const match = useMemo(() => {
    const identity = { firstName, surname, middleName, dob, phone, email }
    const hits = directory.check(identity, initial)
    if (!hits.length) return null
    return {
      hits,
      strongest: hits[0],
      key: JSON.stringify([identity, hits.map((hit) => [hit.person.id, hit.confidence, hit.detail])]),
    }
  }, [directory, initial, firstName, surname, middleName, dob, phone, email])

  useLayoutEffect(() => {
    const area = body.current
    const focus = focusAfterStep.current
    if (!area || focus === null) return
    focusAfterStep.current = null
    if (!focus) area.scrollTop = 0
    const target = focus ? area.querySelector<HTMLElement>(`[name="${focus}"]`) : area
    target?.focus()
  })

  function move(next: number, focus = '') {
    focusAfterStep.current = focus
    setStep(next)
  }

  function update(key: keyof MemberInput, item: string | boolean) {
    setMessage('')
    const identityChanged = ['firstName', 'surname', 'middleName', 'dob', 'phone', 'email'].includes(key)
    if (identityChanged) setReviewed('')
    setErrors((old) => ({
      ...old,
      [key]: undefined,
      ...(identityChanged && { firstName: undefined, duplicateOverrideReason: undefined }),
    }))
    setValue((current) => {
      const next = { ...current, [key]: item }
      if (identityChanged) delete next.duplicateOverrideReason
      if (key === 'registrationType') {
        if (String(item).endsWith('Visitor')) next.status = 'Visitor'
        else if (['Visitor', 'New Member', 'Active Member'].includes(current.status)) {
          // A change of registration type must not reinstate a former member or cancel leave.
          next.status = item === 'New Member' ? 'New Member' : 'Active Member'
        }
        if ((current.status === 'Visitor') !== (next.status === 'Visitor')) {
          // A visitor's earlier declaration only covers visits. Do not reuse it
          // when that person signs up for membership.
          next.consent = false
          next.contactConsent = false
          delete next.signature
          delete next.signedDate
          if (next.status === 'Visitor') {
            const { firstName, surname, phone, email, preferredChannel, reason, registrationType } = next
            return {
              ...initialValues(initial, true),
              firstName,
              surname,
              phone,
              email,
              preferredChannel,
              reason,
              registrationType,
            }
          }
          next.registrationDate = today()
        }
      }
      if (key === 'consent' && item && !current.signedDate) next.signedDate = today()
      return next
    })
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    const data = cleanInput(value)
    const issues = validate(data, !!initial)
    const hit = match?.strongest
    if (hit?.action !== 'review') delete data.duplicateOverrideReason
    if (hit && (hit.action === 'block' || (hit.action === 'review' && reviewed !== match?.key)))
      issues.firstName = `The ${hit.reason} matches another record. Check ${membershipId(hit.person)} before continuing.`
    else if (hit?.action === 'review' && (data.duplicateOverrideReason?.length ?? 0) < 8)
      issues.duplicateOverrideReason = 'Explain the exception in at least 8 characters.'
    const visible = Object.entries(issues).filter(([key]) => final || stepOf(key) <= step)
    setErrors(Object.fromEntries(visible))
    if (visible.length) {
      const [key] = visible[0]!
      move(short ? 0 : stepOf(key), key)
      return
    }
    if (!final) return move(step + 1)
    setBusy(true)
    try {
      await onSave(data)
      onClose()
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : 'Unable to save. Check the connection and try again.',
      )
      setBusy(false)
    }
  }

  function field(key: TextField, label: string, cfg: FieldOptions = {}) {
    const common = {
      name: key,
      value: value[key] ?? '',
      required: cfg.required,
      disabled: selfService && adminFields.has(key),
      'aria-invalid': !!errors[key],
      'aria-describedby': errors[key] ? `error-${key}` : undefined,
      onChange: (e: { target: { value: string } }) => update(key, e.target.value),
    }
    return (
      <label className={cfg.wide ? 'reg-field reg-wide' : 'reg-field'}>
        <span>
          {label}
          {cfg.required ? <b> *</b> : null}
        </span>
        {cfg.options ? (
          <select {...common}>
            {!cfg.required && <option value="">Select</option>}
            {cfg.options.map((choice) => (
              <option key={choice} value={choice}>
                {choice}
              </option>
            ))}
          </select>
        ) : (
          <input
            {...common}
            type={cfg.type ?? 'text'}
            max={cfg.type === 'date' ? today() : undefined}
            maxLength={textLimit(key)}
            placeholder={cfg.hint}
            list={cfg.suggestions ? `list-${key}` : undefined}
          />
        )}
        {cfg.suggestions && (
          <datalist id={`list-${key}`}>
            {cfg.suggestions.map((option) => (
              <option key={option} value={option} />
            ))}
          </datalist>
        )}
        {errors[key] && (
          <small id={`error-${key}`} className="reg-error">
            {errors[key]}
          </small>
        )}
      </label>
    )
  }

  function assignments(kind: MultipleKind, label: string) {
    if (!isEnabled(orgSettings, kind)) return null
    const extra = extraKeys[kind]
    const names = [value[kind] ?? '', ...(value[extra] ?? [])]
    const rowName = (index: number) => (index ? kind + '-' + index : kind)
    function change(next: string[], focus?: number) {
      if (selfService) return
      if (focus !== undefined) focusAfterStep.current = rowName(focus)
      setMessage('')
      setErrors((current) => ({ ...current, [kind]: undefined }))
      setValue((current) => ({
        ...current,
        [kind]: next[0] ?? '',
        ...(next.length > 1 || current[extra] ? { [extra]: next.slice(1) } : {}),
      }))
    }
    return (
      <div className="reg-field reg-assignment">
        <label htmlFor={kind}>{label}</label>
        {names.map((name, i) => (
          <div className="reg-assignment-row" key={i}>
            <input
              id={rowName(i)}
              name={rowName(i)}
              aria-label={i ? label + ' ' + (i + 1) : undefined}
              aria-invalid={!!errors[kind]}
              aria-describedby={errors[kind] ? 'error-' + kind : undefined}
              value={name}
              list={'list-' + kind}
              maxLength={textLimit(kind)}
              disabled={selfService}
              onChange={(e) =>
                change(names.map((current, index) => (index === i ? e.target.value : current)))
              }
            />
            {!selfService && names.length > 1 && (
              <button
                type="button"
                aria-label={'Remove ' + kind + ' ' + (i + 1)}
                onClick={() =>
                  change(
                    names.filter((_, n) => n !== i),
                    Math.max(0, i - 1),
                  )
                }
              >
                <X size={15} />
              </button>
            )}
          </div>
        ))}
        <datalist id={'list-' + kind}>
          {options[kind].map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        {errors[kind] && (
          <small id={'error-' + kind} className="reg-error">
            {errors[kind]}
          </small>
        )}
        {!selfService && names.length < maxAssignments && (
          <button
            type="button"
            className="reg-add-assignment"
            disabled={names.some((name) => !name.trim())}
            onClick={() => change([...names, ''], names.length)}
          >
            <Plus size={14} /> Add another {kind}
          </button>
        )}
      </div>
    )
  }

  return (
    <Dialog
      title={
        converting
          ? 'Register as member'
          : initial
            ? 'Edit profile'
            : short
              ? 'Register visitor'
              : 'Add member'
      }
      description={
        initial
          ? `${initial.firstName} ${initial.surname} · ${membershipId(initial)}`
          : short
            ? 'Record a visit with just the essentials.'
            : 'Complete the required fields marked with an asterisk.'
      }
      busy={busy}
      onClose={onClose}
    >
      <form className="reg-form" onSubmit={submit} noValidate autoComplete="off">
        {!short && (
          <ol className="reg-steps">
            {steps.map((label, i) => (
              <li key={label} aria-current={step === i ? 'step' : undefined} data-done={i < step}>
                <span>{step > i ? <Check size={14} /> : i + 1}</span>
                {label}
              </li>
            ))}
          </ol>
        )}
        <div className="reg-body" tabIndex={-1} ref={body}>
          <fieldset className="reg-grid" disabled={busy}>
            {converting && step === 0 && (
              <p className="reg-wide reg-info">
                Keep this visitor’s ID, attendance and follow-up history. Confirm the joining date and
                collect a new declaration and contact preferences.
              </p>
            )}
            {selfService && !final && (
              <p className="reg-wide reg-info">
                Use Member requests to correct identity, contact or church details.
              </p>
            )}
            {step === 0 && (
              <>
                {field('registrationType', 'Registration type', {
                  required: true,
                  options:
                    initial?.status === 'Visitor' && !converting
                      ? [...visitorTypes, ...memberTypes]
                      : short
                        ? visitorTypes
                        : memberTypes,
                })}
                {field('registrationDate', 'Registration date', { type: 'date', required: true })}
                {field('firstName', 'First name', { required: true })}
                {field('surname', 'Surname', { required: true })}
                {!short && (
                  <>
                    {field('middleName', 'Middle name')}
                    {field('status', 'Membership status', { options: statuses, required: true })}
                    {field('gender', 'Gender', { options: ['Male', 'Female'] })}
                    {field('dob', 'Date of birth', { type: 'date' })}
                    {field('maritalStatus', 'Marital status', { options: maritalStatuses })}
                    {field('anniversary', 'Wedding anniversary', { type: 'date' })}
                    <h3 className="reg-wide">Place of origin</h3>
                    {field('stateOfOrigin', 'State of origin')}
                    {field('lga', 'Local government area (LGA)')}
                    <h3 className="reg-wide">Contact information</h3>
                  </>
                )}
                {field('phone', 'Primary phone', { type: 'tel' })}
                {field('email', 'Email address', { type: 'email' })}
                {match && (
                  <div
                    className={`reg-wide reg-warning reg-match-${match.strongest.action}`}
                    role="status"
                  >
                    {match.hits.map(({ person, confidence, detail }) => (
                      <div key={person.id} className="reg-match">
                        <strong>
                          {[person.firstName, person.middleName, person.surname]
                            .filter(Boolean)
                            .join(' ')}{' '}
                          ({membershipId(person)})
                        </strong>
                        <span>{confidence} confidence</span>
                        <p>{detail}</p>
                      </div>
                    ))}
                    {match.strongest.action === 'block' ? (
                      <p>
                        {match.strongest.reason === 'email'
                          ? 'Email addresses must be unique. Check the existing profile.'
                          : 'Use the existing profile or correct the matching details before saving.'}
                      </p>
                    ) : match.strongest.action === 'review' ? (
                      <>
                        <p>Check the existing profile before adding a separate record.</p>
                        <label className="reg-check">
                          <input
                            type="checkbox"
                            checked={reviewed === match.key}
                            onChange={(e) => {
                              setReviewed(e.target.checked ? match.key : '')
                              setErrors((old) => ({ ...old, firstName: undefined }))
                            }}
                          />
                          I confirmed these are different people.
                        </label>
                        {reviewed === match.key &&
                          field('duplicateOverrideReason', 'Reason for the exception', {
                            required: true,
                            hint: 'For example, siblings share a phone',
                          })}
                      </>
                    ) : (
                      <p>You can continue if these are different people.</p>
                    )}
                  </div>
                )}
                {!short && (
                  <>
                    {field('altPhone', 'Alternative phone', { type: 'tel' })}
                    {field('whatsapp', 'WhatsApp number', { type: 'tel' })}
                  </>
                )}
                {field('preferredChannel', 'Preferred contact method', { options: channels })}
                {short &&
                  value.preferredChannel === 'WhatsApp' &&
                  field('whatsapp', 'WhatsApp number', { type: 'tel' })}
                {short && (value.contactConsent || value.dob) && (
                  <>
                    {field('dob', 'Date of birth (optional)', { type: 'date' })}
                    <p>
                      Automated visitor welcomes require a confirmed adult birth date and contact
                      permission.
                    </p>
                  </>
                )}
                {!short && (
                  <>
                    <h3 className="reg-wide">Residential address</h3>
                    {field('street', 'Street or area')}
                    {field('city', 'City or town')}
                    {field('state', 'State')}
                    {field('country', 'Country')}
                  </>
                )}
              </>
            )}
            {step === 1 && (
              <>
                {assignments('committee', 'Committee')}
                {field('zone', 'Zone', { suggestions: options.zone })}
                {assignments('department', 'Department')}
                {assignments('fellowship', 'Fellowship')}
                {isEnabled(orgSettings, 'branch') &&
                  field('branch', 'Branch or campus', { suggestions: options.branch })}
                {field('baptismYear', 'Year of baptism', { hint: 'YYYY' })}
                <h3 className="reg-wide">Household</h3>
                {field('household', 'Household name', {
                  suggestions: options.household,
                  hint: 'Choose or type a unique name',
                })}
                {field('relationship', 'Relationship to household head')}
                <h3 className="reg-wide">Skills & volunteering</h3>
                {field('occupation', 'Occupation or profession')}
                {field('skills', 'Skills or expertise')}
                <h3 className="reg-wide">Emergency contact</h3>
                {field('emergencyName', 'Full name', { wide: true })}
                {field('emergencyRelationship', 'Relationship')}
                {field('emergencyPhone', 'Emergency phone', { type: 'tel' })}
              </>
            )}
            {final && (
              <>
                <h3 className="reg-wide">Privacy & consent</h3>
                <p className="reg-wide reg-info">
                  Authorized church staff use these details to manage {short ? 'visits' : 'membership'},
                  attendance, activities and care. Optional details may be left blank. Contact the church
                  data administrator to correct a record.
                </p>
                <label className="reg-wide reg-check">
                  <input
                    type="checkbox"
                    name="consent"
                    required
                    checked={!!value.consent}
                    aria-invalid={!!errors.consent}
                    onChange={(e) => update('consent', e.target.checked)}
                  />
                  <span>
                    The {short ? 'visitor' : 'member'} or guardian confirms the details are accurate and
                    agrees to this use. *
                  </span>
                </label>
                {errors.consent && (
                  <small className="reg-wide reg-error" role="alert">
                    {errors.consent}
                  </small>
                )}
                <label className="reg-wide reg-check">
                  <input
                    type="checkbox"
                    name="contactConsent"
                    checked={!!value.contactConsent}
                    onChange={(e) => update('contactConsent', e.target.checked)}
                  />
                  <span>They also agree to receive optional church messages.</span>
                </label>
                {!short && (
                  <>
                    {field('signature', 'Signature (typed name)', { required: true })}
                    {field('signedDate', 'Date signed', { type: 'date', required: true })}
                  </>
                )}
                {initial &&
                  field('reason', 'Reason for change', {
                    required: true,
                    wide: true,
                    hint: 'Include the transfer or assignment details if applicable',
                  })}
              </>
            )}
          </fieldset>
        </div>
        {message && (
          <div className="reg-alert" role="alert">
            {message}
          </div>
        )}
        <footer className="reg-footer">
          <button type="button" disabled={busy} onClick={() => (step ? move(step - 1) : onClose())}>
            {step ? 'Back' : 'Cancel'}
          </button>
          <button type="submit" className="reg-primary" disabled={busy}>
            {busy
              ? 'Saving…'
              : !final
                ? 'Continue'
                : initial
                  ? 'Save changes'
                  : short
                    ? 'Register visitor'
                    : 'Add member'}
            {!final && <ArrowRight size={16} />}
          </button>
        </footer>
      </form>
    </Dialog>
  )
}
