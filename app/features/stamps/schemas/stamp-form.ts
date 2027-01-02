import * as v from 'valibot'
import type { StampCardSettings, UpdateStampCardInput } from '#shared/contracts/stamps'
import type { MenuCategory } from '#shared/contracts/menu-categories'
import { STAMP_CATEGORIES_MAX, STAMP_GOALS, STAMP_VALUE_MAX_MINOR } from '#shared/contracts/stamp-values'
import { inOrderOf, mergeFormChanges } from '~/utils/form-value'
import { fromMinor, toMinor } from '~/utils/money'

/** The Stamp card page's draft (D346). Money is dollars in the form, cents in the API. */
export const stampFormSchema = v.pipe(
  v.object({
    enabled: v.boolean(),
    goal: v.picklist(STAMP_GOALS),
    categoryIds: v.pipe(v.array(v.string()), v.maxLength(STAMP_CATEGORIES_MAX, `At most ${STAMP_CATEGORIES_MAX} categories`)),
    maxValue: v.optional(v.number()),
  }),
  v.forward(v.partialCheck([['enabled'], ['categoryIds']], f => !f.enabled || f.categoryIds.length > 0, 'Choose at least one category'), ['categoryIds']),
  v.forward(v.partialCheck([['maxValue']], f => f.maxValue !== undefined && toMinor(f.maxValue) >= 1 && toMinor(f.maxValue) <= STAMP_VALUE_MAX_MINOR, 'Enter an amount from $0.01 to $100'), ['maxValue']),
)
export type StampForm = v.InferOutput<typeof stampFormSchema>

export function toStampForm(settings: StampCardSettings): StampForm {
  return { enabled: settings.enabled, goal: settings.goal, categoryIds: [...settings.categoryIds], maxValue: fromMinor(settings.maxValueMinor) }
}

/** The save, at the version the draft is based on. */
export function toUpdateStampCardBody(form: StampForm, version: number): UpdateStampCardInput {
  return { version, enabled: form.enabled, goal: form.goal, categoryIds: form.categoryIds, maxValueMinor: toMinor(form.maxValue ?? 0) }
}

/** Someone else saved first: theirs, with only what this person changed on top (D153). */
export function mergeStampForm(base: StampForm, mine: StampForm, theirs: StampForm) {
  return mergeFormChanges({
    base,
    mine: { ...mine, categoryIds: inOrderOf(mine.categoryIds, base.categoryIds, theirs.categoryIds) },
    theirs,
    parts: [
      { label: 'On or off', keys: ['enabled'] },
      { label: 'Stamps for a free drink', keys: ['goal'] },
      { label: 'Which items give a stamp', keys: ['categoryIds'] },
      { label: 'The free drink costs up to', keys: ['maxValue'] },
    ],
  })
}

export interface StampCategory {
  id: string
  name: string
  archived: boolean
  subs: { id: string, name: string, archived: boolean }[]
}

/** The categories to choose from: active ones, and an archived one only while it's chosen, so it can be taken off. */
export function stampCategories(all: MenuCategory[], chosen: string[]): StampCategory[] {
  const shown = all.filter(category => category.status === 'active' || chosen.includes(category.id))
  const row = (category: MenuCategory) => ({ id: category.id, name: category.name, archived: category.status !== 'active' })
  const mains = all.filter(category => category.parentId === null)
  return mains.flatMap((main) => {
    const subs = shown.filter(category => category.parentId === main.id).map(row)
    return shown.includes(main) || subs.length ? [{ ...row(main), subs }] : []
  })
}

/** Ticks or unticks a category. A main one covers its sub-categories, so their own ticks go. */
export function withStampCategory(chosen: string[], category: StampCategory | StampCategory['subs'][number], on: boolean): string[] {
  const dropped = new Set([category.id, ...('subs' in category && on ? category.subs.map(sub => sub.id) : [])])
  const rest = chosen.filter(id => !dropped.has(id))
  return on ? [...rest, category.id] : rest
}
