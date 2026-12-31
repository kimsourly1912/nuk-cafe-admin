import { and, eq, exists, gte, inArray, lte, sql } from 'drizzle-orm'
import type { AnyColumn, SQL } from 'drizzle-orm'
import type { PlanId, PlanValues } from '#shared/contracts/plans'
import type { Db, Statement } from '#server/utils/batch'
import { readInChunks, requireCount } from '#server/utils/batch'
import { firstRow, inTenant } from '#server/utils/query'
import { paidUntilRange } from './plans.rules'
import { tenantPlans } from './plans.schema'

// --- Row types ---

export interface TenantPlanRow {
  tenantId: string
  plan: PlanId
  paidUntil: string | null
  extraBranches: number
  version: number
}

export interface SavedPlan extends PlanValues {
  /** `null`: made with the cafe. */
  updatedBy: string | null
  now: Date
}

const planColumns = {
  tenantId: tenantPlans.tenantId,
  plan: tenantPlans.plan,
  paidUntil: tenantPlans.paidUntil,
  extraBranches: tenantPlans.extraBranches,
  version: tenantPlans.version,
}

// --- Conditions ---

/** Across cafes: whether the outer query's cafe has a plan ending soon, or ended (the console's list). One key lookup per cafe. */
export function planIs(db: Db, filter: 'ending' | 'ended', tenant: AnyColumn, now: Date): SQL {
  const { from, to } = paidUntilRange(filter, now)
  return exists(db.select({ id: tenantPlans.tenantId }).from(tenantPlans)
    .where(and(eq(tenantPlans.tenantId, tenant), lte(tenantPlans.paidUntil, to), from ? gte(tenantPlans.paidUntil, from) : undefined)))
}

// --- Reads ---

export function findPlan(db: Db, tenantId: string): Promise<TenantPlanRow | undefined> {
  return firstRow(db.select(planColumns).from(tenantPlans).where(inTenant(tenantPlans, tenantId)))
}

/** Across cafes: these cafes' plans, for the console. */
export function findPlans(db: Db, tenantIds: string[]): Promise<TenantPlanRow[]> {
  return readInChunks(tenantIds, ids => db.select(planColumns).from(tenantPlans).where(inArray(tenantPlans.tenantId, ids)))
}

// --- Guards ---

/** Aborts the batch unless the cafe's plan is still the one read (0: no row): what it allows was worked out from that. */
export function requirePlanVersion(db: Db, tenantId: string, version: number): Statement {
  const current = db.select({ version: tenantPlans.version }).from(tenantPlans).where(inTenant(tenantPlans, tenantId))
  return requireCount(db, sql`coalesce((${current}), 0)`, version)
}

// --- Write statements ---

/** The cafe's first plan row: a second one fails on the key (the cafe's id). */
export function insertPlanStatement(db: Db, tenantId: string, saved: SavedPlan): Statement {
  const { now, ...fields } = saved
  return db.insert(tenantPlans).values({ tenantId, ...fields, version: 1, updatedAt: now })
}

/** Replaces the plan only at the version read. Follow it with `requireOneChange`. */
export function updatePlanStatement(db: Db, tenantId: string, version: number, saved: SavedPlan): Statement {
  const { now, ...fields } = saved
  return db.update(tenantPlans)
    .set({ ...fields, version: version + 1, updatedAt: now })
    .where(inTenant(tenantPlans, tenantId, eq(tenantPlans.version, version)))
}
