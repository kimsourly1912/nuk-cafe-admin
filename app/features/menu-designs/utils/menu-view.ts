import type { DesignThing, MenuDesignContent, MenuThing, PaperCategory, PaperItem, PaperMenu } from '#shared/contracts/menu-designs'
import { formatMinor } from '~/utils/money'

/**
 * What a design shows of the cafe's menu (D345): the design names items by id only, and their names,
 * prices and photos are looked up here each time it is drawn. What left the menu is skipped.
 */

export interface PaperIndex {
  categories: Map<string, PaperCategory>
  items: Map<string, PaperItem>
}

export function indexMenu(menu: PaperMenu): PaperIndex {
  return {
    categories: new Map(menu.categories.map(category => [category.id, category])),
    items: new Map(menu.categories.flatMap(category => category.items.map(item => [item.id, item]))),
  }
}

export interface MenuRow {
  id: string
  name: string
  best: boolean
  photo: string | null
  /** Under the headings, one for each (`''`: not sold so); or the item's own, each with its name. */
  prices: string[]
}

export interface MenuView {
  title: string
  rows: MenuRow[]
  /** The sizes' names, when the items share them: one column of prices each. */
  headings: string[]
  /** The price columns' width, in `em`. */
  priceWidth: number
}

/** More sizes than this don't fit beside a name: each item then lists its own. */
const MAX_HEADINGS = 3

/** The sizes' names that every item with several prices shares, in a list. */
function sharedHeadings(items: readonly PaperItem[]): string[] {
  const several = items.filter(item => item.prices.length > 1)
  const first = several[0]?.prices.map(price => price.label)
  if (!first || first.length > MAX_HEADINGS) return []
  return several.every(item => item.prices.length === first.length && item.prices.every((price, i) => price.label === first[i])) ? first : []
}

function pricesOf(item: PaperItem, headings: readonly string[], showSizes: boolean): string[] {
  const only = item.prices.length === 1
  if (!showSizes) {
    const lowest = formatMinor(Math.min(...item.prices.map(price => price.priceMinor)))
    return [only ? lowest : `from ${lowest}`]
  }
  if (headings.length) return headings.map((_, i) => (item.prices[i] ? formatMinor(item.prices[i].priceMinor) : ''))
  return item.prices.map(price => (only ? '' : `${price.label} `) + formatMinor(price.priceMinor))
}

export function menuView(block: MenuThing, index: PaperIndex): MenuView {
  const items = block.itemIds.flatMap(id => index.items.get(id) ?? [])
  const headings = block.layout === 'list' && block.showSizes ? sharedHeadings(items) : []
  const best = new Set(block.bestItemIds)
  const rows = items.map(item => ({
    id: item.id,
    name: item.name,
    best: best.has(item.id),
    photo: block.showPhotos ? item.image?.card ?? null : null,
    prices: pricesOf(item, headings, block.showSizes),
  }))
  const longest = Math.max(0, ...headings.map(heading => heading.length * 0.6), ...rows.flatMap(row => row.prices.map(price => price.length * 0.62)))
  return { title: index.categories.get(block.categoryId)?.name ?? '', rows, headings, priceWidth: Math.round((longest + 0.6) * 100) / 100 }
}

/** How many things the design names that the menu no longer has: they are left out of the page. */
export function missingFromMenu(design: MenuDesignContent, index: PaperIndex): number {
  const missing = new Set<string>()
  for (const thing of design.things) {
    const itemIds = thing.type === 'menu' ? thing.itemIds : thing.type === 'photo' ? [thing.itemId] : []
    for (const id of itemIds) if (!index.items.has(id)) missing.add(id)
  }
  return missing.size
}

/** The design without them, and without the blocks and photos that only held them. */
export function withoutMissing(design: MenuDesignContent, index: PaperIndex): MenuDesignContent {
  return {
    ...design,
    untouched: false,
    things: design.things.flatMap((thing): DesignThing[] => {
      if (thing.type === 'photo') return index.items.has(thing.itemId) ? [thing] : []
      if (thing.type !== 'menu') return [thing]
      const itemIds = thing.itemIds.filter(id => index.items.has(id))
      if (itemIds.length === thing.itemIds.length) return [thing]
      return itemIds.length ? [{ ...thing, itemIds, bestItemIds: thing.bestItemIds.filter(id => index.items.has(id)) }] : []
    }),
  }
}

/** The menu's items that no block of the design shows. */
export function notOnPage(design: MenuDesignContent, menu: PaperMenu): number {
  const shown = new Set(design.things.flatMap(thing => (thing.type === 'menu' ? thing.itemIds : [])))
  return menu.categories.reduce((count, category) => count + category.items.filter(item => !shown.has(item.id)).length, 0)
}

/** A thing's name, for the Layers panel and the buttons' labels. */
export function thingName(thing: MenuDesignContent['things'][number], index: PaperIndex): string {
  switch (thing.type) {
    case 'text': return thing.text.trim().replace(/\s+/g, ' ').slice(0, 60) || 'Empty text'
    case 'qr': return 'QR code'
    case 'sticker': return STICKER_LABELS[thing.sticker]
    case 'photo': return `Photo of ${index.items.get(thing.itemId)?.name ?? 'an item no longer on the menu'}`
    case 'shape': return thing.shape === 'circle' ? 'Circle' : thing.h < 1 ? 'Line' : thing.fill === 'none' ? 'Frame' : 'Box'
    case 'menu': return (thing.showTitle || thing.itemIds.length !== 1
      ? index.categories.get(thing.categoryId)?.name
      : index.items.get(thing.itemIds[0]!)?.name) ?? 'No longer on the menu'
  }
}

export const STICKER_LABELS = {
  'new': 'New',
  'best-seller': 'Best seller',
  'try-me': 'Try me',
  'latte': 'Latte',
  'iced-coffee': 'Iced coffee',
  'matcha': 'Matcha',
  'frappe': 'Frappé',
  'croissant': 'Croissant',
  'percent-off': '20% off',
  'cup': 'Coffee cup',
  'iced': 'Iced drink',
} as const
