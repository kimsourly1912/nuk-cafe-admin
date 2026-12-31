import type { PlanFeature, PlanLimits, PlanValues, SessionPlan, TenantPlan, UpdateTenantPlanInput } from '#shared/contracts/plans'
import { PLANS } from '#shared/contracts/plans'
import type { Db, Statement } from '#server/utils/batch'
import { isStaleWrite, isUniqueViolation, requireOneChange } from '#server/utils/batch'
import { log } from '#server/utils/log'
import { auditStatement } from '#server/features/platform'
import { planChanged, planRequired } from './plans.errors'
import * as repo from './plans.repository'
import type { AddedInOrder, Locked } from './plans.rules'
import { endingSoon, FREE_PLAN, limitsNow, lockedBy, planNow, renewUntil } from './plans.rules'

/**
 * Which plan each cafe is on (D328). Other features ask here; this one asks none of them, so it
 * knows a cafe only by its id: always the one an access check or a job found, never one a request names.
 */

/** A new cafe's plan, for the batch that makes the cafe: put it after the cafe's own row. */
export function newCafePlanStatement(db: Db, tenantId: string, now: Date): Statement {
  return repo.insertPlanStatement(db, tenantId, { ...FREE_PLAN, updatedBy: null, now })
}

const valuesOf = (row: PlanValues): PlanValues => ({ plan: row.plan, paidUntil: row.paidUntil, extraBranches: row.extraBranches })

function toPlan(row: repo.TenantPlanRow | undefined, now: Date): TenantPlan {
  const values = row ? valuesOf(row) : FREE_PLAN
  return { ...values, ...planNow(values, now), renewUntil: renewUntil(values, now), version: row?.version ?? 0 }
}

/** These cafes' plans now. A cafe without a row is on Free, and that is logged: every cafe should have one. */
export async function plansOf(db: Db, tenantIds: string[], now: Date): Promise<Map<string, TenantPlan>> {
  const rows = new Map((await repo.findPlans(db, tenantIds)).map(row => [row.tenantId, row]))
  const missing = tenantIds.filter(id => !rows.has(id))
  if (missing.length) log('error', 'cafes without a plan row, treated as Free', { tenantIds: missing })
  return new Map(tenantIds.map(id => [id, toPlan(rows.get(id), now)]))
}

/** A cafe's plan and what it may use now (`applies`: Free once a paid one ended). */
export interface CafePlan extends Omit<TenantPlan, 'renewUntil'> {
  /** One of the last paid days, for the owner's reminder. */
  endingSoon: boolean
  limits: PlanLimits
  features: readonly PlanFeature[]
  /** The plan row's version (0: no row), for `requirePlanVersion` in a write the limits decide. */
  version: number
}

/** One cafe's plan now, in one read. */
export async function planOf(db: Db, tenantId: string, now = new Date()): Promise<CafePlan> {
  const { renewUntil: _renewUntil, ...plan } = (await plansOf(db, [tenantId], now)).get(tenantId)!
  return { ...plan, endingSoon: endingSoon(plan, now), limits: limitsNow(plan, now), features: PLANS[plan.applies].features }
}

export interface CafeLocks extends Locked {
  /** The plan it was worked out from, for a write that depends on it; absent when no plan locks any of these. */
  plan?: CafePlan
}

/**
 * What the cafe's plan locks now (D328), of the branches and people given. Every plan allows at least
 * what Free does, so a cafe within that is answered without reading its plan. To ask about one branch
 * or person, give only those added up to that one: most requests then read nothing more.
 */
export async function locksOf(db: Db, tenantId: string, added: AddedInOrder, now = new Date()): Promise<CafeLocks> {
  const onFree = lockedBy(limitsNow(FREE_PLAN, now), added)
  if (!onFree.branches.size && !onFree.staff.size) return onFree
  const plan = await planOf(db, tenantId, now)
  return { ...lockedBy(plan.limits, added), plan }
}

/** What this plan would lock if it were saved now: for the console, before saving. */
export function locksWith(values: PlanValues, added: AddedInOrder, now = new Date()): Locked {
  return lockedBy(limitsNow(values, now), added)
}

/** The part of a cafe's plan its admin app shows by; a session check adds it. */
export async function sessionPlan(db: Db, tenantId: string, now = new Date()): Promise<SessionPlan> {
  const { applies, state, features } = await planOf(db, tenantId, now)
  return { applies, state, features: [...features] }
}

/** Whether the cafe's plan includes `feature` now: for what runs without a person asking (jobs, prices). */
export async function planIncludes(db: Db, tenantId: string, feature: PlanFeature, now = new Date()): Promise<boolean> {
  return (await planOf(db, tenantId, now)).features.includes(feature)
}

/** Refuses with 403 `PLAN_REQUIRED` unless the cafe's plan includes `feature`. Call it after the role check. */
export async function requirePlanFeature(db: Db, tenantId: string, feature: PlanFeature, now = new Date()): Promise<void> {
  if (!await planIncludes(db, tenantId, feature, now)) throw planRequired({ feature })
}

/** Whether the plan changed since `plan` was read: why a batch with `requirePlanVersion` may have been stopped. */
export async function planMoved(db: Db, tenantId: string, plan: Pick<CafePlan, 'version'>): Promise<boolean> {
  return ((await repo.findPlan(db, tenantId))?.version ?? 0) !== plan.version
}

/**
 * Replaces an existing cafe's plan at the plan's own version, with the old and the new one in the
 * platform's history. The caller has checked that the cafe exists. Two changes at once: the second
 * is 409.
 */
export async function changePlan(db: Db, actor: { userId: string, requestId?: string }, tenantId: string, input: UpdateTenantPlanInput, now = new Date()): Promise<void> {
  const current = await repo.findPlan(db, tenantId)
  const to = valuesOf(input)
  const saved = { ...to, updatedBy: actor.userId, now }
  // The write itself checks the version: the row's own, or that there is none yet.
  const write: [Statement, ...Statement[]] = input.version === 0
    ? [repo.insertPlanStatement(db, tenantId, saved)]
    : [repo.updatePlanStatement(db, tenantId, input.version, saved), requireOneChange(db)]
  try {
    await db.batch([
      ...write,
      auditStatement(db, { userId: actor.userId, tenantId, requestId: actor.requestId }, {
        action: 'tenant.plan.change',
        targetType: 'tenant',
        targetId: tenantId,
        metadata: { from: current ? valuesOf(current) : FREE_PLAN, to, ...(input.note && { note: input.note }) },
      }),
    ])
  }
  catch (error) {
    // Someone saved first: a later version, or the missing row.
    if (isStaleWrite(error) || isUniqueViolation(error)) throw planChanged()
    throw error
  }
}
