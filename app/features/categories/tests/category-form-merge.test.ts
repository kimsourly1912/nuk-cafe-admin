import { describe, expect, it } from 'vitest'
import type { MenuCategory } from '#shared/contracts/menu-categories'
import { mergeCategoryForm, toCategoryForm } from '../schemas/category-form'

const rule = (id: string) => ({ id, name: id, status: 'active' as const })
const FOOD: MenuCategory = { id: 'food', parentId: null, name: 'Food', description: '', status: 'active', sortOrder: 1, childCount: 0, itemCount: 0, availabilityRules: [rule('a'), rule('b')], version: 1, createdAt: '', updatedAt: '', deleteBlocker: null }

describe('a category someone else saved while its form was open', () => {
  it('keeps this admin\'s changes, and takes a rule the other person added', () => {
    const { merged, overlap } = mergeCategoryForm(FOOD, { ...toCategoryForm(FOOD), name: 'Meals' }, { ...FOOD, version: 2, availabilityRules: [rule('a'), rule('b'), rule('c')] })
    expect(merged).toEqual({ name: 'Meals', description: '', parentId: undefined, availabilityRuleIds: ['a', 'b', 'c'] })
    expect(overlap).toEqual([])
  })

  it('names what both changed; the same rules in another order are no change', () => {
    const mine = { ...toCategoryForm(FOOD), description: 'Mine', availabilityRuleIds: ['b', 'a'] }
    const { merged, overlap } = mergeCategoryForm(FOOD, mine, { ...FOOD, description: 'Theirs', availabilityRules: [rule('a')] })
    expect(merged).toMatchObject({ description: 'Mine', availabilityRuleIds: ['a'] })
    expect(overlap).toEqual(['Description'])
  })

  it('stays top-level when it got subcategories meanwhile, whatever parent was chosen here', () => {
    expect(mergeCategoryForm(FOOD, { ...toCategoryForm(FOOD), parentId: 'drinks' }, { ...FOOD, childCount: 1 }).merged.parentId).toBeUndefined()
    expect(mergeCategoryForm(FOOD, { ...toCategoryForm(FOOD), parentId: 'drinks' }, FOOD).merged.parentId).toBe('drinks')
  })
})
