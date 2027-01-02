import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { cafeSlugParam, idSchema, withPathPipe } from './common'
import { STAMP_CATEGORIES_MAX, STAMP_GOALS, STAMP_VALUE_MAX_MINOR } from './stamp-values'

export * from './stamp-values'

/**
 * The stamp card (D346): a signed-in customer gets one stamp for each drink (each unit) in the
 * categories the owner chose, when its order is handed over. A full card is one free drink, worth up
 * to an amount. Off until the owner turns it on, and only on a plan with `stampCard`.
 */

const settingsObject = v.strictObject({
  /** The version the page read; 0 when the card was never saved. */
  version: v.pipe(v.number(), v.integer(), v.minValue(0)),
  enabled: v.boolean(),
  goal: v.picklist(STAMP_GOALS, 'Choose 8, 10 or 12'),
  /** A main category covers its sub-categories. */
  categoryIds: v.pipe(
    v.array(idSchema),
    v.maxLength(STAMP_CATEGORIES_MAX, `At most ${STAMP_CATEGORIES_MAX} categories`),
    v.check(ids => new Set(ids).size === ids.length, 'Each one can be chosen once'),
  ),
  maxValueMinor: v.pipe(v.number('Enter an amount'), v.integer(), v.minValue(1, 'At least $0.01'), v.maxValue(STAMP_VALUE_MAX_MINOR, 'At most $100')),
})

/** Replaces the whole card. Without a category nothing could give a stamp, so at least one is needed to have it on. */
export const updateStampCardSchema = v.pipe(
  settingsObject,
  v.forward(v.partialCheck([['enabled'], ['categoryIds']], input => !input.enabled || input.categoryIds.length > 0, 'Choose at least one category'), ['categoryIds']),
)
export type UpdateStampCardInput = v.InferOutput<typeof settingsObject>

/** The card as the owner set it, with its three numbers. */
export const stampCardSettingsSchema = v.object({
  version: v.number(),
  enabled: v.boolean(),
  goal: v.picklist(STAMP_GOALS),
  /** An archived category stays chosen, but sells nothing. */
  categoryIds: v.array(v.string()),
  maxValueMinor: v.number(),
  totals: v.object({
    /** Customers who have collected a stamp here (a deleted account isn't one). */
    customers: v.number(),
    /** Earned and not used yet, those on an order in progress included. */
    freeDrinksWaiting: v.number(),
    freeDrinksUsed: v.number(),
  }),
})
export type StampCardSettings = v.InferOutput<typeof stampCardSettingsSchema>

/** What the cafe offers, for anyone: no one's stamps. */
export const stampOfferSchema = v.object({
  goal: v.picklist(STAMP_GOALS),
  maxValueMinor: v.number(),
})
export type StampOffer = v.InferOutput<typeof stampOfferSchema>

/** The signed-in customer's own card. */
export const customerStampCardSchema = v.object({
  ...stampOfferSchema.entries,
  /** On the card now, always below `goal`. */
  stamps: v.number(),
  /** Free drinks to use; one held by an order in progress isn't counted. */
  freeDrinks: v.number(),
  /** The stamps the order in `orderId` gave; 0 without one, and after its refund. */
  orderStamps: v.number(),
})
export type CustomerStampCard = v.InferOutput<typeof customerStampCardSchema>

export const publicStampsContract = {
  get: oc
    .route({ method: 'GET', path: '/c/{slug}/public/stamps', tags: ['Public'], summary: 'The stamp card the cafe offers; null when it has none' })
    .input(v.object({ slug: cafeSlugParam }))
    .output(v.nullable(stampOfferSchema)),
}

export const shopStampsContract = {
  get: oc
    .route({ method: 'GET', path: '/c/{slug}/shop/stamps', tags: ['Shop: orders'], summary: 'The customer\'s stamp card; null for a guest and when the cafe has none' })
    .input(v.object({ slug: cafeSlugParam, orderId: v.optional(idSchema) }))
    .output(v.nullable(customerStampCardSchema)),
}

const ADMIN = ['Admin: stamp card']

/** `menu: ['read']` and `menu: ['write']`, as promotions. Saving needs a plan with the stamp card. */
export const adminStampsContract = {
  get: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/stamps', tags: ADMIN, summary: 'The stamp card\'s settings and totals' })
    .input(v.object({ slug: cafeSlugParam }))
    .output(stampCardSettingsSchema),
  update: oc
    .route({ method: 'PUT', path: '/c/{slug}/admin/stamps', tags: ADMIN, summary: 'Save the stamp card', description: 'A lower number turns every card that is now full into a free drink. Customers keep their stamps and free drinks whatever changes.' })
    .input(withPathPipe({ slug: cafeSlugParam }, updateStampCardSchema))
    .output(stampCardSettingsSchema),
}
