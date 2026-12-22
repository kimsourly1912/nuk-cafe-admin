import type { ItemDeleteBlocker } from '#shared/contracts/menu-items'
import { MAX_ITEMS } from '#shared/contracts/menu-items'
import { apiError, ErrorCodes, notFound, versionConflict } from '#server/utils/errors'

export const ItemErrorCodes = {
  CATEGORY_NOT_A_LEAF: 'CATEGORY_NOT_A_LEAF',
  CATEGORY_NOT_AVAILABLE: 'CATEGORY_NOT_AVAILABLE',
  OPTION_SET_NOT_AVAILABLE: 'OPTION_SET_NOT_AVAILABLE',
  PRICE_GRID: 'PRICE_GRID',
  NOTHING_TO_SELL: 'NOTHING_TO_SELL',
  MODIFIER_GROUP_NOT_AVAILABLE: 'MODIFIER_GROUP_NOT_AVAILABLE',
  MODIFIER_NOT_AVAILABLE: 'MODIFIER_NOT_AVAILABLE',
  ITEM_SELECTION_RULES: 'ITEM_SELECTION_RULES',
  ITEM_HAS_HISTORY: 'ITEM_HAS_HISTORY',
  ITEM_LIMIT: 'ITEM_LIMIT',
} as const

export const itemNotFound = () => notFound('This menu item')

export const itemChanged = () => versionConflict('This menu item')

export const categoryNotAvailable = () =>
  apiError(422, ItemErrorCodes.CATEGORY_NOT_AVAILABLE, 'That category doesn\'t exist or is archived.', { fieldErrors: { categoryId: ['Choose an active category'] } })

/** Items go in leaf categories only (D44): a category holds sub-categories or items, never both. */
export const categoryNotALeaf = () =>
  apiError(422, ItemErrorCodes.CATEGORY_NOT_A_LEAF, 'That category has sub-categories; put the item in one of them.', { fieldErrors: { categoryId: ['Choose a category without sub-categories'] } })

export const optionSetNotAvailable = (index: number) =>
  apiError(422, ItemErrorCodes.OPTION_SET_NOT_AVAILABLE, 'That option set doesn\'t exist or is archived.', { fieldErrors: { [`optionSetIds.${index}`]: ['Choose an active option set'] } })

export const priceGrid = (problem: { field: string, message: string }) =>
  apiError(422, ItemErrorCodes.PRICE_GRID, problem.message, { fieldErrors: { [problem.field]: [problem.message] } })

export const modifierGroupNotAvailable = (index: number) =>
  apiError(422, ItemErrorCodes.MODIFIER_GROUP_NOT_AVAILABLE, 'That add-on group doesn\'t exist or is archived.', { fieldErrors: { [`modifierGroups.${index}.groupId`]: ['Choose an active add-on group'] } })

/** A price for an add-on that isn't in the group, or that is archived (and wasn't priced before). */
export const modifierNotAvailable = (field: string) =>
  apiError(422, ItemErrorCodes.MODIFIER_NOT_AVAILABLE, 'That add-on isn\'t an active add-on of this group.', { fieldErrors: { [field]: ['Choose an active add-on of this group'] } })

/** The item's own selection rules can't be met by the group's add-ons. */
export const itemSelectionRules = (field: string, message: string) =>
  apiError(422, ItemErrorCodes.ITEM_SELECTION_RULES, message, { fieldErrors: { [field]: [message] } })

/** Publishing needs something to sell. */
export const nothingToSell = () =>
  apiError(422, ItemErrorCodes.NOTHING_TO_SELL, 'Switch on and price at least one version before publishing.')

export const itemInWrongState = (message: string) => apiError(409, ErrorCodes.INVALID_STATE, message)

export const itemsChanged = () =>
  apiError(409, ErrorCodes.VERSION_CONFLICT, 'The items of this category changed. Reload them and try again.')

const HISTORY: Record<ItemDeleteBlocker, string> = {
  ordered: 'This menu item was ordered, so it stays archived to keep your order history.',
  promotion: 'A promotion includes this menu item, so it can\'t be deleted. Keep it archived, or remove it from the promotion if that is still a draft.',
}

/** A permanent delete of an item with history (D200): it can only stay archived. */
export const itemHasHistory = (blocker: ItemDeleteBlocker) =>
  apiError(409, ItemErrorCodes.ITEM_HAS_HISTORY, HISTORY[blocker])

/** One more draft or published item than a cafe can have (D309), created or restored. Archived ones don't count. */
export const itemLimit = () =>
  apiError(409, ItemErrorCodes.ITEM_LIMIT, `A cafe can have at most ${MAX_ITEMS} menu items, drafts included. Archive one you don't need first.`)
