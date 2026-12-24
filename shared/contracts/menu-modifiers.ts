import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { cafeSlugParam, deleteAtVersion, idSchema, nameSchema, pathIdParam, versionSchema, withPath } from './common'

/**
 * The Add-ons library (`/api/admin/menu/modifier-groups`, D44, D59): reusable groups of extras
 * ("Milk": Whole, Oat +$0.50) with default prices and selection rules. The admin screen calls them
 * "Add-ons"; the data model calls them modifier groups. A group's `version` covers its modifiers
 * too: send the one you read with every change to the group or any of its modifiers.
 */

export const MODIFIER_STATUSES = ['active', 'archived'] as const
export type ModifierStatus = typeof MODIFIER_STATUSES[number]

/** Add-on groups a cafe can have, archived ones included (D310). */
export const MAX_MODIFIER_GROUPS = 200
export const MODIFIER_GROUP_NAME_MAX = 40
export const MODIFIER_NAME_MAX = 40
export const MAX_MODIFIERS = 30
/** An add-on's price, in cents: a typo guard ($100). */
export const MAX_MODIFIER_PRICE_MINOR = 10_000

/** What keeps an archived group or add-on from being deleted permanently (D200): menu items, archived ones too, use it. */
export const MODIFIER_DELETE_BLOCKERS = ['items'] as const
export type ModifierDeleteBlocker = typeof MODIFIER_DELETE_BLOCKERS[number]

export type Modifier = v.InferOutput<typeof modifierSchema>

export type ModifierGroup = v.InferOutput<typeof modifierGroupSchema>

// --- Selection rules: checked by the server before every write (and again in the batch), and by
// the admin forms before sending, with the same messages. ---

export interface SelectionState {
  minSelect: number
  maxSelect: number | null
  /** Active add-ons in the group. */
  active: number
  /** Active add-ons marked as default. */
  defaults: number
}

/**
 * Why a group's rules can't be met, or `undefined` when they can. A customer must be able to
 * choose `minSelect` add-ons, the pre-selected defaults must fit under `maxSelect`, and a group
 * holds 1 to 30 active add-ons.
 */
export function selectionProblem(state: SelectionState): { field: string, message: string } | undefined {
  if (state.maxSelect !== null && state.maxSelect < state.minSelect) return { field: 'maxSelect', message: 'Can\'t be less than the minimum' }
  if (state.active < 1) return { field: 'modifiers', message: 'A group needs at least one active add-on. Archive the group instead.' }
  if (state.active > MAX_MODIFIERS) return { field: 'modifiers', message: `A group can have at most ${MAX_MODIFIERS} active add-ons.` }
  if (state.minSelect > state.active) return { field: 'minSelect', message: `Customers must choose ${state.minSelect}, but only ${state.active} ${state.active === 1 ? 'add-on is' : 'add-ons are'} active.` }
  if (state.maxSelect !== null && state.defaults > state.maxSelect) return { field: 'modifiers', message: `${state.defaults} add-ons are pre-selected, but customers may choose at most ${state.maxSelect}.` }
  return undefined
}

const groupName = nameSchema(MODIFIER_GROUP_NAME_MAX)
const modifierName = nameSchema(MODIFIER_NAME_MAX)
const priceDeltaMinor = v.pipe(v.number(), v.integer('Must be whole cents'), v.minValue(0, 'Can\'t be negative'), v.maxValue(MAX_MODIFIER_PRICE_MINOR, `At most $${MAX_MODIFIER_PRICE_MINOR / 100}`))
const minSelect = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(MAX_MODIFIERS))
const maxSelect = v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(MAX_MODIFIERS)))

export const modifierGroupListQuerySchema = v.object({
  status: v.optional(v.picklist(['active', 'archived', 'all']), 'active'),
})
export type ModifierGroupListQuery = v.InferOutput<typeof modifierGroupListQuerySchema>

const newModifierSchema = v.strictObject({
  name: modifierName,
  priceDeltaMinor: v.optional(priceDeltaMinor, 0),
  isDefault: v.optional(v.boolean(), false),
})

/** A group with its first add-ons, in order. The selection rules are checked against them. */
export const createModifierGroupSchema = v.strictObject({
  name: groupName,
  minSelect: v.optional(minSelect, 0),
  maxSelect: v.optional(maxSelect, null),
  modifiers: v.pipe(
    v.array(newModifierSchema),
    v.minLength(1, 'Add at least one add-on'),
    v.maxLength(MAX_MODIFIERS, `At most ${MAX_MODIFIERS} add-ons`),
    v.check(list => new Set(list.map(m => m.name.toLowerCase())).size === list.length, 'Each add-on can be listed only once'),
  ),
})
export type CreateModifierGroupInput = v.InferOutput<typeof createModifierGroupSchema>

/** Only the fields to change: absent keeps. `maxSelect: null` removes the limit. */
export const updateModifierGroupSchema = v.strictObject({
  version: versionSchema,
  name: v.optional(groupName),
  minSelect: v.optional(minSelect),
  maxSelect: v.optional(maxSelect),
})
export type UpdateModifierGroupInput = v.InferOutput<typeof updateModifierGroupSchema>

/** Archive or restore a group or one of its add-ons: the group's version. */
export const modifierVersionSchema = v.strictObject({ version: versionSchema })
export type ModifierVersionInput = v.InferOutput<typeof modifierVersionSchema>

export const addModifierSchema = v.strictObject({
  version: versionSchema,
  name: modifierName,
  priceDeltaMinor: v.optional(priceDeltaMinor, 0),
  isDefault: v.optional(v.boolean(), false),
})
export type AddModifierInput = v.InferOutput<typeof addModifierSchema>

export const updateModifierSchema = v.strictObject({
  version: versionSchema,
  name: v.optional(modifierName),
  priceDeltaMinor: v.optional(priceDeltaMinor),
  isDefault: v.optional(v.boolean()),
})
export type UpdateModifierInput = v.InferOutput<typeof updateModifierSchema>

export const reorderModifiersSchema = v.strictObject({
  version: versionSchema,
  modifierIds: v.pipe(
    v.array(idSchema),
    v.minLength(1),
    v.maxLength(MAX_MODIFIERS),
    v.check(ids => new Set(ids).size === ids.length, 'Each add-on can be listed only once'),
  ),
})
export type ReorderModifiersInput = v.InferOutput<typeof reorderModifiersSchema>

// --- Response schemas (D291) ---

export const modifierSchema = v.object({
  id: v.string(),
  name: v.string(),
  /** Added to the item's price, in cents. */
  priceDeltaMinor: v.number(),
  isDefault: v.boolean(),
  sortOrder: v.number(),
  status: v.picklist(MODIFIER_STATUSES),
  /** `items` while an item (archived ones too) has its own price for it; else `null` (D200). */
  deleteBlocker: v.nullable(v.picklist(MODIFIER_DELETE_BLOCKERS)),
})

export const modifierGroupSchema = v.object({
  id: v.string(),
  name: v.string(),
  /** How many the customer must choose (0 = optional). */
  minSelect: v.number(),
  /** How many they may choose; `null` = no limit. */
  maxSelect: v.nullable(v.number()),
  status: v.picklist(MODIFIER_STATUSES),
  /** Active modifiers first in order, then archived ones. */
  modifiers: v.array(modifierSchema),
  /** Menu items (drafts and active ones) that offer this group. */
  itemCount: v.number(),
  version: v.number(),
  createdAt: v.string(),
  updatedAt: v.string(),
  /** `items` while an item (archived ones too) offers the group or prices one of its add-ons; else `null` (D200). */
  deleteBlocker: v.nullable(v.picklist(MODIFIER_DELETE_BLOCKERS)),
})

const ADD_ONS = ['Admin: add-on groups']
const cafePath = { slug: cafeSlugParam }
const groupPath = { ...cafePath, groupId: pathIdParam }
const modifierPath = { ...groupPath, modifierId: pathIdParam }
const GROUP = '/c/{slug}/admin/menu/modifier-groups/{groupId}'

/**
 * The Add-ons library (D44, D59): reading is `menu:read`, changes `menu:write`. Every change to a
 * group or one of its add-ons sends the group's version and answers the whole group.
 */
export const adminModifierGroupsContract = {
  list: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/menu/modifier-groups', tags: ADD_ONS, summary: 'The add-on groups with their add-ons' })
    .input(withPath(cafePath, modifierGroupListQuerySchema))
    .output(v.array(modifierGroupSchema)),
  get: oc
    .route({ method: 'GET', path: GROUP, tags: ADD_ONS, summary: 'One add-on group' })
    .input(v.object(groupPath))
    .output(modifierGroupSchema),
  create: oc
    .route({ method: 'POST', path: '/c/{slug}/admin/menu/modifier-groups', tags: ADD_ONS, summary: 'Add a group with its first add-ons', successStatus: 201 })
    .input(withPath(cafePath, createModifierGroupSchema))
    .output(modifierGroupSchema),
  update: oc
    .route({ method: 'PATCH', path: GROUP, tags: ADD_ONS, summary: 'Change a group\'s name or selection rules' })
    .input(withPath(groupPath, updateModifierGroupSchema))
    .output(modifierGroupSchema),
  archive: oc
    .route({ method: 'POST', path: `${GROUP}/archive`, tags: ADD_ONS, summary: 'Archive a group (customers stop seeing it; its items get it back on restore)' })
    .input(withPath(groupPath, modifierVersionSchema))
    .output(modifierGroupSchema),
  restore: oc
    .route({ method: 'POST', path: `${GROUP}/restore`, tags: ADD_ONS, summary: 'Restore an archived group' })
    .input(withPath(groupPath, modifierVersionSchema))
    .output(modifierGroupSchema),
  delete: oc
    .route({ method: 'DELETE', path: GROUP, tags: ADD_ONS, summary: 'Delete an archived group no item offers', description: '409 otherwise (D200).', inputStructure: 'detailed', successStatus: 204 })
    .input(deleteAtVersion(groupPath))
    .output(v.undefined()),
  modifiers: {
    add: oc
      .route({ method: 'POST', path: `${GROUP}/modifiers`, tags: ADD_ONS, summary: 'Add an add-on at the end', successStatus: 201 })
      .input(withPath(groupPath, addModifierSchema))
      .output(modifierGroupSchema),
    update: oc
      .route({ method: 'PATCH', path: `${GROUP}/modifiers/{modifierId}`, tags: ADD_ONS, summary: 'Change an add-on' })
      .input(withPath(modifierPath, updateModifierSchema))
      .output(modifierGroupSchema),
    archive: oc
      .route({ method: 'POST', path: `${GROUP}/modifiers/{modifierId}/archive`, tags: ADD_ONS, summary: 'Archive an add-on' })
      .input(withPath(modifierPath, modifierVersionSchema))
      .output(modifierGroupSchema),
    restore: oc
      .route({ method: 'POST', path: `${GROUP}/modifiers/{modifierId}/restore`, tags: ADD_ONS, summary: 'Restore an archived add-on' })
      .input(withPath(modifierPath, modifierVersionSchema))
      .output(modifierGroupSchema),
    reorder: oc
      .route({ method: 'PUT', path: `${GROUP}/modifiers/order`, tags: ADD_ONS, summary: 'Save the order of the group\'s active add-ons' })
      .input(withPath(groupPath, reorderModifiersSchema))
      .output(modifierGroupSchema),
    /** Answers the group (200), not 204: the group's version moved. */
    delete: oc
      .route({ method: 'DELETE', path: `${GROUP}/modifiers/{modifierId}`, tags: ADD_ONS, summary: 'Delete an archived add-on no item prices', description: 'Answers the group at its new version. 409 when an item has its own price for it (D200).', inputStructure: 'detailed' })
      .input(deleteAtVersion(modifierPath))
      .output(modifierGroupSchema),
  },
}
