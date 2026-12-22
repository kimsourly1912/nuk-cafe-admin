import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { cafeSlugParam, deleteAtVersion, idSchema, nameSchema, pathIdParam, textSchema, versionSchema, withPath } from './common'
import { availabilityRuleIdsSchema, availabilityRuleRefSchema } from './menu-availability'

/**
 * Menu categories (`/api/admin/menu/categories`, D44, D55): a two-level tree of top-level categories
 * and sub-categories. A category holds either sub-categories or items, never both. Sort order is
 * per parent. Archived, never deleted.
 */

export const CATEGORY_STATUSES = ['active', 'archived'] as const
export type CategoryStatus = typeof CATEGORY_STATUSES[number]

/** Categories and sub-categories a cafe can have, archived ones included (D310). */
export const MAX_CATEGORIES = 200
export const CATEGORY_NAME_MAX = 60
export const CATEGORY_DESCRIPTION_MAX = 500
/** More siblings than a menu should ever need; bounds the reorder request. */
export const MAX_SIBLINGS = 200

export type MenuCategory = v.InferOutput<typeof menuCategorySchema>

export const CATEGORY_DELETE_BLOCKERS = ['items', 'subcategories', 'ordered', 'promotion'] as const
export type CategoryDeleteBlocker = typeof CATEGORY_DELETE_BLOCKERS[number]

const parentIdSchema = v.nullable(idSchema)

export const categoryListQuerySchema = v.object({
  /** `active` (default), `archived`, or `all`. */
  status: v.optional(v.picklist(['active', 'archived', 'all']), 'active'),
})
export type CategoryListQuery = v.InferOutput<typeof categoryListQuerySchema>

export const createCategorySchema = v.strictObject({
  name: nameSchema(CATEGORY_NAME_MAX),
  description: v.optional(textSchema(CATEGORY_DESCRIPTION_MAX), ''),
  /** Omit or `null` for a top-level category; a top-level category's id for a sub-category. */
  parentId: v.optional(parentIdSchema, null),
  availabilityRuleIds: v.optional(availabilityRuleIdsSchema, []),
})
export type CreateCategoryInput = v.InferOutput<typeof createCategorySchema>

/**
 * Only the fields to change: absent keeps. `parentId` moves the category (`null`: to the top
 * level); it goes to the end of its new siblings.
 */
export const updateCategorySchema = v.strictObject({
  version: versionSchema,
  name: v.optional(nameSchema(CATEGORY_NAME_MAX)),
  description: v.optional(textSchema(CATEGORY_DESCRIPTION_MAX)),
  parentId: v.optional(parentIdSchema),
  /** Replaces the rules it uses; `[]`: no limit of its own. */
  availabilityRuleIds: v.optional(availabilityRuleIdsSchema),
})
export type UpdateCategoryInput = v.InferOutput<typeof updateCategorySchema>

/** Archive or restore: the version read. */
export const categoryStatusChangeSchema = v.strictObject({ version: versionSchema })
export type CategoryStatusChangeInput = v.InferOutput<typeof categoryStatusChangeSchema>

/**
 * Restore: the version read; `withSubcategories` (top-level only) also restores its archived
 * sub-categories, in the same write.
 */
export const restoreCategorySchema = v.strictObject({
  version: versionSchema,
  withSubcategories: v.optional(v.boolean(), false),
})
// The input shape: `withSubcategories` may be left out (the parsed body always has it).
export type RestoreCategoryInput = v.InferInput<typeof restoreCategorySchema>

/**
 * The new order of one parent's active children (`parentId: null` for the top level). Must list
 * every one of them, each with the version read, or nothing changes (409).
 */
export const reorderCategoriesSchema = v.strictObject({
  parentId: parentIdSchema,
  items: v.pipe(
    v.array(v.strictObject({ id: idSchema, version: versionSchema })),
    v.minLength(1),
    v.maxLength(MAX_SIBLINGS),
    v.check(items => new Set(items.map(i => i.id)).size === items.length, 'Each category can be listed only once'),
  ),
})
export type ReorderCategoriesInput = v.InferOutput<typeof reorderCategoriesSchema>

// --- Response schemas (D291) ---

export const menuCategorySchema = v.object({
  id: v.string(),
  /** `null`: a top-level category. */
  parentId: v.nullable(v.string()),
  name: v.string(),
  description: v.string(),
  /** Position among its siblings, ascending (gaps are normal after archiving; ties sort by name). */
  sortOrder: v.number(),
  status: v.picklist(CATEGORY_STATUSES),
  /** Active sub-categories (always 0 for a sub-category). */
  childCount: v.number(),
  /** Menu items in it that aren't archived (drafts and published): a category holding items can't get sub-categories. */
  itemCount: v.number(),
  /**
   * When its items are sold (by name): none = no limit of its own, several = when any matches. A
   * sub-category's items follow its parent's rules too. An archived rule stays until removed, and
   * never matches.
   */
  availabilityRules: v.array(availabilityRuleRefSchema),
  version: v.number(),
  createdAt: v.string(),
  updatedAt: v.string(),
  /**
   * What keeps an archived category from being deleted permanently (D200): menu items or
   * sub-categories in it (of any status: delete or move them first), an order line sold under it,
   * or a promotion naming it. `null` when nothing does (an active category is archived first).
   */
  deleteBlocker: v.nullable(v.picklist(CATEGORY_DELETE_BLOCKERS)),
})

const CATEGORIES = ['Admin: categories']
const cafePath = { slug: cafeSlugParam }
const categoryPath = { ...cafePath, categoryId: pathIdParam }

/** The menu's categories (D44, D55): reading is `menu:read`, every change `menu:write`. */
export const adminCategoriesContract = {
  list: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/menu/categories', tags: CATEGORIES, summary: 'The categories, as a flat list (parents and sub-categories)' })
    .input(withPath(cafePath, categoryListQuerySchema))
    .output(v.array(menuCategorySchema)),
  get: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/menu/categories/{categoryId}', tags: CATEGORIES, summary: 'One category' })
    .input(v.object(categoryPath))
    .output(menuCategorySchema),
  create: oc
    .route({ method: 'POST', path: '/c/{slug}/admin/menu/categories', tags: CATEGORIES, summary: 'Add a category at the end of its level', successStatus: 201 })
    .input(withPath(cafePath, createCategorySchema))
    .output(menuCategorySchema),
  update: oc
    .route({ method: 'PATCH', path: '/c/{slug}/admin/menu/categories/{categoryId}', tags: CATEGORIES, summary: 'Change or move a category' })
    .input(withPath(categoryPath, updateCategorySchema))
    .output(menuCategorySchema),
  archive: oc
    .route({ method: 'POST', path: '/c/{slug}/admin/menu/categories/{categoryId}/archive', tags: CATEGORIES, summary: 'Archive a category (a top-level one with its sub-categories)' })
    .input(withPath(categoryPath, categoryStatusChangeSchema))
    .output(menuCategorySchema),
  restore: oc
    .route({ method: 'POST', path: '/c/{slug}/admin/menu/categories/{categoryId}/restore', tags: CATEGORIES, summary: 'Restore an archived category at the end of its level' })
    .input(withPath(categoryPath, restoreCategorySchema))
    .output(menuCategorySchema),
  reorder: oc
    .route({ method: 'PUT', path: '/c/{slug}/admin/menu/categories/order', tags: CATEGORIES, summary: 'Save one level\'s order', description: 'Every active child of the parent, each at the version read, or 409.' })
    .input(withPath(cafePath, reorderCategoriesSchema))
    .output(v.array(menuCategorySchema)),
  delete: oc
    .route({ method: 'DELETE', path: '/c/{slug}/admin/menu/categories/{categoryId}', tags: CATEGORIES, summary: 'Delete an empty archived category with no history', description: '409 `CATEGORY_HAS_HISTORY` otherwise (D200).', inputStructure: 'detailed', successStatus: 204 })
    .input(deleteAtVersion(categoryPath))
    .output(v.undefined()),
}
