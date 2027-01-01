export const reviewFields = {
  firstName: 'First name',
  middleName: 'Middle name',
  surname: 'Surname',
  dob: 'Date of birth',
  lga: 'Local government area',
  stateOfOrigin: 'State of origin',
  phone: 'Primary phone',
  whatsapp: 'WhatsApp number',
  email: 'Email address',
  zone: 'Zone',
  department: 'Primary department',
  committee: 'Primary committee',
  fellowship: 'Primary fellowship',
}
export type ReviewField = keyof typeof reviewFields
export type JoinDetails = {
  firstName: string
  surname: string
  middleName?: string
  phone: string
  signature: string
  adult: true
  consent: true
}
export type PortalRequest = {
  id: string
  createdAt: string
  memberId?: string
  status: 'Pending' | 'Approved' | 'Declined'
} & (
  | { kind: 'Registration'; details: JoinDetails }
  | { kind: 'Profile correction'; field: ReviewField; value?: string; previous?: string }
  | { kind: 'Lost card' | 'Pastoral contact' }
)
export type PortalOptions = { activation: boolean; registration: boolean }
