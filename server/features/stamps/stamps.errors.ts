import { FREE_DRINK_GONE } from '#shared/contracts/stamp-values'
import { apiError, versionConflict } from '#server/utils/errors'

export const StampErrorCodes = {
  FREE_DRINK_GONE,
  STAMP_CATEGORY_NOT_AVAILABLE: 'STAMP_CATEGORY_NOT_AVAILABLE',
} as const

/** Used in another order, turned back into stamps by a refund, or the card is off now. Nothing was written. */
export const freeDrinkGone = () =>
  apiError(409, StampErrorCodes.FREE_DRINK_GONE, 'Your free drink can\'t be used in this order now. Your cart is still here.')

export const stampCardChanged = () => versionConflict('The stamp card')

/** A newly chosen category isn't this cafe's, or is archived. */
export const stampCategoryNotAvailable = (index: number) =>
  apiError(422, StampErrorCodes.STAMP_CATEGORY_NOT_AVAILABLE, 'A category you chose doesn\'t exist or is archived.', {
    fieldErrors: { [`categoryIds.${index}`]: ['Choose an active category'] },
  })
