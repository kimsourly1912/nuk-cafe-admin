import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { cafeSlugParam, idSchema, withPath } from './common'

/**
 * Sample data (D94): realistic test data loaded from the admin, only where the environment turns it
 * on (local and staging; never production). `/api/admin/sample-data` answers 404 elsewhere.
 */

export const SAMPLE_MENU_SIZES = ['small', 'standard', 'large'] as const
export type SampleMenuSize = (typeof SAMPLE_MENU_SIZES)[number]

/** Items per size; the categories, option sets, add-on groups and rules are the same for all. */
export const SAMPLE_MENU_ITEMS: Record<SampleMenuSize, number> = { small: 12, standard: 40, large: 150 }

export const SAMPLE_MENU_STAGE_KEYS = ['categories', 'optionSets', 'modifierGroups', 'availabilityRules', 'items'] as const
export type SampleMenuStageKey = typeof SAMPLE_MENU_STAGE_KEYS[number]

/** One step of loading the sample menu: how many of its records exist. */
export type SampleMenuStage = v.InferOutput<typeof sampleMenuStageSchema>

export type SampleDataState = v.InferOutput<typeof sampleDataStateSchema>

/** After a branch step: the state, and how many sample tables are still to add. */
export type SampleBranchResult = v.InferOutput<typeof sampleBranchResultSchema>

/** Start the sample menu, or continue an unfinished load (the same size). One step per call. */
export const loadSampleMenuSchema = v.strictObject({
  size: v.picklist(SAMPLE_MENU_SIZES),
})
export type LoadSampleMenuInput = v.InferOutput<typeof loadSampleMenuSchema>

/**
 * Sample hours and tables for one branch, a few tables per call: the first call sets the hours,
 * then `tablesOnly` calls add the rest until `remainingTables` is 0.
 */
export const loadSampleBranchSchema = v.strictObject({
  branchId: idSchema,
  tablesOnly: v.optional(v.boolean(), false),
})
export type LoadSampleBranchInput = v.InferOutput<typeof loadSampleBranchSchema>

/**
 * Delete every menu record and upload: the admin typed RESET. Uploads go a batch per call: call
 * again while `menu.counts.photos` isn't 0.
 */
export const resetSampleMenuSchema = v.strictObject({
  confirm: v.literal('RESET', 'Type RESET to confirm'),
})
export type ResetSampleMenuInput = v.InferOutput<typeof resetSampleMenuSchema>

// --- Response schemas (D291) ---

export const sampleMenuStageSchema = v.object({
  key: v.picklist(SAMPLE_MENU_STAGE_KEYS),
  label: v.string(),
  done: v.number(),
  total: v.number(),
})

export const sampleDataStateSchema = v.object({
  /** The environment's name ("Local", "Staging"). */
  environment: v.string(),
  menu: v.object({
    /** Every menu record now (archived included), and the uploaded photos. */
    counts: v.object({
      categories: v.number(),
      optionSets: v.number(),
      modifierGroups: v.number(),
      availabilityRules: v.number(),
      items: v.object({ draft: v.number(), active: v.number(), archived: v.number() }),
      photos: v.number(),
    }),
    /** The sample menu load, if one was started since the last reset. */
    run: v.nullable(v.object({ size: v.picklist(SAMPLE_MENU_SIZES), finished: v.boolean(), stages: v.array(sampleMenuStageSchema) })),
  }),
  /** Active branches, by name. */
  branches: v.array(v.object({ id: v.string(), name: v.string(), hoursSet: v.boolean(), tables: v.number() })),
})

/** After a branch step: the state, and how many sample tables are still to add. */
export const sampleBranchResultSchema = v.object({ state: sampleDataStateSchema, remainingTables: v.number() })

const SAMPLE = ['Admin: sample data']
const cafePath = { slug: cafeSlugParam }

/**
 * Sample data (D94): only where the environment turns it on (else 404, before the cafe's access
 * check), for whoever holds everything loading touches: menu, branch and settings.
 */
export const adminSampleDataContract = {
  get: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/sample-data', tags: SAMPLE, summary: 'What exists, and how far a sample menu load got' })
    .input(v.object(cafePath))
    .output(sampleDataStateSchema),
  loadMenu: oc
    .route({ method: 'POST', path: '/c/{slug}/admin/sample-data/menu', tags: SAMPLE, summary: 'The next step of the sample menu' })
    .input(withPath(cafePath, loadSampleMenuSchema))
    .output(sampleDataStateSchema),
  loadBranch: oc
    .route({ method: 'POST', path: '/c/{slug}/admin/sample-data/branch', tags: SAMPLE, summary: 'Sample hours and a few tables for a branch' })
    .input(withPath(cafePath, loadSampleBranchSchema))
    .output(sampleBranchResultSchema),
  reset: oc
    .route({ method: 'POST', path: '/c/{slug}/admin/sample-data/reset', tags: SAMPLE, summary: 'Delete every menu record and upload' })
    .input(withPath(cafePath, resetSampleMenuSchema))
    .output(sampleDataStateSchema),
}
