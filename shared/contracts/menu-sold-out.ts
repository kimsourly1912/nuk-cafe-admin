import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { counterPath, idSchema, withPath } from './common'

/**
 * Sold out per branch (`/api/counter/{branchId}/sold-out`, D64): the counter's "86" switch. It
 * works per version of an item ("Large" sold out, "Regular" still sold); switching a whole item
 * sends all its versions. It sets a state, never toggles, so two people pressing at once or a
 * retry both end in the state asked for. It stays until someone switches it back.
 */

/** Versions per request: every version of the largest price grid (20 × 20). */
export const MAX_SOLD_OUT_VARIATIONS = 400

export type SoldOutVariation = v.InferOutput<typeof soldOutVariationSchema>

/** What's sold out at the branch now, by item name then version. */
export type SoldOutList = v.InferOutput<typeof soldOutListSchema>

export const setSoldOutSchema = v.strictObject({
  variationIds: v.pipe(
    v.array(idSchema),
    v.minLength(1),
    v.maxLength(MAX_SOLD_OUT_VARIATIONS),
    v.check(ids => new Set(ids).size === ids.length, 'Each version can be listed only once'),
  ),
  /** `true`: sold out; `false`: back on sale. */
  soldOut: v.boolean(),
})
export type SetSoldOutInput = v.InferOutput<typeof setSoldOutSchema>

export const soldOutVariationSchema = v.object({
  variationId: v.string(),
  itemId: v.string(),
  itemName: v.string(),
  /** "Large, Iced" (`''` for an item without option sets). */
  label: v.string(),
  /** When it was switched off, and by whom (a user id). */
  updatedAt: v.string(),
  updatedBy: v.string(),
  /** Their name, for "since 10:15 AM by Sophea" (D105); `null` when that account is gone. */
  updatedByName: v.nullable(v.string()),
})

/** What's sold out at the branch now, by item name then version. */
export const soldOutListSchema = v.object({
  branchId: v.string(),
  variations: v.array(soldOutVariationSchema),
})

/** Sold out at the branch (D64): set a state, never a toggle. */
export const counterSoldOutContract = {
  list: oc
    .route({ method: 'GET', path: '/c/{slug}/counter/{branchId}/sold-out', tags: ['Counter: sold out'], summary: 'What\'s sold out at the branch now' })
    .input(v.object(counterPath))
    .output(soldOutListSchema),
  set: oc
    .route({ method: 'PUT', path: '/c/{slug}/counter/{branchId}/sold-out', tags: ['Counter: sold out'], summary: 'Switch versions sold out or back on sale' })
    .input(withPath(counterPath, setSoldOutSchema))
    .output(soldOutListSchema),
}
