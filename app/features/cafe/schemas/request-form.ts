import * as v from 'valibot'
import type { CafeRequestStatus, CreateCafeRequestInput, MyCafeRequest } from '#shared/contracts/cafe-requests'
import { CAFE_REQUEST_NOTE_MAX } from '#shared/contracts/cafe-requests'
import { DEFAULT_PHONE_COUNTRY, parsePhone, PHONE_COUNTRIES } from '#shared/contracts/phone'
import type { PhoneCountry } from '#shared/contracts/phone'
import { nameSchema } from '#shared/contracts/common'
import { slugSchema } from '#shared/contracts/tenants'

/**
 * Request a cafe (D288): the cafe, its address, its first branch, a phone to call back on and an
 * optional note. The same rules as the server's `createCafeRequestSchema`; the phone is typed
 * with its country (D127) and sent as E.164.
 */
export interface CafeRequestForm {
  cafeName: string
  slug: string
  branchName: string
  timezone: string
  /** As typed, for `contactPhoneCountry`. */
  contactPhone: string
  contactPhoneCountry: PhoneCountry
  note: string
}

/** What's wrong with the phone: it's required here. */
function phoneProblem(form: Pick<CafeRequestForm, 'contactPhone' | 'contactPhoneCountry'>): string | undefined {
  if (!form.contactPhone.trim()) return 'Phone is required'
  const result = parsePhone(form.contactPhone, form.contactPhoneCountry)
  return result.ok ? undefined : result.message
}

export const requestFormSchema = v.pipe(v.object({
  cafeName: nameSchema(80, 'Cafe name'),
  slug: slugSchema,
  branchName: nameSchema(100, 'Branch name'),
  timezone: v.pipe(v.string(), v.trim(), v.minLength(1, 'Time zone is required')),
  contactPhone: v.string(),
  contactPhoneCountry: v.picklist(PHONE_COUNTRIES.map(country => country.code)),
  note: v.pipe(v.string(), v.trim(), v.maxLength(CAFE_REQUEST_NOTE_MAX, `Max ${CAFE_REQUEST_NOTE_MAX} characters`)),
}), v.forward(
  v.partialCheck([['contactPhone'], ['contactPhoneCountry']], form => !phoneProblem(form), issue => phoneProblem(issue.input as CafeRequestForm) ?? ''),
  ['contactPhone'],
))

export function emptyRequestForm(timezone = 'Asia/Phnom_Penh'): CafeRequestForm {
  return { cafeName: '', slug: '', branchName: 'Main branch', timezone, contactPhone: '', contactPhoneCountry: DEFAULT_PHONE_COUNTRY, note: '' }
}

/** The request as the API takes it: the phone as E.164, a blank note as none. */
export function toRequestBody(form: CafeRequestForm): CreateCafeRequestInput {
  const parsed = parsePhone(form.contactPhone.trim(), form.contactPhoneCountry)
  return {
    cafeName: form.cafeName.trim(),
    slug: form.slug.trim().toLowerCase(),
    branchName: form.branchName.trim(),
    timezone: form.timezone,
    contactPhone: parsed.ok ? parsed.e164 : form.contactPhone.trim(),
    note: form.note.trim() || null,
  }
}

/** The request Your cafes shows: the newest, while it waits or after it was rejected. */
export function shownRequest(requests: readonly MyCafeRequest[] | null | undefined): MyCafeRequest | undefined {
  const latest = requests?.[0]
  return latest && (latest.status === 'pending' || latest.status === 'rejected') ? latest : undefined
}

/** Whether a new request may be made now: none is waiting. */
export const canRequest = (requests: readonly MyCafeRequest[] | null | undefined) => !requests?.some(request => request.status === 'pending')

export const REQUEST_STATUS: Record<CafeRequestStatus, { label: string, color: 'neutral' | 'warning' | 'success' | 'error' }> = {
  pending: { label: 'Waiting for review', color: 'warning' },
  approved: { label: 'Approved', color: 'success' },
  rejected: { label: 'Not approved', color: 'error' },
  withdrawn: { label: 'Withdrawn', color: 'neutral' },
}

/** What a rejected request says without a message from the platform team. */
export const REJECTED_TEXT = 'The platform team didn\'t approve this request. You can ask again with more details about your cafe.'
