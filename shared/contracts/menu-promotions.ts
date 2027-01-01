import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { cafeSlugParam, calendarDateSchema, deleteAtVersion, idempotent, idSchema, nameSchema, pathIdParam, textSchema, versionSchema, withPath, withPathPipe } from './common'
import type { OrderSource } from './marketing'
import { createPostsSchema, marketingPostSchema } from './marketing'

/**
 * Promotions (`/api/admin/menu/promotions`, step M1, D163): a discount on part of the menu, or all
 * of it, between two dates. The menu, the checkout and the order show the lower price; the poster
 * is an image made elsewhere (Canva, an AI tool) and uploaded finished.
 *
 * - **What**: a percent (1–100) or an amount off each item's price. Add-ons keep their price.
 * - **On what**: the whole menu, or chosen items and categories (a main category includes its
 *   sub-categories).
 * - **When**: from `startsOn` to `endsOn` (or with no end), calendar days in each branch's time zone.
 * - **Where**: every branch, or chosen ones.
 * - **Never together**: when two promotions apply to one item, the bigger discount wins.
 *
 * A promotion is a `draft` (only admins see it), `published` (scheduled, live, or past its end
 * date) or `ended` (stopped by hand). Its `phase` is what an admin reads: draft, scheduled, live
 * or ended.
 */

export const PROMOTION_STATUSES = ['draft', 'published', 'ended'] as const
export type PromotionStatus = typeof PROMOTION_STATUSES[number]

export const PROMOTION_PHASES = ['draft', 'scheduled', 'live', 'ended'] as const
export type PromotionPhase = typeof PROMOTION_PHASES[number]

export const DISCOUNT_KINDS = ['percent', 'amount'] as const
export type DiscountKind = typeof DISCOUNT_KINDS[number]

export const PROMOTION_SCOPES = ['menu', 'selected'] as const
export type PromotionScope = typeof PROMOTION_SCOPES[number]

export const PROMOTION_NAME_MAX = 60
export const PROMOTION_DESCRIPTION_MAX = 200
/** Items and categories one promotion names. */
export const PROMOTION_TARGETS_MAX = 200
/** At most $1,000 off. */
export const PROMOTION_AMOUNT_MAX_MINOR = 100_000

export type Discount = { kind: 'percent', percent: number } | { kind: 'amount', amountMinor: number }

/** "20% off", "$1.50 off": the badge customers see. */
export function discountLabel(discount: Discount): string {
  if (discount.kind === 'percent') return `${discount.percent}% off`
  const dollars = discount.amountMinor / 100
  return `$${dollars.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} off`
}

/**
 * What `discount` takes off `priceMinor`, in cents: a percent rounded to the nearest cent (half
 * up), an amount at most the price. A price never goes below zero.
 */
export function discountOff(discount: Discount, priceMinor: number): number {
  if (priceMinor <= 0) return 0
  if (discount.kind === 'percent') return Math.min(priceMinor, Math.round(priceMinor * discount.percent / 100))
  return Math.min(priceMinor, discount.amountMinor)
}

/** A promotion's discount and badge, as the menu, the checkout and an order line show it. */
export const promotionTagSchema = v.object({
  id: v.string(),
  name: v.string(),
  /** "20% off". */
  label: v.string(),
})
export type PromotionTag = v.InferOutput<typeof promotionTagSchema>

export type PromotionTargetRef = v.InferOutput<typeof promotionTargetRefSchema>

export type Promotion = v.InferOutput<typeof promotionSchema>

/** How a promotion did (`GET …/promotions/{id}/results`): orders paid and not cancelled or refunded. */
export type PromotionResults = v.InferOutput<typeof promotionResultsSchema>

/** On the customer menu: a live promotion with what it applies to now. */
export const publicPromotionSchema = v.object({
  id: v.string(),
  name: v.string(),
  description: v.string(),
  label: v.string(),
  endsOn: v.nullable(v.string()),
  posterUrl: v.nullable(v.string()),
  /** The poster for the offers' list, about 80 px wide (D310); the original for one without a small copy. */
  posterSmallUrl: v.nullable(v.string()),
  /** The items on the menu now at its price (each at most once across promotions). */
  itemIds: v.array(v.string()),
})
export type PublicPromotion = v.InferOutput<typeof publicPromotionSchema>

const date = calendarDateSchema('A date like 2026-10-15')

const discountSchema = v.variant('kind', [
  v.strictObject({
    kind: v.literal('percent'),
    percent: v.pipe(v.number(), v.integer('A whole number'), v.minValue(1, 'At least 1%'), v.maxValue(100, 'At most 100%')),
  }),
  v.strictObject({
    kind: v.literal('amount'),
    amountMinor: v.pipe(v.number(), v.integer(), v.minValue(1, 'At least $0.01'), v.maxValue(PROMOTION_AMOUNT_MAX_MINOR, 'At most $1,000')),
  }),
])

const uniqueIds = (max: number, noun: string) => v.pipe(
  v.array(idSchema),
  v.maxLength(max, `At most ${max} ${noun}`),
  v.check(ids => new Set(ids).size === ids.length, `Each one can be chosen once`),
)

/** The whole promotion as the form saves it. */
const promotionFields = {
  name: nameSchema(PROMOTION_NAME_MAX),
  description: v.optional(textSchema(PROMOTION_DESCRIPTION_MAX), ''),
  discount: discountSchema,
  scope: v.picklist(PROMOTION_SCOPES),
  itemIds: v.optional(uniqueIds(PROMOTION_TARGETS_MAX, 'items'), []),
  categoryIds: v.optional(uniqueIds(PROMOTION_TARGETS_MAX, 'categories'), []),
  branchIds: v.optional(uniqueIds(50, 'branches'), []),
  startsOn: date,
  endsOn: v.optional(v.nullable(date), null),
  posterId: v.optional(v.nullable(idSchema), null),
}

const createObject = v.strictObject({ ...promotionFields, publish: v.optional(v.boolean(), false) })
const updateObject = v.strictObject({ ...promotionFields, version: versionSchema, publish: v.optional(v.boolean(), false) })

/** `publish`: published at once (refused if its end date has passed); otherwise a draft. */
export const createPromotionSchema = v.pipe(
  createObject,
  v.forward(v.partialCheck([['scope'], ['itemIds'], ['categoryIds']], input => input.scope === 'menu' || input.itemIds.length + input.categoryIds.length > 0, 'Choose at least one item or category'), ['itemIds']),
  v.forward(v.partialCheck([['itemIds'], ['categoryIds']], input => input.itemIds.length + input.categoryIds.length <= PROMOTION_TARGETS_MAX, `At most ${PROMOTION_TARGETS_MAX} items and categories`), ['itemIds']),
  v.forward(v.partialCheck([['startsOn'], ['endsOn']], input => input.endsOn === null || input.endsOn >= input.startsOn, 'The end can\'t be before the start'), ['endsOn']),
)
export type CreatePromotionInput = v.InferOutput<typeof createObject>

/** Replaces the whole promotion (an ended one can't change). `publish` publishes a draft too. */
export const updatePromotionSchema = v.pipe(
  updateObject,
  v.forward(v.partialCheck([['scope'], ['itemIds'], ['categoryIds']], input => input.scope === 'menu' || input.itemIds.length + input.categoryIds.length > 0, 'Choose at least one item or category'), ['itemIds']),
  v.forward(v.partialCheck([['itemIds'], ['categoryIds']], input => input.itemIds.length + input.categoryIds.length <= PROMOTION_TARGETS_MAX, `At most ${PROMOTION_TARGETS_MAX} items and categories`), ['itemIds']),
  v.forward(v.partialCheck([['startsOn'], ['endsOn']], input => input.endsOn === null || input.endsOn >= input.startsOn, 'The end can\'t be before the start'), ['endsOn']),
)
export type UpdatePromotionInput = v.InferOutput<typeof updateObject>

export const promotionVersionSchema = v.strictObject({ version: versionSchema })
export type PromotionVersionInput = v.InferOutput<typeof promotionVersionSchema>

// --- Response schemas (D291) ---

export const promotionTargetRefSchema = v.object({
  id: v.string(),
  name: v.string(),
  /** An archived item or category stays named, but sells nothing. */
  status: v.string(),
})

export const promotionSchema = v.object({
  id: v.string(),
  name: v.string(),
  /** For customers, beside the poster on the menu; `''` without one. */
  description: v.string(),
  status: v.picklist(PROMOTION_STATUSES),
  /** Today, in the first branch's time zone. */
  phase: v.picklist(PROMOTION_PHASES),
  discount: v.variant('kind', [
    v.object({ kind: v.literal('percent'), percent: v.number() }),
    v.object({ kind: v.literal('amount'), amountMinor: v.number() }),
  ]),
  label: v.string(),
  scope: v.picklist(PROMOTION_SCOPES),
  /** `scope: 'selected'`: by name. */
  items: v.array(promotionTargetRefSchema),
  categories: v.array(promotionTargetRefSchema),
  /** `[]`: every branch. */
  branches: v.array(v.object({ id: v.string(), name: v.string() })),
  /** `YYYY-MM-DD`, the first day it runs. */
  startsOn: v.string(),
  /** `YYYY-MM-DD`, the last day it runs; `null`: until it's ended. */
  endsOn: v.nullable(v.string()),
  /** `url`: the original; `smallUrl`: its copy for lists (D310), the original when it has none. */
  poster: v.nullable(v.object({ id: v.string(), url: v.string(), smallUrl: v.string() })),
  /** Stopped by hand (`status: 'ended'`). */
  endedAt: v.nullable(v.string()),
  version: v.number(),
  createdAt: v.string(),
  updatedAt: v.string(),
})

export const promotionResultsSchema = v.object({
  /** Orders with at least one line at this promotion's price. */
  orders: v.number(),
  /** Units sold at its price. */
  units: v.number(),
  /** Taken off those lines, in cents. */
  discountMinor: v.number(),
  /** What those lines sold for, after the discount. */
  salesMinor: v.number(),
  /** Of `orders`, those placed from a channel post's link (M2a, D164), per source. */
  // Every source, or the type check fails: a new one must be added here too.
  bySource: v.object({ telegram: v.number(), facebook: v.number() } satisfies Record<OrderSource, v.NumberSchema<undefined>>),
})

const PROMOTIONS = ['Admin: promotions']
const cafePath = { slug: cafeSlugParam }
const promotionPath = { ...cafePath, promotionId: pathIdParam }
const PROMOTION = '/c/{slug}/admin/menu/promotions/{promotionId}'

/**
 * Promotions (M1, D163) and their channel posts (M2a, D164): reading is `menu:read`, changes
 * `menu:write`. Posting needs Telegram on this server (else 404) and an `Idempotency-Key`.
 */
export const adminPromotionsContract = {
  list: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/menu/promotions', tags: PROMOTIONS, summary: 'The promotions, with today\'s phase' })
    .input(v.object(cafePath))
    .output(v.array(promotionSchema)),
  get: oc
    .route({ method: 'GET', path: PROMOTION, tags: PROMOTIONS, summary: 'One promotion' })
    .input(v.object(promotionPath))
    .output(promotionSchema),
  create: idempotent({ method: 'POST', path: '/c/{slug}/admin/menu/promotions', tags: PROMOTIONS, summary: 'Add a promotion (a draft, or published with `publish`)', description: 'Needs a plan with promotions (403 `PLAN_REQUIRED`, D328).', successStatus: 201 })
    .input(withPathPipe(cafePath, createPromotionSchema))
    .output(promotionSchema),
  update: oc
    .route({ method: 'PUT', path: PROMOTION, tags: PROMOTIONS, summary: 'Replace a promotion (an ended one can\'t change)', description: 'Needs a plan with promotions (403 `PLAN_REQUIRED`, D328).' })
    .input(withPathPipe(promotionPath, updatePromotionSchema))
    .output(promotionSchema),
  publish: oc
    .route({ method: 'POST', path: `${PROMOTION}/publish`, tags: PROMOTIONS, summary: 'Publish a draft', description: 'Needs a plan with promotions (403 `PLAN_REQUIRED`, D328).' })
    .input(withPath(promotionPath, promotionVersionSchema))
    .output(promotionSchema),
  end: oc
    .route({ method: 'POST', path: `${PROMOTION}/end`, tags: PROMOTIONS, summary: 'End a promotion now' })
    .input(withPath(promotionPath, promotionVersionSchema))
    .output(promotionSchema),
  delete: oc
    .route({ method: 'DELETE', path: PROMOTION, tags: PROMOTIONS, summary: 'Delete a draft (no customer saw it)', description: 'A published or ended one is 409; end it instead.', inputStructure: 'detailed', successStatus: 204 })
    .input(deleteAtVersion(promotionPath))
    .output(v.undefined()),
  results: oc
    .route({ method: 'GET', path: `${PROMOTION}/results`, tags: PROMOTIONS, summary: 'How a promotion did', description: 'Needs a plan with promotions (403 `PLAN_REQUIRED`, D328).' })
    .input(v.object(promotionPath))
    .output(promotionResultsSchema),
  posts: {
    list: oc
      .route({ method: 'GET', path: `${PROMOTION}/posts`, tags: PROMOTIONS, summary: 'The promotion\'s channel posts' })
      .input(v.object(promotionPath))
      .output(v.array(marketingPostSchema)),
    /** One post per channel, now (sent before answering) or at `at`. */
    create: idempotent({ method: 'POST', path: `${PROMOTION}/posts`, tags: PROMOTIONS, summary: 'Post the promotion to channels, now or later', description: '404 without Telegram on this server. Needs a plan with promotions (403 `PLAN_REQUIRED`, D328).', successStatus: 201 })
      .input(withPath(promotionPath, createPostsSchema))
      .output(v.array(marketingPostSchema)),
  },
}
