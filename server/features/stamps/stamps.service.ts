import type { CustomerStampCard, StampCardSettings, StampOffer, UpdateStampCardInput } from '#shared/contracts/stamps'
import { STAMP_DEFAULTS } from '#shared/contracts/stamp-values'
import type { Db, Statement } from '#server/utils/batch'
import { runBatch } from '#server/utils/batch'
import type { Actor } from '#server/features/identity'
import { activeCategoryIds, sellableGuards } from '#server/features/menu'
import { planIncludes, planOf } from '#server/features/plans'
import type { CafePlan } from '#server/features/plans'
import { auditStatement } from '#server/features/platform'
import { stampCardChanged, stampCategoryNotAvailable } from './stamps.errors'
import * as repo from './stamps.repository'
import type { StampProgram } from './stamps.rules'

/**
 * The stamp card (D348): the owner's settings, the customer's card, and what the orders feature asks
 * for. Orders put these statements in their own batches; nothing here knows an order's rules.
 */

// --- The owner ---

export async function getStampCard(db: Db, tenantId: string): Promise<StampCardSettings> {
  const [saved, totals] = await Promise.all([repo.findSettings(db, tenantId), repo.findTotals(db, tenantId)])
  const { enabled, goal, maxValueMinor, categoryIds, version } = saved ?? { ...STAMP_DEFAULTS, categoryIds: [], version: 0 }
  return { version, enabled, goal, categoryIds, maxValueMinor, totals }
}

/** Newly chosen categories must be active and this cafe's; one archived since it was chosen may stay. */
async function checkCategories(db: Db, tenantId: string, categoryIds: string[], kept: ReadonlySet<string>) {
  const active = await activeCategoryIds(db, tenantId, categoryIds)
  const missing = categoryIds.findIndex(id => !kept.has(id) && !active.has(id))
  if (missing >= 0) throw stampCategoryNotAvailable(missing)
}

/**
 * Replaces the card at the version read (409 when it moved). Customers keep their stamps and free
 * drinks: with a lower number, every card that is full now becomes a free drink in the same batch.
 */
export async function updateStampCard(db: Db, actor: Actor, input: UpdateStampCardInput, now = new Date()): Promise<StampCardSettings> {
  const { tenantId } = actor
  const { version, enabled, goal, maxValueMinor, categoryIds } = input
  const current = await repo.findSettings(db, tenantId)
  if ((current?.version ?? 0) !== version) throw stampCardChanged()
  const kept = new Set(current?.categoryIds)
  await checkCategories(db, tenantId, categoryIds, kept)
  await runBatch(db, [
    ...repo.saveSettingsStatements(db, tenantId, version, { enabled, goal, maxValueMinor, updatedBy: actor.userId, updatedAt: now }, categoryIds),
    // One archived between the check and now stops the save.
    ...sellableGuards(db, tenantId, { itemIds: [], categoryIds: categoryIds.filter(id => !kept.has(id)) }),
    ...repo.allFullCardsStatements(db, tenantId, now),
    auditStatement(db, actor, {
      action: 'stamps.card.update',
      targetType: 'stamp_card',
      metadata: { enabled, goal, maxValueMinor, categories: categoryIds.length, ...(current && { from: { enabled: current.enabled, goal: current.goal, maxValueMinor: current.maxValueMinor, categories: current.categoryIds.length } }) },
    }),
  ], stampCardChanged)
  return getStampCard(db, tenantId)
}

// --- Customers ---

/** What the cafe offers, to anyone; `null` while it's off or the plan doesn't include it. */
export async function getStampOffer(db: Db, tenantId: string, now = new Date()): Promise<StampOffer | null> {
  const settings = await repo.findSettings(db, tenantId)
  if (!settings?.enabled || !await planIncludes(db, tenantId, 'stampCard', now)) return null
  return { goal: settings.goal, maxValueMinor: settings.maxValueMinor }
}

/** The customer's own card. A guest has none, whatever the cafe offers. */
export async function getCustomerStampCard(db: Db, actor: Actor, orderId?: string, now = new Date()): Promise<CustomerStampCard | null> {
  if (actor.guest) return null
  const { tenantId, userId } = actor
  const card = await repo.findCustomerCard(db, tenantId, userId, orderId)
  if (!card?.enabled || !await planIncludes(db, tenantId, 'stampCard', now)) return null
  return { goal: card.goal, maxValueMinor: card.maxValueMinor, stamps: card.stamps, freeDrinks: card.freeDrinks, orderStamps: card.orderStamps }
}

// --- For the orders feature ---

/** The card an order is priced with, and what that rests on. */
export interface StampBasis {
  /** `null`: nothing is earned or used. */
  program: StampProgram | null
  /** The plan, when it was read: the order's batch requires it too. */
  plan?: CafePlan
  /** Stops the order's batch when the owner changed the card meanwhile. */
  guard: Statement
}

/** The card at `now`. The plan is read only while the card is on and the caller hasn't read it (`known`). */
export async function stampBasis(db: Db, tenantId: string, now: Date, known?: CafePlan): Promise<StampBasis> {
  const settings = await repo.findSettings(db, tenantId)
  const guard = repo.requireSettingsVersion(db, tenantId, settings?.version ?? 0)
  if (!settings?.enabled) return { program: null, plan: known, guard }
  const plan = known ?? await planOf(db, tenantId, now)
  const program = plan.features.includes('stampCard')
    ? { goal: settings.goal, maxValueMinor: settings.maxValueMinor, categoryIds: new Set(settings.categoryIds) }
    : null
  return { program, plan, guard }
}
