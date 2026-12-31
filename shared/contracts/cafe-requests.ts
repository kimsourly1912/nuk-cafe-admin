import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { idempotent, nameSchema, nullableString, optionalEnumParam, optionalParam, optionalTextSchema, pageQuerySchema, pageSchema, pathIdParam, versionSchema, withPath } from './common'
import { phoneSchema } from './phone'
import { cafeRefSchema, slugAvailabilityQuerySchema, slugAvailabilitySchema, slugSchema, tenantDetailSchema } from './tenants'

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

/** `POST /api/me/cafe-requests`. The account comes from the session, never from the body. */
export const createCafeRequestSchema = v.object({
  ...cafeFields,
  /** E.164: the platform team calls back on it. */
  contactPhone: v.pipe(phoneSchema, v.check(phone => phone !== null, 'Phone is required')),
  note: optionalTextSchema(CAFE_REQUEST_NOTE_MAX),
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
  message: optionalTextSchema(CAFE_REQUEST_MESSAGE_MAX),
})
export type RejectCafeRequestInput = v.InferOutput<typeof rejectCafeRequestSchema>

/** `GET /api/platform/cafe-requests`: pending first, then newest; search by cafe name, address or the applicant's name. */
export const cafeRequestListQuerySchema = v.object({
  ...pageQuerySchema,
  status: optionalEnumParam(CAFE_REQUEST_STATUSES),
  search: optionalParam(v.pipe(v.string(), v.trim(), v.maxLength(100))),
})
export type CafeRequestListQuery = v.InferOutput<typeof cafeRequestListQuerySchema>

/** The applicant's own view: never the platform team's reason. */
export const myCafeRequestSchema = v.object({
  id: v.string(),
  cafeName: v.string(),
  slug: v.string(),
  branchName: v.string(),
  timezone: v.string(),
  contactPhone: nullableString,
  note: nullableString,
  status: v.picklist(CAFE_REQUEST_STATUSES),
  /** Rejected: the platform team's message to the applicant; `null` for the fixed text. */
  message: nullableString,
  /** Approved: the cafe, at its current address. */
  cafe: v.nullable(cafeRefSchema),
  createdAt: v.string(),
  decidedAt: nullableString,
  /** Send it back with Withdraw. */
  version: v.number(),
})
export type MyCafeRequest = v.InferOutput<typeof myCafeRequestSchema>

export const cafeRequestPersonSchema = v.object({
  id: v.string(),
  /** `null` when the account can't be found any more. */
  name: nullableString,
  email: nullableString,
})
export type CafeRequestPerson = v.InferOutput<typeof cafeRequestPersonSchema>

export const cafeRequestSummarySchema = v.object({
  id: v.string(),
  cafeName: v.string(),
  slug: v.string(),
  branchName: v.string(),
  timezone: v.string(),
  status: v.picklist(CAFE_REQUEST_STATUSES),
  applicant: cafeRequestPersonSchema,
  createdAt: v.string(),
  decidedAt: nullableString,
  version: v.number(),
})
export type CafeRequestSummary = v.InferOutput<typeof cafeRequestSummarySchema>

export const cafeRequestDetailSchema = v.object({
  ...cafeRequestSummarySchema.entries,
  contactPhone: nullableString,
  note: nullableString,
  /** The platform team's own reason for a rejection. */
  decisionReason: nullableString,
  applicantMessage: nullableString,
  decidedBy: v.nullable(cafeRequestPersonSchema),
  /** Approved: the cafe made from it. */
  cafe: v.nullable(cafeRefSchema),
  /** Whether the account can still be given a cafe (not banned, not a guest). */
  applicantEligible: v.boolean(),
  /** The cafes the applicant owns already. */
  applicantCafes: v.array(cafeRefSchema),
  /** Pending: whether no cafe has or had the address now (approval decides). */
  slugAvailable: v.nullable(v.boolean()),
})
export type CafeRequestDetail = v.InferOutput<typeof cafeRequestDetailSchema>

/** `POST …/{id}/approve`: the request and the cafe made from it. */
export const approvedCafeRequestSchema = v.object({
  request: cafeRequestDetailSchema,
  tenant: tenantDetailSchema,
})
export type ApprovedCafeRequest = v.InferOutput<typeof approvedCafeRequestSchema>

/** `GET /api/platform/cafe-requests/counts`: for the console's navigation and Overview. */
export const cafeRequestCountsSchema = v.object({ pending: v.number() })
export type CafeRequestCounts = v.InferOutput<typeof cafeRequestCountsSchema>

/** The applicant's side (`/api/me/cafe-requests`): their own requests only, the account from the session. */
export const cafeRequestsContract = {
  mine: oc
    .route({ method: 'GET', path: '/me/cafe-requests', tags: ['Cafe requests'], summary: 'The account\'s own cafe requests, newest first' })
    .output(v.array(myCafeRequestSchema)),
  create: idempotent({ method: 'POST', path: '/me/cafe-requests', tags: ['Cafe requests'], summary: 'Ask for a cafe', description: '409 `CAFE_REQUEST_OPEN` while another one is waiting. The account\'s limit of 3 new requests a day is 429 `DAILY_LIMIT_REACHED`, without `Retry-After`: it resets at midnight in Phnom Penh. A retry with the same key gets the request it made.', successStatus: 201 })
    .input(createCafeRequestSchema)
    .output(myCafeRequestSchema),
  withdraw: oc
    .route({ method: 'POST', path: '/me/cafe-requests/{requestId}/withdraw', tags: ['Cafe requests'], summary: 'Withdraw the account\'s pending request' })
    .input(withPath({ requestId: pathIdParam }, cafeRequestVersionSchema))
    .output(myCafeRequestSchema),
  slugAvailability: oc
    .route({ method: 'GET', path: '/me/cafe-requests/slug-availability', tags: ['Cafe requests'], summary: 'Whether an address is free (advisory)' })
    .input(slugAvailabilityQuerySchema)
    .output(slugAvailabilitySchema),
}

/** The platform console's Requests (`/api/platform/cafe-requests`, `cafeRequest` grants). */
export const platformCafeRequestsContract = {
  list: oc
    .route({ method: 'GET', path: '/platform/cafe-requests', tags: ['Platform: cafe requests'], summary: 'Cafe requests, pending first' })
    .input(cafeRequestListQuerySchema)
    .output(pageSchema(cafeRequestSummarySchema)),
  counts: oc
    .route({ method: 'GET', path: '/platform/cafe-requests/counts', tags: ['Platform: cafe requests'], summary: 'How many requests wait' })
    .output(cafeRequestCountsSchema),
  get: oc
    .route({ method: 'GET', path: '/platform/cafe-requests/{requestId}', tags: ['Platform: cafe requests'], summary: 'One request' })
    .input(v.object({ requestId: pathIdParam }))
    .output(cafeRequestDetailSchema),
  update: oc
    .route({ method: 'PATCH', path: '/platform/cafe-requests/{requestId}', tags: ['Platform: cafe requests'], summary: 'Correct a pending request\'s cafe details' })
    .input(withPath({ requestId: pathIdParam }, updateCafeRequestSchema))
    .output(cafeRequestDetailSchema),
  approve: oc
    .route({ method: 'POST', path: '/platform/cafe-requests/{requestId}/approve', tags: ['Platform: cafe requests'], summary: 'Approve: the cafe is created with the applicant as its owner' })
    .input(withPath({ requestId: pathIdParam }, cafeRequestVersionSchema))
    .output(approvedCafeRequestSchema),
  reject: oc
    .route({ method: 'POST', path: '/platform/cafe-requests/{requestId}/reject', tags: ['Platform: cafe requests'], summary: 'Reject with a reason' })
    .input(withPath({ requestId: pathIdParam }, rejectCafeRequestSchema))
    .output(cafeRequestDetailSchema),
}
