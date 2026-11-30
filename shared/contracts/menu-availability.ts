import * as v from 'valibot'
import type { WeeklyWindow } from './common'
import { idSchema, MAX_WEEKLY_WINDOWS, nameSchema, versionSchema, weeklyWindowSchema } from './common'

export { MINUTES_PER_DAY } from './common'

/**
 * Availability rules (`/api/admin/menu/availability-rules`, D45, D63): named sets of weekly time
 * windows ("Breakfast": Mon–Fri 07:00–11:00) that limit when menu items and categories are sold.
 * Times are minutes after midnight in the branch's time zone. An item or category with no rule is
 * available whenever the branch is open; with several, when any of them matches. A rule's `version`
 * covers its windows: they're edited together.
 */

export const AVAILABILITY_STATUSES = ['active', 'archived'] as const
export type AvailabilityStatus = typeof AVAILABILITY_STATUSES[number]

export const AVAILABILITY_RULE_NAME_MAX = 40
/** Windows per rule: three a day, every day. */
export const MAX_AVAILABILITY_WINDOWS = MAX_WEEKLY_WINDOWS
/** Rules on one item or category. */
export const MAX_TARGET_RULES = 5

/** One weekly window of a rule (the same shape as branch hours: `WeeklyWindow`). */
export type AvailabilityWindow = WeeklyWindow

export interface AvailabilityRule {
  id: string
  name: string
  status: AvailabilityStatus
  /** By weekday, then start time. */
  windows: AvailabilityWindow[]
  /** Menu items (drafts and active ones) that use this rule. */
  itemCount: number
  /** Active categories that use this rule. */
  categoryCount: number
  version: number
  createdAt: string
  updatedAt: string
  /**
   * What keeps an archived rule from being deleted permanently (D200): menu items or categories,
   * archived ones too, that still name it. `null` when nothing does (an active rule is archived first).
   */
  deleteBlocker: RuleDeleteBlocker | null
}

export const RULE_DELETE_BLOCKERS = ['items', 'categories'] as const
export type RuleDeleteBlocker = typeof RULE_DELETE_BLOCKERS[number]

/** A rule as an item or category shows it. An archived rule never matches (D63). */
export type AvailabilityRuleRef = v.InferOutput<typeof availabilityRuleRefSchema>

/** Overlaps between windows are checked by the server, which names the window. */
const windowsSchema = v.pipe(
  v.array(weeklyWindowSchema),
  v.minLength(1, 'Add at least one time window'),
  v.maxLength(MAX_AVAILABILITY_WINDOWS, `At most ${MAX_AVAILABILITY_WINDOWS} time windows`),
)

const ruleName = nameSchema(AVAILABILITY_RULE_NAME_MAX)

/** The rules an item or category uses; `[]`: available whenever the branch is open. */
export const availabilityRuleIdsSchema = v.pipe(
  v.array(idSchema),
  v.maxLength(MAX_TARGET_RULES, `At most ${MAX_TARGET_RULES} availability rules`),
  v.check(ids => new Set(ids).size === ids.length, 'Each rule can be chosen once'),
)

export const availabilityRuleListQuerySchema = v.object({
  status: v.optional(v.picklist(['active', 'archived', 'all']), 'active'),
})
export type AvailabilityRuleListQuery = v.InferOutput<typeof availabilityRuleListQuerySchema>

export const createAvailabilityRuleSchema = v.strictObject({
  name: ruleName,
  windows: windowsSchema,
})
export type CreateAvailabilityRuleInput = v.InferOutput<typeof createAvailabilityRuleSchema>

/** Only the fields to change: absent keeps. `windows` replaces them all. */
export const updateAvailabilityRuleSchema = v.strictObject({
  version: versionSchema,
  name: v.optional(ruleName),
  windows: v.optional(windowsSchema),
})
export type UpdateAvailabilityRuleInput = v.InferOutput<typeof updateAvailabilityRuleSchema>

/** Archive or restore: the version read. */
export const availabilityRuleVersionSchema = v.strictObject({ version: versionSchema })
export type AvailabilityRuleVersionInput = v.InferOutput<typeof availabilityRuleVersionSchema>

// --- Response schemas (D291) ---

/** A rule as an item or category names it; an archived one stays until removed, and never matches. */
export const availabilityRuleRefSchema = v.object({
  id: v.string(),
  name: v.string(),
  status: v.picklist(AVAILABILITY_STATUSES),
})
