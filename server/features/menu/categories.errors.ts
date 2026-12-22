import type { CategoryDeleteBlocker } from '#shared/contracts/menu-categories'
import { MAX_CATEGORIES } from '#shared/contracts/menu-categories'
import { apiError, ErrorCodes, notFound, versionConflict } from '#server/utils/errors'

export const CategoryErrorCodes = {
  CATEGORY_HAS_ITEMS: 'CATEGORY_HAS_ITEMS',
  CATEGORY_NAME_TAKEN: 'CATEGORY_NAME_TAKEN',
  CATEGORY_DEPTH: 'CATEGORY_DEPTH',
  PARENT_NOT_AVAILABLE: 'PARENT_NOT_AVAILABLE',
  PARENT_ARCHIVED: 'PARENT_ARCHIVED',
  CATEGORY_HAS_HISTORY: 'CATEGORY_HAS_HISTORY',
  CATEGORY_LIMIT: 'CATEGORY_LIMIT',
} as const

export const categoryNotFound = () => notFound('This category')

export const categoryChanged = () => versionConflict('This category')

/** A reorder whose list doesn't match the current siblings (one was added, moved or changed). */
export const siblingsChanged = () =>
  apiError(409, ErrorCodes.VERSION_CONFLICT, 'These categories were changed by someone else. Reload them and try again.')

export const categoryNameTaken = (name: string) =>
  apiError(409, CategoryErrorCodes.CATEGORY_NAME_TAKEN, `There is already a category named "${name}" here.`, {
    fieldErrors: { name: ['Already used by another category at this level'] },
  })

/** Two levels only: a sub-category can't have sub-categories, and one that has them can't become one. */
export const tooDeep = (reason: 'parent-is-sub' | 'has-children') =>
  apiError(422, CategoryErrorCodes.CATEGORY_DEPTH, reason === 'parent-is-sub'
    ? 'A sub-category can\'t have sub-categories of its own.'
    : 'This category has sub-categories, so it can\'t become a sub-category.', { fieldErrors: { parentId: ['Choose a top-level category'] } })

/** A category holds sub-categories or items, never both (D44): one with items can't get sub-categories. */
export const parentHasItems = () =>
  apiError(422, CategoryErrorCodes.CATEGORY_HAS_ITEMS, 'That category has menu items. Move them to a sub-category first, or pick another parent.', {
    fieldErrors: { parentId: ['Choose a category without menu items'] },
  })

export const parentNotAvailable = () =>
  apiError(422, CategoryErrorCodes.PARENT_NOT_AVAILABLE, 'That category doesn\'t exist or is archived.', {
    fieldErrors: { parentId: ['Choose an active top-level category'] },
  })

export const categoryArchived = () =>
  apiError(409, ErrorCodes.INVALID_STATE, 'This category is archived. Restore it first.')

export const categoryNotArchived = (message = 'This category isn\'t archived.') =>
  apiError(409, ErrorCodes.INVALID_STATE, message)

export const parentArchived = () =>
  apiError(409, CategoryErrorCodes.PARENT_ARCHIVED, 'Its parent category is archived. Restore the parent first.')

const HISTORY: Record<CategoryDeleteBlocker, string> = {
  items: 'This category still has menu items (archived ones count too). Delete or move them first.',
  subcategories: 'This category still has subcategories (archived ones count too). Delete them first.',
  ordered: 'Menu items were ordered from this category, so it stays archived to keep your reports.',
  promotion: 'A promotion includes this category, so it can\'t be deleted. Keep it archived, or remove it from the promotion if that is still a draft.',
}

/** A permanent delete of a category that isn't empty or has history (D200). */
export const categoryHasHistory = (blocker: CategoryDeleteBlocker) =>
  apiError(409, CategoryErrorCodes.CATEGORY_HAS_HISTORY, HISTORY[blocker])

/** One more than a cafe can have (D309). Archived ones count: deleting makes room, archiving doesn't. */
export const categoryLimit = () =>
  apiError(409, CategoryErrorCodes.CATEGORY_LIMIT, `A cafe can have at most ${MAX_CATEGORIES} categories, archived ones included. Delete one you don't need first.`)
