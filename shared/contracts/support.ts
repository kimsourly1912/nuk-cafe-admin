import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { pathIdParam, withPath } from './common'

/**
 * Support access (step P5, D193; QP1 answered with the defaults, 2026-10-19): a cafe's owner allows
 * the platform team to look at the cafe's admin for 24 hours, read-only; any super admin may then
 * open it after a fresh two-step code. The owners see it and can end it at any time.
 */

export const SUPPORT_GRANT_HOURS = 24
/** A visit lasts at most this long (and never past the grant): then a new code is asked. */
export const SUPPORT_VISIT_MINUTES = 60

export interface SupportPerson {
  id: string
  /** `null` when the account can't be found any more. */
  name: string | null
}

export interface SupportVisit {
  id: string
  by: SupportPerson
  openedAt: string
  expiresAt: string
  closedAt: string | null
  /** Looking now: not closed, not past its hour, and the grant still in force. */
  active: boolean
}

export interface SupportGrant {
  id: string
  grantedBy: SupportPerson
  grantedAt: string
  expiresAt: string
  endedAt: string | null
  endedBy: SupportPerson | null
  /** Active: not ended and not expired. */
  active: boolean
  visits: SupportVisit[]
}

/** `GET /api/c/<slug>/admin/support`: the grant in force (if any) and the latest ones, newest first. */
export interface CafeSupport {
  active: SupportGrant | null
  history: SupportGrant[]
}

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
