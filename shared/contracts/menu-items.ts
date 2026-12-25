import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { cafeSlugParam, deleteAtVersion, idempotent, idSchema, nameSchema, nullableString, optionalEnumParam, optionalParam, pageQuerySchema, pageSchema, pathIdParam, textSchema, versionSchema, withPath, withPathPipe } from './common'
import { menuImageSchema } from './media'
import { availabilityRuleIdsSchema, availabilityRuleRefSchema } from './menu-availability'
import { MAX_MODIFIER_PRICE_MINOR, MAX_MODIFIERS } from './menu-modifiers'

/**
 * Menu items (`/api/admin/menu/items`, D44, D60). An item sits in a leaf category and has one or
 * more priced versions ("variations"): one per combination of its option sets' values (the price
 * grid), or a single one without option sets. The item's `version` covers the item, its option
 * sets and its variations: the form saves them together.
 */

export const ITEM_STATUSES = ['draft', 'active', 'archived'] as const
export type ItemStatus = typeof ITEM_STATUSES[number]

/** `active`: sold (if its values are active); `disabled`: in the grid, switched off. */
export const GRID_VARIATION_STATUSES = ['active', 'disabled'] as const
export type GridVariationStatus = typeof GRID_VARIATION_STATUSES[number]

/** Draft and published items a cafe can have (D310). Archived ones don't count: an ordered item can't be deleted (D200). */
export const MAX_ITEMS = 300
export const ITEM_NAME_MAX = 80
export const ITEM_DESCRIPTION_MAX = 500
export const MAX_ITEM_OPTION_SETS = 2
/** Add-on groups per item. */
export const MAX_ITEM_MODIFIER_GROUPS = 10
/** A variation's price, in cents: a typo guard ($1,000). */
export const MAX_VARIATION_PRICE_MINOR = 100_000

export type MenuItemSummary = v.InferOutput<typeof menuItemSummarySchema>

export const ITEM_DELETE_BLOCKERS = ['ordered', 'promotion'] as const
export type ItemDeleteBlocker = typeof ITEM_DELETE_BLOCKERS[number]

export type ItemOptionSet = v.InferOutput<typeof itemOptionSetSchema>

export type MenuItemVariation = v.InferOutput<typeof menuItemVariationSchema>

export type ItemModifier = v.InferOutput<typeof itemModifierSchema>

export type ItemModifierGroup = v.InferOutput<typeof itemModifierGroupSchema>

export type MenuItem = v.InferOutput<typeof menuItemSchema>

const priceMinor = v.nullable(v.pipe(v.number(), v.integer('Must be whole cents'), v.minValue(0, 'Can\'t be negative'), v.maxValue(MAX_VARIATION_PRICE_MINOR, `At most $${MAX_VARIATION_PRICE_MINOR / 100}`)))

const variationSchema = v.strictObject({
  /** One value id per chosen option set, in any order. */
  valueIds: v.pipe(v.array(idSchema), v.maxLength(MAX_ITEM_OPTION_SETS)),
  priceMinor,
  status: v.picklist(GRID_VARIATION_STATUSES),
})

/**
 * The add-on groups an item offers, in order. `rules`: this item's own `minSelect` / `maxSelect`
 * (`null`: use the group's). `prices`: this item's price for some of the group's add-ons.
 */
const itemModifierGroups = v.pipe(
  v.array(v.strictObject({
    groupId: idSchema,
    rules: v.optional(v.nullable(v.strictObject({
      minSelect: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(MAX_MODIFIERS)),
      maxSelect: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(MAX_MODIFIERS))),
    })), null),
    prices: v.optional(v.pipe(
      v.array(v.strictObject({
        modifierId: idSchema,
        priceDeltaMinor: v.pipe(v.number(), v.integer('Must be whole cents'), v.minValue(0, 'Can\'t be negative'), v.maxValue(MAX_MODIFIER_PRICE_MINOR)),
      })),
      v.maxLength(MAX_MODIFIERS),
      v.check(list => new Set(list.map(p => p.modifierId)).size === list.length, 'Each add-on can have one price'),
    ), []),
  })),
  v.maxLength(MAX_ITEM_MODIFIER_GROUPS, `At most ${MAX_ITEM_MODIFIER_GROUPS} add-on groups`),
  v.check(list => new Set(list.map(g => g.groupId)).size === list.length, 'Each add-on group can be offered once'),
)
export type ItemModifierGroupsInput = v.InferOutput<typeof itemModifierGroups>

const optionSetIds = v.pipe(
  v.array(idSchema),
  v.maxLength(MAX_ITEM_OPTION_SETS, `At most ${MAX_ITEM_OPTION_SETS} option sets`),
  v.check(ids => new Set(ids).size === ids.length, 'Each option set can be chosen once'),
)
const variations = v.pipe(v.array(variationSchema), v.minLength(1), v.maxLength(400))

/** The filters the list and its counts share. */
const itemFilters = {
  search: optionalParam(v.pipe(v.string(), v.trim(), v.maxLength(100))),
  categoryId: optionalParam(idSchema),
}

export const itemListQuerySchema = v.object({
  ...pageQuerySchema,
  ...itemFilters,
  /** `missing`: only items without a photo (D160). */
  photo: optionalEnumParam(['missing']),
  /** Default: everything but archived. */
  status: optionalEnumParam([...ITEM_STATUSES, 'all']),
})
export type ItemListQuery = v.InferOutput<typeof itemListQuerySchema>

/** `GET /admin/menu/items/counts`: the list's filters, without status, photo or paging. */
export const itemCountsQuerySchema = v.object(itemFilters)
export type ItemCountsQuery = v.InferOutput<typeof itemCountsQuerySchema>

/** Per status, the items the filters match and how many of them have no photo (D160). */
export type ItemCounts = v.InferOutput<typeof itemCountsSchema>

/**
 * A new item (a draft; publish it to sell it). `variations` is the whole grid: every combination of
 * the chosen option sets' active values, once (a single `valueIds: []` without option sets).
 */
export const createItemSchema = v.strictObject({
  categoryId: idSchema,
  name: nameSchema(ITEM_NAME_MAX),
  description: v.optional(textSchema(ITEM_DESCRIPTION_MAX), ''),
  imageId: v.optional(v.nullable(idSchema), null),
  optionSetIds: v.optional(optionSetIds, []),
  variations,
  modifierGroups: v.optional(itemModifierGroups, []),
  availabilityRuleIds: v.optional(availabilityRuleIdsSchema, []),
})
export type CreateItemInput = v.InferOutput<typeof createItemSchema>

/**
 * Only the fields to change: absent keeps. A new `categoryId` moves the item to the end of that
 * category. `imageId: null` removes the image. `optionSetIds` needs `variations` (the new grid);
 * `variations` alone replaces the current grid's prices and switches.
 */
export const updateItemSchema = v.pipe(
  v.strictObject({
    version: versionSchema,
    categoryId: v.optional(idSchema),
    name: v.optional(nameSchema(ITEM_NAME_MAX)),
    description: v.optional(textSchema(ITEM_DESCRIPTION_MAX)),
    imageId: v.optional(v.nullable(idSchema)),
    optionSetIds: v.optional(optionSetIds),
    variations: v.optional(variations),
    /** Replaces the whole list of add-on groups, with their rules and prices. */
    modifierGroups: v.optional(itemModifierGroups),
    /** Replaces the rules it uses; `[]`: whenever the branch is open. */
    availabilityRuleIds: v.optional(availabilityRuleIdsSchema),
  }),
  v.forward(v.partialCheck([['optionSetIds'], ['variations']], input => input.optionSetIds === undefined || input.variations !== undefined, 'Send the new price grid with the option sets'), ['variations']),
)
export type UpdateItemInput = v.InferOutput<typeof updateItemSchema>

/** Publish, unpublish, archive or restore: the version read. */
export const itemVersionSchema = v.strictObject({ version: versionSchema })
export type ItemVersionInput = v.InferOutput<typeof itemVersionSchema>

/**
 * Restore an archived item. Plain: a draft at the end of its category, or of `categoryId`, for when
 * its own can't hold items anymore (it was archived, or got sub-categories). With `undo` (D152, the
 * Undo right after an archive): back where it was, in the status it had; `active` passes Publish's checks.
 */
export const restoreItemSchema = v.pipe(
  v.strictObject({
    version: versionSchema,
    categoryId: v.optional(idSchema),
    undo: v.optional(v.strictObject({ status: v.picklist(['draft', 'active']) })),
  }),
  v.forward(v.partialCheck([['categoryId'], ['undo']], input => input.categoryId === undefined || input.undo === undefined, 'An undo puts the item back where it was'), ['categoryId']),
)
export type RestoreItemInput = v.InferOutput<typeof restoreItemSchema>

/** The new order of a category's items (drafts and active ones), each with the version read. */
export const reorderItemsSchema = v.strictObject({
  categoryId: idSchema,
  items: v.pipe(
    v.array(v.strictObject({ id: idSchema, version: versionSchema })),
    v.minLength(1),
    v.maxLength(500),
    v.check(items => new Set(items.map(i => i.id)).size === items.length, 'Each item can be listed only once'),
  ),
})
export type ReorderItemsInput = v.InferOutput<typeof reorderItemsSchema>

// --- Response schemas (D291) ---

const archivable = v.picklist(['active', 'archived'])

export const menuItemSummarySchema = v.object({
  id: v.string(),
  name: v.string(),
  categoryId: v.string(),
  categoryName: v.string(),
  status: v.picklist(ITEM_STATUSES),
  /** The photo's card file (`image.card`), kept for older callers. */
  imageUrl: nullableString,
  image: v.nullable(menuImageSchema),
  /** Cheapest and dearest sellable version; `null` when none is sellable. */
  priceMinMinor: v.nullable(v.number()),
  priceMaxMinor: v.nullable(v.number()),
  sortOrder: v.number(),
  version: v.number(),
  updatedAt: v.string(),
  /**
   * What keeps a draft or archived item from being deleted permanently (D200): it was `ordered`,
   * or a promotion names it. `null` when nothing does (a published item is archived first).
   */
  deleteBlocker: v.nullable(v.picklist(ITEM_DELETE_BLOCKERS)),
})

export const itemOptionSetSchema = v.object({
  id: v.string(),
  name: v.string(),
  /** An archived set stays on items that already use it. */
  status: archivable,
  /** The set's active values in order, then archived values some variation still uses. */
  values: v.array(v.object({ id: v.string(), name: v.string(), status: archivable })),
})

export const menuItemVariationSchema = v.object({
  id: v.string(),
  /** One value per option set, in the item's option-set order (empty without option sets). */
  valueIds: v.array(v.string()),
  /** "Large, Iced" (`''` without option sets). */
  label: v.string(),
  priceMinor: v.nullable(v.number()),
  status: v.picklist(GRID_VARIATION_STATUSES),
  /** Active, priced, and none of its values archived. */
  sellable: v.boolean(),
})

export const itemModifierSchema = v.object({
  id: v.string(),
  name: v.string(),
  /** What the customer pays on this item: the item's price if set, else the group's default. */
  priceDeltaMinor: v.number(),
  defaultPriceDeltaMinor: v.number(),
  priceOverridden: v.boolean(),
  isDefault: v.boolean(),
  status: archivable,
})

export const itemModifierGroupSchema = v.object({
  id: v.string(),
  name: v.string(),
  /** An archived group stays linked to its items, hidden from customers until it's restored (D65). */
  status: archivable,
  /** The rules that apply on this item: its own if overridden, else the group's. */
  minSelect: v.number(),
  maxSelect: v.nullable(v.number()),
  rulesOverridden: v.boolean(),
  /** The group's active add-ons in order, then archived ones this item has a price for. */
  modifiers: v.array(itemModifierSchema),
})

export const menuItemSchema = v.object({
  id: v.string(),
  categoryId: v.string(),
  name: v.string(),
  description: v.string(),
  /** The photo (`id` for `imageId`, `url` its card file) and how the menu shows it (D158). */
  image: v.nullable(v.object({ id: v.string(), url: v.string(), display: menuImageSchema })),
  status: v.picklist(ITEM_STATUSES),
  sortOrder: v.number(),
  optionSets: v.array(itemOptionSetSchema),
  /** The grid (active values' combinations) first, then variations hidden by an archived value. */
  variations: v.array(menuItemVariationSchema),
  /** The add-on groups it offers, in order. */
  modifierGroups: v.array(itemModifierGroupSchema),
  /**
   * When it's sold (by name): none = whenever the branch is open, several = when any matches, and
   * its category's rules apply too. An archived rule stays until removed, and never matches.
   */
  availabilityRules: v.array(availabilityRuleRefSchema),
  version: v.number(),
  createdAt: v.string(),
  updatedAt: v.string(),
})

const statusCount = v.object({ items: v.number(), withoutPhoto: v.number() })
/** Per status, the items the filters match and how many of them have no photo (D160). */
export const itemCountsSchema = v.object({ draft: statusCount, active: statusCount, archived: statusCount })
/** Whether customers can see any item, at some time of the week, by the customer menu's own rule. */
export const itemsOnMenuSchema = v.object({ any: v.boolean() })

const ITEMS = ['Admin: menu items']
const cafePath = { slug: cafeSlugParam }
const itemPath = { ...cafePath, itemId: pathIdParam }

/**
 * The menu's items (D44, D60): reading is `menu:read`, changes `menu:write`, and putting one on
 * sale or taking it off `menu:publish`.
 */
export const adminItemsContract = {
  list: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/menu/items', tags: ITEMS, summary: 'Menu items, filtered, a page' })
    .input(withPath(cafePath, itemListQuerySchema))
    .output(pageSchema(menuItemSummarySchema)),
  counts: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/menu/items/counts', tags: ITEMS, summary: 'How many items each status has, with the list\'s filters' })
    .input(withPath(cafePath, itemCountsQuerySchema))
    .output(itemCountsSchema),
  onMenu: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/menu/items/on-menu', tags: ITEMS, summary: 'Whether customers can see any item' })
    .input(v.object(cafePath))
    .output(itemsOnMenuSchema),
  get: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/menu/items/{itemId}', tags: ITEMS, summary: 'One item with its grid, add-ons and rules' })
    .input(v.object(itemPath))
    .output(menuItemSchema),
  create: idempotent({ method: 'POST', path: '/c/{slug}/admin/menu/items', tags: ITEMS, summary: 'Add an item as a draft', successStatus: 201 })
    .input(withPath(cafePath, createItemSchema))
    .output(menuItemSchema),
  update: oc
    .route({ method: 'PATCH', path: '/c/{slug}/admin/menu/items/{itemId}', tags: ITEMS, summary: 'Change an item (absent fields are kept)' })
    .input(withPathPipe(itemPath, updateItemSchema))
    .output(menuItemSchema),
  publish: oc
    .route({ method: 'POST', path: '/c/{slug}/admin/menu/items/{itemId}/publish', tags: ITEMS, summary: 'Put a draft on sale' })
    .input(withPath(itemPath, itemVersionSchema))
    .output(menuItemSchema),
  unpublish: oc
    .route({ method: 'POST', path: '/c/{slug}/admin/menu/items/{itemId}/unpublish', tags: ITEMS, summary: 'Take an item off sale (back to draft)' })
    .input(withPath(itemPath, itemVersionSchema))
    .output(menuItemSchema),
  archive: oc
    .route({ method: 'POST', path: '/c/{slug}/admin/menu/items/{itemId}/archive', tags: ITEMS, summary: 'Archive an item' })
    .input(withPath(itemPath, itemVersionSchema))
    .output(menuItemSchema),
  restore: oc
    .route({ method: 'POST', path: '/c/{slug}/admin/menu/items/{itemId}/restore', tags: ITEMS, summary: 'Restore an archived item (as a draft, or as it was with `undo`)' })
    .input(withPath(itemPath, restoreItemSchema))
    .output(menuItemSchema),
  reorder: oc
    .route({ method: 'PUT', path: '/c/{slug}/admin/menu/items/order', tags: ITEMS, summary: 'Save a category\'s item order', description: 'Every draft and active item of the category, each at the version read, or 409.', successStatus: 204 })
    .input(withPath(cafePath, reorderItemsSchema))
    .output(v.undefined()),
  delete: oc
    .route({ method: 'DELETE', path: '/c/{slug}/admin/menu/items/{itemId}', tags: ITEMS, summary: 'Delete a draft or archived item with no history', description: '409 when it was ordered or a promotion names it (D200).', inputStructure: 'detailed', successStatus: 204 })
    .input(deleteAtVersion(itemPath))
    .output(v.undefined()),
}
