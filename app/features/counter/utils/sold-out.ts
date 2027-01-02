import type { SoldOutList } from '#shared/contracts/menu-sold-out'
import type { PublicMenu, PublicMenuCategory } from '#shared/contracts/public-menu'
import { foldText } from '~/utils/text'

/**
 * The counter's Sold out page (step 6.3c, D105): one row per version of every item the branch's
 * menu lists now ("Iced Latte · Large"), in the menu's order, with its top-level category and, when
 * switched off, since when and by whom. Pure, unit-tested.
 */

export interface SoldOutRow {
  variationId: string
  itemId: string
  itemName: string
  /** "Large, Iced"; `''` for an item without versions. */
  label: string
  /** The top-level category, for the page's sections. */
  categoryId: string
  categoryName: string
  soldOut: boolean
  /** When switched off, and by whom (a first name), from the sold-out list. */
  since: string | null
  by: string | null
}

/** "Iced Latte · Large", or just the name. */
export const rowName = (row: Pick<SoldOutRow, 'itemName' | 'label'>) => (row.label ? `${row.itemName} · ${row.label}` : row.itemName)

/**
 * Sold out or not comes from the sold-out list once it's loaded (it's what the switch writes, so the
 * badge and "Since … by" never disagree), from the menu's flag until then.
 */
export function soldOutRows(menu: PublicMenu, list: SoldOutList | null): SoldOutRow[] {
  const switchedOff = new Map((list?.variations ?? []).map(v => [v.variationId, v]))
  const rows: SoldOutRow[] = []
  const walk = (category: PublicMenuCategory, top: PublicMenuCategory) => {
    for (const item of category.items) {
      for (const variation of item.variations) {
        const off = switchedOff.get(variation.id)
        rows.push({
          variationId: variation.id,
          itemId: item.id,
          itemName: item.name,
          label: variation.label,
          categoryId: top.id,
          categoryName: top.name,
          soldOut: list ? Boolean(off) : variation.soldOut,
          since: off?.updatedAt ?? null,
          by: off?.updatedByName?.trim() || null,
        })
      }
    }
    for (const sub of category.categories) walk(sub, top)
  }
  for (const category of menu.categories) walk(category, category)
  return rows
}

export interface SoldOutSections {
  /** What is sold out now, by name, whatever its category. */
  now: SoldOutRow[]
  /** The rest, under the menu's top-level categories. */
  categories: { id: string, name: string, groups: SoldOutGroup[] }[]
}

/**
 * The page's order (D344): what is sold out first, then the categories. `switched`: the rows switched
 * on this visit, with where each stood before; they stay there, so nothing moves under the finger and
 * a slip can be undone where it happened.
 */
export function soldOutSections(rows: SoldOutRow[], options: { search: string, switched: ReadonlyMap<string, boolean> }): SoldOutSections {
  const q = foldText(options.search).trim()
  const found = rows.filter(row => !q || foldText(rowName(row)).includes(q))
  const isFirst = (row: SoldOutRow) => options.switched.get(row.variationId) ?? row.soldOut
  const categories = new Map<string, { id: string, name: string, rows: SoldOutRow[] }>()
  for (const row of found) {
    if (isFirst(row)) continue
    const category = categories.get(row.categoryId) ?? { id: row.categoryId, name: row.categoryName, rows: [] }
    category.rows.push(row)
    categories.set(row.categoryId, category)
  }
  return {
    now: found.filter(isFirst),
    categories: [...categories.values()].map(({ id, name, rows: inside }) => ({ id, name, groups: groupSoldOutRows(inside, rows) })),
  }
}

/** An item's rows as shown: its versions together under the item's name. */
export interface SoldOutGroup {
  itemId: string
  itemName: string
  categoryName: string
  rows: SoldOutRow[]
  /** Every version of the item, also the ones the filters hide: what its badge counts. */
  versions: SoldOutRow[]
  /** An item without versions: one row, no heading of its own. */
  single: boolean
}

/**
 * Groups the rows shown by item; `all` are the menu's, unfiltered. Versions of an item are next to
 * each other (the menu's order), also after filtering.
 */
export function groupSoldOutRows(rows: SoldOutRow[], all: SoldOutRow[]): SoldOutGroup[] {
  const groups: SoldOutGroup[] = []
  for (const row of rows) {
    const last = groups.at(-1)
    if (last?.itemId === row.itemId) last.rows.push(row)
    else groups.push({ itemId: row.itemId, itemName: row.itemName, categoryName: row.categoryName, rows: [row], versions: all.filter(other => other.itemId === row.itemId), single: false })
  }
  for (const group of groups) group.single = group.rows.length === 1 && !group.rows[0]!.label
  return groups
}
