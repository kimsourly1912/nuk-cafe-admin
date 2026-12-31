import type { H3Event } from 'h3'
import { implement } from '@orpc/server'
import { apiContract } from '#shared/contracts/api'
import type { PlanFeature } from '#shared/contracts/plans'
import type { BranchPermission, PlatformPermission, TenantPermission } from '#server/features/identity'
import { requireUnlockedBranch } from '#server/features/branches'
import { requirePlanFeature } from '#server/features/plans'
import { requireBranchPermission, requireConfirmation, requireCustomer, requirePermission, requirePlatformPermission, requireSignedIn, requireTenant } from '#server/utils/access'
import { useDb } from '#server/utils/db'
import { readIdempotencyKey } from '#server/utils/idempotency'
import { requireTelegram } from '#server/utils/telegram'
import { readIdParam } from '#server/utils/validation'

/**
 * What every procedure gets: the h3 event of the request. Our access helpers take it, so a
 * procedure checks access exactly like a file route did (docs/server/security.md → Checking).
 */
export interface ApiContext {
  event: H3Event
}

/**
 * The implementer of the API contract (docs/plans/api-contract.md). A feature implements its part
 * in `<feature>.procedures.ts`: `api.admin.cafe.get.use(admin({ settings: ['manage'] })).handler(…)`.
 * Same shape as a route: who, allowed? (the middleware), then one service call. The input is
 * already validated against the contract, with path parameters taking precedence over the body.
 *
 * Validation runs after the middlewares, right before the handler (`initialInputValidationIndex`
 * past them, clamped by oRPC): access is checked first, as in a file route, so a caller who may
 * not act never learns which fields would have been refused.
 */
export const api = implement(apiContract, { initialInputValidationIndex: Number.POSITIVE_INFINITY }).$context<ApiContext>()

/**
 * A cafe's admin (`/c/{slug}/admin/…`): the caller's role in the cafe must grant the permissions
 * (`requirePermission`, which resolves the cafe from the path and checks the workspace session).
 * Puts the `actor` in the context for the handler.
 */
export function admin(permissions: TenantPermission) {
  return api.middleware(async ({ context, next }) => next({
    context: { actor: await requirePermission(context.event, permissions) },
  }))
}

/**
 * The platform console (`/platform/…`, D142): a super admin with the platform permissions, on a
 * workspace session (a day from sign-in, D243). Puts the `actor` in the context. It acts in no cafe.
 */
export function platform(permissions: PlatformPermission) {
  return api.middleware(async ({ context, next }) => next({
    context: { actor: await requirePlatformPermission(context.event, permissions) },
  }))
}

/**
 * A dangerous change (D246): the session confirmed the password in the last 15 minutes, else 403
 * `CONFIRMATION_REQUIRED` (the app asks and sends the request again). Use it after the permission check.
 */
export function confirmed() {
  return api.middleware(async ({ context, next }) => {
    await requireConfirmation(context.event)
    return next()
  })
}

/** What `includes` needs from the access check before it. */
const afterAccess = implement(apiContract).$context<ApiContext & { actor: { tenantId: string } }>()

/**
 * A paid feature (D328): the plan of the cafe the access check found must include it, else 403
 * `PLAN_REQUIRED`. Use it right after `admin(…)` or `branch(…)`: someone whose role doesn't allow the
 * action is refused for that first.
 */
export function includes(feature: PlanFeature) {
  return afterAccess.middleware(async ({ context, next }) => {
    await requirePlanFeature(useDb(), context.actor.tenantId, feature)
    return next()
  })
}

/**
 * A change to one branch in the admin (D328): 403 `BRANCH_LOCKED` while the branch is over the plan's
 * limit, when it is for reading only. Use it right after `admin(…)`, on a path with a `branchId`; the
 * counter's own check is in `branch(…)`.
 */
export function unlockedBranch() {
  return afterAccess.middleware(async ({ context, next }) => {
    await requireUnlockedBranch(useDb(), context.actor.tenantId, readIdParam(context.event, 'branchId', 'This branch'))
    return next()
  })
}

/**
 * A cafe's public surface (`/c/{slug}/public/…`): the cafe the path names (unknown 404, paused 403
 * `TENANT_SUSPENDED`), for anyone. Puts the `tenant` in the context.
 */
export function publicCafe() {
  return api.middleware(async ({ context, next }) => next({
    context: { tenant: await requireTenant(context.event) },
  }))
}

/**
 * A branch's counter (`/c/{slug}/counter/{branchId}/…`, D101, D198): the caller's role at the
 * path's branch must grant the permissions (or they own the cafe); never a cafe-wide permission.
 * Unknown, archived, other cafes' and other people's branches are 404. Puts the `actor` (with its
 * `branchId`) in the context.
 */
export function branch(permissions: BranchPermission) {
  return api.middleware(async ({ context, next }) => next({
    context: { actor: await requireBranchPermission(context.event, readIdParam(context.event, 'branchId', 'The branch'), permissions) },
  }))
}

/**
 * Telegram on this server (D112): its settings and bot API in the context, else 404 as if the
 * endpoint didn't exist (`requireTelegram`). It comes before the cafe's access check, as in the
 * file routes it replaced (whether this server has a bot is no cafe's data); a signed-out caller is
 * still refused first, by the admin API's route rule (`auth: 'user'` in nuxt.config.ts).
 */
export function telegram() {
  return api.middleware(async ({ context, next }) => next({
    context: { telegram: requireTelegram(context.event) },
  }))
}

/** The customer site, signed in as an account or a guest (D156): reading their own orders. */
export function signedIn() {
  return api.middleware(async ({ context, next }) => next({
    context: { actor: await requireSignedIn(context.event) },
  }))
}

/** The customer site, acting as a customer (an account or a named guest): placing and cancelling. */
export function customer() {
  return api.middleware(async ({ context, next }) => next({
    context: { actor: await requireCustomer(context.event) },
  }))
}

/**
 * An action that must never apply twice (architecture.md → Idempotency): the `Idempotency-Key`
 * header (a UUID; missing or malformed 400), read after the access check and before the body, as a
 * file route did. Puts `idempotencyKey` in the context for a route declared with `idempotent`.
 */
export function idempotencyKey() {
  return api.middleware(async ({ context, next }) => next({
    context: { idempotencyKey: readIdempotencyKey(context.event) },
  }))
}

/**
 * Answers with another success status than the contract's (`successStatus`): placing an order is
 * 201, but 200 when its idempotency key replays an earlier one. Applied by `handleApiRequest`.
 */
export function answerWithStatus(event: H3Event, status: number) {
  event.context.apiStatus = status
}
