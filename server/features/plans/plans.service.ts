import type { PlanValues, TenantPlan, UpdateTenantPlanInput } from '#shared/contracts/plans'
import type { Db, Statement } from '#server/utils/batch'
import { isStaleWrite, isUniqueViolation, requireOneChange } from '#server/utils/batch'
import { log } from '#server/utils/log'
import { auditStatement } from '#server/features/platform'
import { planChanged } from './plans.errors'
import * as repo from './plans.repository'
import { FREE_PLAN, planNow, renewUntil } from './plans.rules'

/**
 * Which plan each cafe is on (D328). Other features ask here; this one asks none of them, so it
 * knows a cafe only by its id. Nothing is limited by a plan yet.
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
