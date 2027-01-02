import * as v from 'valibot'
import { describe, expect, it } from 'vitest'
import type { MenuCategory } from '#shared/contracts/menu-categories'
import { mergeStampForm, stampCategories, stampFormSchema, toStampForm, toUpdateStampCardBody, withStampCategory } from '../schemas/stamp-form'
import type { StampForm } from '../schemas/stamp-form'
import { stampView } from '../utils/stamp-view'

const card = (stamps: number, freeDrinks = 0, goal: 8 | 10 | 12 = 10) => ({ goal, maxValueMinor: 350, stamps, freeDrinks })

describe('what the card draws (D348)', () => {
  it('the stamps collected and what is left; a free drink waiting is the full green card', () => {
    expect(stampView(card(0))).toEqual({ ready: false, filled: 0, fresh: 0, left: 10 })
    expect(stampView(card(6))).toEqual({ ready: false, filled: 6, fresh: 0, left: 4 })
    expect(stampView(card(2, 1))).toEqual({ ready: true, filled: 10, fresh: 0, left: 8 })
  })

  it('under the order that gave them, the new stamps are the last ones of the card they went on', () => {
    expect(stampView(card(6), 1)).toMatchObject({ ready: false, filled: 6, fresh: 1 })
    // 9 + 3: the tenth filled the card, two are on the next one.
    expect(stampView(card(2, 1), 3)).toMatchObject({ ready: true, filled: 10, fresh: 1 })
    // 7 + 3, full exactly.
    expect(stampView(card(0, 1), 3)).toMatchObject({ ready: true, filled: 10, fresh: 3 })
    // A free drink from before, and two stamps on the next card.
    expect(stampView(card(4, 1), 2)).toMatchObject({ ready: false, filled: 4, fresh: 2 })
    // One order that filled more than a card.
    expect(stampView(card(1, 1), 11)).toMatchObject({ ready: true, filled: 10, fresh: 10 })
  })
})

describe('the owner\'s form', () => {
  const form = (over: Partial<StampForm> = {}): StampForm => ({ enabled: true, goal: 10, categoryIds: ['coffee'], maxValue: 3.5, ...over })
  const issues = (input: StampForm) => v.safeParse(stampFormSchema, input).issues?.map(issue => v.getDotPath(issue)) ?? []

  it('needs a category only while it is on, and a value from $0.01 to $100', () => {
    expect(issues(form())).toEqual([])
    expect(issues(form({ categoryIds: [] }))).toEqual(['categoryIds'])
    expect(issues(form({ enabled: false, categoryIds: [] }))).toEqual([])
    for (const maxValue of [undefined, 0, 100.01]) expect(issues(form({ maxValue }))).toEqual(['maxValue'])
  })

  it('dollars in the form, cents in the API', () => {
    const settings = { version: 2, enabled: true, goal: 12 as const, categoryIds: ['tea'], maxValueMinor: 275, totals: { customers: 0, freeDrinksWaiting: 0, freeDrinksUsed: 0 } }
    expect(toStampForm(settings).maxValue).toBe(2.75)
    expect(toUpdateStampCardBody(toStampForm(settings), 2)).toEqual({ version: 2, enabled: true, goal: 12, categoryIds: ['tea'], maxValueMinor: 275 })
  })

  it('someone else\'s save keeps only what this person changed', () => {
    const { merged, overlap } = mergeStampForm(form(), form({ maxValue: 4 }), form({ goal: 12, maxValue: 3 }))
    expect(merged).toMatchObject({ goal: 12, maxValue: 4 })
    expect(overlap).toEqual(['The free drink costs up to'])
  })

  it('a main category takes the place of its own; an archived one shows only while chosen', () => {
    const category = (id: string, parentId: string | null, status: MenuCategory['status'] = 'active') => ({ id, name: id, parentId, status }) as MenuCategory
    const all = [category('coffee', null), category('iced', 'coffee'), category('old', null, 'archived')]
    const [coffee] = stampCategories(all, [])
    expect(stampCategories(all, []).map(main => main.id)).toEqual(['coffee'])
    expect(stampCategories(all, ['old']).map(main => main.id)).toEqual(['coffee', 'old'])
    expect(withStampCategory(['iced', 'tea'], coffee!, true)).toEqual(['tea', 'coffee'])
    expect(withStampCategory(['tea', 'coffee'], coffee!, false)).toEqual(['tea'])
    expect(withStampCategory(['tea'], coffee!.subs[0]!, true)).toEqual(['tea', 'iced'])
  })
})
