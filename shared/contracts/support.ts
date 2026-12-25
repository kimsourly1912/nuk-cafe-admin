import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { cafeSlugParam, pathIdParam, withPath } from './common'

/**
 * Support access (step P5, D193; QP1 answered with the defaults, 2026-10-19): a cafe's owner allows
 * the platform team to look at the cafe's admin for 24 hours, read-only; any super admin may then
 * open it after a fresh two-step code. The owners see it and can end it at any time.
 */

export const SUPPORT_GRANT_HOURS = 24
/** A visit lasts at most this long (and never past the grant): then a new code is asked. */
export const SUPPORT_VISIT_MINUTES = 60

export type SupportPerson = v.InferOutput<typeof supportPersonSchema>

export type SupportVisit = v.InferOutput<typeof supportVisitSchema>

export type SupportGrant = v.InferOutput<typeof supportGrantSchema>

/** `GET /api/c/<slug>/admin/support`: the grant in force (if any) and the latest ones, newest first. */
export type CafeSupport = v.InferOutput<typeof cafeSupportSchema>

/** `POST /api/platform/tenants/{id}/support/open`: a fresh code from the super admin's authenticator app. */
export const openSupportSchema = v.object({
  code: v.pipe(v.string(), v.trim(), v.regex(/^\d{6}$/, 'Enter the 6-digit code from your app')),
})
export type OpenSupportInput = v.InferOutput<typeof openSupportSchema>

export const supportOpenedSchema = v.object({
  /** The cafe's admin, to open with a full page load. */
  path: v.string(),
  expiresAt: v.string(),
})
export type SupportOpened = v.InferOutput<typeof supportOpenedSchema>

/** On a cafe in the console: whether its owner allows support now. */
export const tenantSupportSchema = v.object({
  grantedAt: v.string(),
  expiresAt: v.string(),
})
export type TenantSupport = v.InferOutput<typeof tenantSupportSchema>

/** A super admin's support visit to a cafe (P5, D193). */
export const platformSupportContract = {
  open: oc
    .route({ method: 'POST', path: '/platform/tenants/{tenantId}/support/open', tags: ['Platform: support'], summary: 'Open a support visit with a fresh two-step code' })
    .input(withPath({ tenantId: pathIdParam }, openSupportSchema))
    .output(supportOpenedSchema),
  close: oc
    .route({ method: 'POST', path: '/platform/tenants/{tenantId}/support/close', tags: ['Platform: support'], summary: 'Leave the cafe: close this session\'s visits' })
    .input(v.object({ tenantId: pathIdParam }))
    .output(v.object({ closed: v.literal(true) })),
}

// --- The cafe's side (D291 A4i) ---

export const supportPersonSchema = v.object({
  id: v.string(),
  /** `null` when the account can't be found any more. */
  name: v.nullable(v.string()),
})

export const supportVisitSchema = v.object({
  id: v.string(),
  by: supportPersonSchema,
  openedAt: v.string(),
  expiresAt: v.string(),
  closedAt: v.nullable(v.string()),
  /** Looking now: not closed, not past its hour, and the grant still in force. */
  active: v.boolean(),
})

export const supportGrantSchema = v.object({
  id: v.string(),
  grantedBy: supportPersonSchema,
  grantedAt: v.string(),
  expiresAt: v.string(),
  endedAt: v.nullable(v.string()),
  endedBy: v.nullable(supportPersonSchema),
  /** Active: not ended and not expired. */
  active: v.boolean(),
  visits: v.array(supportVisitSchema),
})

/** The grant in force (if any) and the latest ones, newest first. */
export const cafeSupportSchema = v.object({
  active: v.nullable(supportGrantSchema),
  history: v.array(supportGrantSchema),
})

const SUPPORT = ['Admin: support access']
const cafePath = { slug: cafeSlugParam }

/** The owner allows, sees and ends platform support (P5, D193): `support:grant`. Each answers the whole state. */
export const adminSupportContract = {
  get: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/support', tags: SUPPORT, summary: 'The support access in force and the latest' })
    .input(v.object(cafePath))
    .output(cafeSupportSchema),
  allow: oc
    .route({ method: 'POST', path: '/c/{slug}/admin/support', tags: SUPPORT, summary: `Allow platform support for ${SUPPORT_GRANT_HOURS} hours, read-only` })
    .input(v.object(cafePath))
    .output(cafeSupportSchema),
  end: oc
    .route({ method: 'POST', path: '/c/{slug}/admin/support/{grantId}/end', tags: SUPPORT, summary: 'End support access now (its visits end too)' })
    .input(v.object({ ...cafePath, grantId: pathIdParam }))
    .output(cafeSupportSchema),
  endVisit: oc
    .route({ method: 'POST', path: '/c/{slug}/admin/support/visits/{visitId}/end', tags: SUPPORT, summary: 'Shut out the person behind a visit now (all their open visits), leaving the access' })
    .input(v.object({ ...cafePath, visitId: pathIdParam }))
    .output(cafeSupportSchema),
}
