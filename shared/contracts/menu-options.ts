import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { cafeSlugParam, deleteAtVersion, idSchema, nameSchema, pathIdParam, versionSchema, withPath } from './common'

/**
 * The Options library (`/api/admin/menu/option-sets`, D44, D58): reusable option sets ("Size",
 * "Temperature") with named values ("Small", "Regular", "Large"). Names only: prices live on each
 * menu item's versions (step 3.5). A set's `version` covers its values too: send the one you read
 * with every change to the set or any of its values.
 */

export const OPTION_STATUSES = ['active', 'archived'] as const
export type OptionStatus = typeof OPTION_STATUSES[number]

/** Option sets a cafe can have, archived ones included (D309). */
export const MAX_OPTION_SETS = 200
export const OPTION_SET_NAME_MAX = 40
export const OPTION_VALUE_NAME_MAX = 40
/** Values per set: a price grid of 2 sets stays readable. */
export const MAX_OPTION_VALUES = 20

/** What keeps an archived set or value from being deleted permanently (D200): menu items, archived ones too, use it. */
export const OPTION_DELETE_BLOCKERS = ['items'] as const
export type OptionDeleteBlocker = typeof OPTION_DELETE_BLOCKERS[number]

export type OptionValue = v.InferOutput<typeof optionValueSchema>

export type OptionSet = v.InferOutput<typeof optionSetSchema>

const setName = nameSchema(OPTION_SET_NAME_MAX)
const valueName = nameSchema(OPTION_VALUE_NAME_MAX)

export const optionSetListQuerySchema = v.object({
  status: v.optional(v.picklist(['active', 'archived', 'all']), 'active'),
})
export type OptionSetListQuery = v.InferOutput<typeof optionSetListQuerySchema>

/** A set with its first values, in order. */
export const createOptionSetSchema = v.strictObject({
  name: setName,
  values: v.pipe(
    v.array(valueName),
    v.minLength(1, 'Add at least one value'),
    v.maxLength(MAX_OPTION_VALUES, `At most ${MAX_OPTION_VALUES} values`),
    v.check(names => new Set(names.map(n => n.toLowerCase())).size === names.length, 'Each value can be listed only once'),
  ),
})
export type CreateOptionSetInput = v.InferOutput<typeof createOptionSetSchema>

export const renameOptionSetSchema = v.strictObject({ version: versionSchema, name: setName })
export type RenameOptionSetInput = v.InferOutput<typeof renameOptionSetSchema>

/** Archive or restore a set or one of its values: the set's version. */
export const optionVersionSchema = v.strictObject({ version: versionSchema })
export type OptionVersionInput = v.InferOutput<typeof optionVersionSchema>

export const addOptionValueSchema = v.strictObject({ version: versionSchema, name: valueName })
export type AddOptionValueInput = v.InferOutput<typeof addOptionValueSchema>

export const renameOptionValueSchema = v.strictObject({ version: versionSchema, name: valueName })
export type RenameOptionValueInput = v.InferOutput<typeof renameOptionValueSchema>

/** The new order of the set's active values: every one of them, once. */
export const reorderOptionValuesSchema = v.strictObject({
  version: versionSchema,
  valueIds: v.pipe(
    v.array(idSchema),
    v.minLength(1),
    v.maxLength(MAX_OPTION_VALUES),
    v.check(ids => new Set(ids).size === ids.length, 'Each value can be listed only once'),
  ),
})
export type ReorderOptionValuesInput = v.InferOutput<typeof reorderOptionValuesSchema>

// --- Response schemas (D291) ---

export const optionValueSchema = v.object({
  id: v.string(),
  name: v.string(),
  /** Position within the set, ascending (gaps are normal after archiving). */
  sortOrder: v.number(),
  status: v.picklist(OPTION_STATUSES),
  /** `items` while an item version (any item, retired versions too) uses it; else `null` (D200). */
  deleteBlocker: v.nullable(v.picklist(OPTION_DELETE_BLOCKERS)),
})

export const optionSetSchema = v.object({
  id: v.string(),
  name: v.string(),
  status: v.picklist(OPTION_STATUSES),
  /** Active values first in order, then archived ones. */
  values: v.array(optionValueSchema),
  /** Menu items (drafts and active ones) that use this set. */
  itemCount: v.number(),
  version: v.number(),
  createdAt: v.string(),
  updatedAt: v.string(),
  /** `items` while an item (archived ones too) uses the set or one of its values; else `null` (D200). */
  deleteBlocker: v.nullable(v.picklist(OPTION_DELETE_BLOCKERS)),
})

const OPTIONS = ['Admin: option sets']
const cafePath = { slug: cafeSlugParam }
const setPath = { ...cafePath, setId: pathIdParam }
const valuePath = { ...setPath, valueId: pathIdParam }
const SET = '/c/{slug}/admin/menu/option-sets/{setId}'

/**
 * The Options library (D44, D58): reading is `menu:read`, changes `menu:write`. Every change to a
 * set or one of its values sends the set's version and answers the whole set.
 */
export const adminOptionSetsContract = {
  list: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/menu/option-sets', tags: OPTIONS, summary: 'The option sets with their values' })
    .input(withPath(cafePath, optionSetListQuerySchema))
    .output(v.array(optionSetSchema)),
  get: oc
    .route({ method: 'GET', path: SET, tags: OPTIONS, summary: 'One option set' })
    .input(v.object(setPath))
    .output(optionSetSchema),
  create: oc
    .route({ method: 'POST', path: '/c/{slug}/admin/menu/option-sets', tags: OPTIONS, summary: 'Add an option set with its first values', successStatus: 201 })
    .input(withPath(cafePath, createOptionSetSchema))
    .output(optionSetSchema),
  rename: oc
    .route({ method: 'PATCH', path: SET, tags: OPTIONS, summary: 'Rename an option set' })
    .input(withPath(setPath, renameOptionSetSchema))
    .output(optionSetSchema),
  archive: oc
    .route({ method: 'POST', path: `${SET}/archive`, tags: OPTIONS, summary: 'Archive an option set (it stays on items using it)' })
    .input(withPath(setPath, optionVersionSchema))
    .output(optionSetSchema),
  restore: oc
    .route({ method: 'POST', path: `${SET}/restore`, tags: OPTIONS, summary: 'Restore an archived option set' })
    .input(withPath(setPath, optionVersionSchema))
    .output(optionSetSchema),
  delete: oc
    .route({ method: 'DELETE', path: SET, tags: OPTIONS, summary: 'Delete an archived option set no item uses', description: '409 otherwise (D200).', inputStructure: 'detailed', successStatus: 204 })
    .input(deleteAtVersion(setPath))
    .output(v.undefined()),
  values: {
    add: oc
      .route({ method: 'POST', path: `${SET}/values`, tags: OPTIONS, summary: 'Add a value at the end', successStatus: 201 })
      .input(withPath(setPath, addOptionValueSchema))
      .output(optionSetSchema),
    rename: oc
      .route({ method: 'PATCH', path: `${SET}/values/{valueId}`, tags: OPTIONS, summary: 'Rename a value' })
      .input(withPath(valuePath, renameOptionValueSchema))
      .output(optionSetSchema),
    archive: oc
      .route({ method: 'POST', path: `${SET}/values/{valueId}/archive`, tags: OPTIONS, summary: 'Archive a value (item versions using it stop selling)' })
      .input(withPath(valuePath, optionVersionSchema))
      .output(optionSetSchema),
    restore: oc
      .route({ method: 'POST', path: `${SET}/values/{valueId}/restore`, tags: OPTIONS, summary: 'Restore an archived value' })
      .input(withPath(valuePath, optionVersionSchema))
      .output(optionSetSchema),
    reorder: oc
      .route({ method: 'PUT', path: `${SET}/values/order`, tags: OPTIONS, summary: 'Save the order of the set\'s active values' })
      .input(withPath(setPath, reorderOptionValuesSchema))
      .output(optionSetSchema),
    /** Answers the set (200), not 204: the set's version moved. */
    delete: oc
      .route({ method: 'DELETE', path: `${SET}/values/{valueId}`, tags: OPTIONS, summary: 'Delete an archived value no item version uses', description: 'Answers the set at its new version. 409 when an item version uses the value (D200).', inputStructure: 'detailed' })
      .input(deleteAtVersion(valuePath))
      .output(optionSetSchema),
  },
}
