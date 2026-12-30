import { sql } from 'drizzle-orm'
import { check, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { schema as authSchema } from '#auth/schema'
import { MAX_EXTRA_BRANCHES, PLAN_IDS } from '#shared/contracts/plans'

const nowMs = sql`(cast(unixepoch('subsecond') * 1000 as integer))`

/**
 * Each cafe's plan (D328). Platform-only, like `tenant_notes`: not on `organization`, whose fields
 * Better Auth answers to the cafe's members. One row per cafe, made with the cafe, versioned on its
 * own. Nothing here says whether a plan ended: `planNow` answers that when asked.
 */
export const tenantPlans = sqliteTable('tenant_plans', {
  tenantId: text().primaryKey().references(() => authSchema!.organization.id, { onDelete: 'restrict' }),
  plan: text({ enum: PLAN_IDS }).notNull(),
  /** The last paid day (`YYYY-MM-DD` in Phnom Penh), itself included; `null` exactly on Free. */
  paidUntil: text(),
  /** Branches paid for beyond Business's own. */
  extraBranches: integer().notNull().default(0),
  version: integer().notNull().default(1),
  updatedAt: integer({ mode: 'timestamp_ms' }).notNull().default(nowMs),
  /** The super admin who saved last (plain text, as the audit's actor); `null`: made with the cafe, or by migration 0075. */
  updatedBy: text(),
}, t => [
  check('tenant_plans_plan_check', sql`${t.plan} in (${sql.raw(PLAN_IDS.map(id => `'${id}'`).join(', '))})`),
  check('tenant_plans_paid_until_check', sql`(${t.plan} = 'free') = (${t.paidUntil} is null)`),
  // `is`, not `=`: `date()` of something that isn't a date is null, and a null check passes.
  check('tenant_plans_date_check', sql`${t.paidUntil} is null or date(${t.paidUntil}) is ${t.paidUntil}`),
  check('tenant_plans_extra_branches_check', sql`${t.extraBranches} = 0 or (${t.plan} = 'business' and ${t.extraBranches} between 1 and ${sql.raw(String(MAX_EXTRA_BRANCHES))})`),
])
