import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { publicBranchSchema } from './branches'
import { cafeSlugParam, idSchema } from './common'
import { menuImageSchema } from './media'
import { promotionTagSchema, publicPromotionSchema } from './menu-promotions'

/**
 * The customer menu (`GET /api/public/menu?branchId=…`, D65): what a branch sells **right now**.
 * Only active items in active categories, available at this moment in the branch's time zone
 * (their own, their category's and the parent category's availability rules), with their sellable
 * versions, each marked sold out or not at the branch (D93: shown as "Sold out", not hidden). Empty
 * categories are left out.
 *
 * A menu read is never a reservation: checkout checks availability and prices again.
 */

export const publicMenuModifierSchema = v.object({
  id: v.string(),
  name: v.string(),
  /** Added to the version's price, in cents: this item's own price if it has one, else the default. */
  priceDeltaMinor: v.number(),
  /** Pre-selected. */
  isDefault: v.boolean(),
})
export type PublicMenuModifier = v.InferOutput<typeof publicMenuModifierSchema>

export const publicMenuModifierGroupSchema = v.object({
  id: v.string(),
  name: v.string(),
  /** The rules on this item (its own if it overrides them); the minimum never exceeds the add-ons listed. */
  minSelect: v.number(),
  maxSelect: v.nullable(v.number()),
  modifiers: v.array(publicMenuModifierSchema),
})
export type PublicMenuModifierGroup = v.InferOutput<typeof publicMenuModifierGroupSchema>

export const publicMenuVariationSchema = v.object({
  id: v.string(),
  /** One value per option set, in the item's option-set order (empty without option sets). */
  valueIds: v.array(v.string()),
  /** "Large, Iced" (`''` without option sets). */
  label: v.string(),
  /** What the customer pays: after a live promotion, if one applies (M1, D163). */
  priceMinor: v.number(),
  /** The price before the promotion; `null` without one. */
  regularPriceMinor: v.nullable(v.number()),
  /** The promotion lowering this version's price (the bigger discount wins). */
  promotion: v.nullable(promotionTagSchema),
  /** Switched off at this branch (D64): shown, not orderable. */
  soldOut: v.boolean(),
})
export type PublicMenuVariation = v.InferOutput<typeof publicMenuVariationSchema>

export const publicMenuItemSchema = v.object({
  id: v.string(),
  name: v.string(),
  description: v.string(),
  /** The photo's card file (`image.card`), kept for older callers. */
  imageUrl: v.nullable(v.string()),
  /** The photo's files and placeholder (D158). */
  image: v.nullable(menuImageSchema),
  /** Only the values some listed version uses. */
  optionSets: v.array(v.object({ id: v.string(), name: v.string(), values: v.array(v.object({ id: v.string(), name: v.string() })) })),
  /** At least one, in the grid's order. */
  variations: v.array(publicMenuVariationSchema),
  /** Every version is sold out at this branch. */
  soldOut: v.boolean(),
  modifierGroups: v.array(publicMenuModifierGroupSchema),
  /** The badge: the promotion with the biggest discount on any of its versions. */
  promotion: v.nullable(promotionTagSchema),
})
export type PublicMenuItem = v.InferOutput<typeof publicMenuItemSchema>

export interface PublicMenuCategory {
  id: string
  name: string
  description: string
  /** Sub-categories (top-level categories only; a category holds sub-categories or items). */
  categories: PublicMenuCategory[]
  items: PublicMenuItem[]
}
export const publicMenuCategorySchema: v.GenericSchema<PublicMenuCategory> = v.object({
  id: v.string(),
  name: v.string(),
  description: v.string(),
  categories: v.array(v.lazy(() => publicMenuCategorySchema)),
  items: v.array(publicMenuItemSchema),
})

export const publicMenuSchema = v.object({
  /** The branch and whether it takes orders now (D93). */
  branch: publicBranchSchema,
  currency: v.literal('USD'),
  /** The moment the menu was computed for (ISO 8601 UTC). */
  at: v.string(),
  categories: v.array(publicMenuCategorySchema),
  /** Live promotions at this branch that lower a price on this menu now (M1, D163). */
  promotions: v.array(publicPromotionSchema),
})
export type PublicMenu = v.InferOutput<typeof publicMenuSchema>

export const publicMenuQuerySchema = v.object({
  /** Omitted: the first active branch by name that has opening hours, else the first by name (D315), so a page can render without knowing it (D95). */
  branchId: v.optional(idSchema),
})
export type PublicMenuQuery = v.InferOutput<typeof publicMenuQuerySchema>

export const publicMenuContract = {
  get: oc
    .route({ method: 'GET', path: '/c/{slug}/public/menu', tags: ['Public'], summary: 'What a branch sells right now' })
    .input(v.object({ slug: cafeSlugParam, ...publicMenuQuerySchema.entries }))
    .output(publicMenuSchema),
}
