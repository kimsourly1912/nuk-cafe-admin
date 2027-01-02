import { describe, expect, it } from 'vitest'
import type { SoldOutList } from '#shared/contracts/menu-sold-out'
import type { PublicMenu, PublicMenuItem } from '#shared/contracts/public-menu'
import { groupSoldOutRows, rowName, soldOutRows, soldOutSections } from '../utils/sold-out'

const item = (id: string, name: string, versions: [string, string, boolean][]): PublicMenuItem => ({
  id, name, description: '', imageUrl: null, image: null, optionSets: [], modifierGroups: [],
  variations: versions.map(([vid, label, soldOut]) => ({ id: vid, valueIds: [], label, priceMinor: 300, soldOut, regularPriceMinor: null, promotion: null })),
  soldOut: versions.every(v => v[2]),
  promotion: null,
})

const menu: PublicMenu = {
  branch: { id: 'b', name: 'Riverside', address: null, phone: null, timezone: 'Asia/Phnom_Penh', openNow: true, closesInMinutes: 600, nextOpening: null, pausedUntil: null },
  currency: 'USD',
  at: '2026-09-30T03:00:00.000Z',
  promotions: [],
  categories: [
    { id: 'coffee', name: 'Coffee', description: '', items: [], categories: [
      { id: 'iced', name: 'Iced', description: '', categories: [], items: [item('latte', 'Iced Latte', [['v1', 'Small', false], ['v2', 'Large', true]])] },
    ] },
    { id: 'bakery', name: 'Bakery', description: '', categories: [], items: [item('bread', 'Banana Bread', [['v3', '', false]])] },
  ],
}
const list: SoldOutList = { branchId: 'b', variations: [{ variationId: 'v2', itemId: 'latte', itemName: 'Iced Latte', label: 'Large', updatedAt: '2026-09-30T03:15:00.000Z', updatedBy: 'u1', updatedByName: 'Sophea Keo' }] }

describe('the Sold out page\'s rows (D105)', () => {
  it('one row per version, under its top-level category, with who switched it off and when', () => {
    const rows = soldOutRows(menu, list)
    expect(rows.map(r => [rowName(r), r.categoryName, r.soldOut, r.by])).toEqual([
      ['Iced Latte · Small', 'Coffee', false, null],
      ['Iced Latte · Large', 'Coffee', true, 'Sophea Keo'],
      ['Banana Bread', 'Bakery', false, null],
    ])
    expect(rows[1]!.since).toBe('2026-09-30T03:15:00.000Z')
  })

  it('shows what is sold out first, then the categories; the search is over both', () => {
    const rows = soldOutRows(menu, list)
    const sections = (search = '', switched = new Map<string, boolean>()) => {
      const { now, categories } = soldOutSections(rows, { search, switched })
      return { now: now.map(rowName), categories: categories.map(c => [c.name, c.groups.flatMap(g => g.rows.map(rowName))]) }
    }
    expect(sections()).toEqual({ now: ['Iced Latte · Large'], categories: [['Coffee', ['Iced Latte · Small']], ['Bakery', ['Banana Bread']]] })
    expect(sections('lar\u200Bge')).toEqual({ now: ['Iced Latte · Large'], categories: [] })
    expect(sections('bread')).toEqual({ now: [], categories: [['Bakery', ['Banana Bread']]] })
  })

  it('a row switched on this visit stays where it stood', () => {
    const rows = soldOutRows(menu, { ...list, variations: [{ ...list.variations[0]!, variationId: 'v3' }] })
    const { now, categories } = soldOutSections(rows, { search: '', switched: new Map([['v2', true], ['v3', false]]) })
    expect(now.map(r => [rowName(r), r.soldOut])).toEqual([['Iced Latte · Large', false]])
    expect(categories.at(-1)!.groups[0]!.rows.map(r => [rowName(r), r.soldOut])).toEqual([['Banana Bread', true]])
  })

  it('takes sold out from the list once loaded, the menu\'s flag until then', () => {
    const stale = { ...list, variations: [] }
    expect(soldOutRows(menu, stale).map(r => r.soldOut)).toEqual([false, false, false])
    expect(soldOutRows(menu, null).map(r => r.soldOut)).toEqual([false, true, false])
  })
})

describe('the rows grouped by item', () => {
  const rows = soldOutRows(menu, list)
  const summary = (shown: typeof rows) => groupSoldOutRows(shown, rows).map(g => [g.itemName, g.rows.map(r => r.label), g.single])

  it('versions of an item together under its name; an item without versions is a single row', () => {
    expect(summary(rows)).toEqual([['Iced Latte', ['Small', 'Large'], false], ['Banana Bread', [''], true]])
  })

  it('groups what is shown: filtered rows only, and an item with one version left keeps its heading', () => {
    const shown = rows.filter(row => row.soldOut)
    expect(summary(shown)).toEqual([['Iced Latte', ['Large'], false]])
  })

  it('a group knows all of the item\'s versions, also those the filters hide', () => {
    const shown = rows.filter(row => row.soldOut)
    expect(groupSoldOutRows(shown, rows).map(g => g.versions.map(v => [v.label, v.soldOut]))).toEqual([[['Small', false], ['Large', true]]])
  })

  it('two items with the same name stay apart', () => {
    const twin = rows.map(r => (r.variationId === 'v3' ? { ...r, itemId: 'other', itemName: 'Iced Latte' } : r))
    expect(groupSoldOutRows(twin, twin).map(g => g.itemId)).toEqual(['latte', 'other'])
  })
})
