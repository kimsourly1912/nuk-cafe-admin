import * as v from 'valibot'
import { nameSchema, optionalParam, pageQuerySchema, textSchema, versionSchema } from './common'
import { phoneSchema } from './phone'
import type { CafeRef, TenantDetail } from './tenants'
import { slugSchema } from './tenants'

/**
 * Cafe requests (D288): an account with a verified email asks for a cafe (`/api/me/cafe-requests`);
 * a super admin edits it, approves it (the cafe is created with the applicant as its first owner)
 * or rejects it (`/api/platform/cafe-requests`). Free; never approved automatically.
 */

export const CAFE_REQUEST_STATUSES = ['pending', 'approved', 'rejected', 'withdrawn'] as const
export type CafeRequestStatus = typeof CAFE_REQUEST_STATUSES[number]

export const CAFE_REQUEST_NOTE_MAX = 1000
export const CAFE_REQUEST_REASON_MAX = 500
export const CAFE_REQUEST_MESSAGE_MAX = 500
/** The newest requests an applicant sees of their own. */
export const MY_CAFE_REQUESTS_LIMIT = 20

/** The same rules as New cafe's (`createTenantSchema`). */
const cafeFields = {
  cafeName: nameSchema(80, 'Cafe name'),
  slug: slugSchema,
  branchName: nameSchema(100, 'Branch name'),
  /** An IANA zone (`Asia/Phnom_Penh`); the server checks it's known. */
  timezone: v.pipe(v.string(), v.trim(), v.minLength(1, 'Time zone is required'), v.maxLength(64)),
}

/** Blank is no value. */
const optionalText = (max: number) => v.pipe(textSchema(max), v.transform(text => text || null))

/** `POST /api/me/cafe-requests`. The account comes from the session, never from the body. */
export const createCafeRequestSchema = v.object({
  ...cafeFields,
  /** E.164: the platform team calls back on it. */
  contactPhone: v.pipe(phoneSchema, v.check(phone => phone !== null, 'Phone is required')),
  note: optionalText(CAFE_REQUEST_NOTE_MAX),
})
export type CreateCafeRequestInput = v.InferOutput<typeof createCafeRequestSchema>

/** `POST /api/me/cafe-requests/{id}/withdraw` and `POST /api/platform/cafe-requests/{id}/approve`. */
export const cafeRequestVersionSchema = v.object({ version: versionSchema })
export type CafeRequestVersionInput = v.InferOutput<typeof cafeRequestVersionSchema>

/** `PATCH /api/platform/cafe-requests/{id}`: the platform team corrects the cafe's details while it's pending. */
export const updateCafeRequestSchema = v.object({ version: versionSchema, ...cafeFields })
export type UpdateCafeRequestInput = v.InferOutput<typeof updateCafeRequestSchema>

/** `POST /api/platform/cafe-requests/{id}/reject`: why (the platform team's), and what the applicant reads. */
export const rejectCafeRequestSchema = v.object({
  version: versionSchema,
  reason: nameSchema(CAFE_REQUEST_REASON_MAX, 'Reason'),
  message: optionalText(CAFE_REQUEST_MESSAGE_MAX),
})
export type RejectCafeRequestInput = v.InferOutput<typeof rejectCafeRequestSchema>

/** `GET /api/platform/cafe-requests`: pending first, then newest; search by cafe name, address or the applicant's name. */
export const cafeRequestListQuerySchema = v.object({
  ...pageQuerySchema,
  status: optionalParam(v.picklist(CAFE_REQUEST_STATUSES)),
  search: optionalParam(v.pipe(v.string(), v.trim(), v.maxLength(100))),
})
export type CafeRequestListQuery = v.InferOutput<typeof cafeRequestListQuerySchema>

/** The applicant's own view: never the platform team's reason. */
export interface MyCafeRequest {
  id: string
  cafeName: string
  slug: string
  branchName: string
  timezone: string
  contactPhone: string | null
  note: string | null
  status: CafeRequestStatus
  /** Rejected: the platform team's message to the applicant; `null` for the fixed text. */
  message: string | null
  /** Approved: the cafe, at its current address. */
  cafe: CafeRef | null
  createdAt: string
  decidedAt: string | null
  /** Send it back with Withdraw. */
  version: number
}

export interface CafeRequestPerson {
  id: string
  /** `null` when the account can't be found any more. */
  name: string | null
  email: string | null
}

export interface CafeRequestSummary {
  id: string
  cafeName: string
  slug: string
  branchName: string
  timezone: string
  status: CafeRequestStatus
  applicant: CafeRequestPerson
  createdAt: string
  decidedAt: string | null
  version: number
}

export interface CafeRequestDetail extends CafeRequestSummary {
  contactPhone: string | null
  note: string | null
  /** The platform team's own reason for a rejection. */
  decisionReason: string | null
  applicantMessage: string | null
  decidedBy: CafeRequestPerson | null
  /** Approved: the cafe made from it. */
  cafe: CafeRef | null
  /** Whether the account can still be given a cafe (not banned, not a guest). */
  applicantEligible: boolean
  /** The cafes the applicant owns already. */
  applicantCafes: CafeRef[]
  /** Pending: whether no cafe has or had the address now (approval decides). */
  slugAvailable: boolean | null
}

/** `POST …/{id}/approve`: the request and the cafe made from it. */
export interface ApprovedCafeRequest {
  request: CafeRequestDetail
  tenant: TenantDetail
}

/** `GET /api/platform/cafe-requests/counts`: for the console's navigation and Overview. */
export interface CafeRequestCounts {
  pending: number
}
