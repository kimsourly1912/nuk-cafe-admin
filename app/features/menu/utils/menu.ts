import type { PublicMenu, PublicMenuItem } from '#shared/contracts/public-menu'

/**
 * How the customer menu reads (D93): main categories as sections (the flat tabs scroll to them),
 * their sub-categories as sub-sections (the "All categories" tree scrolls to those). A main
 * category holds sub-categories or items, never both (D44), so a section has one or the other.
 */

export interface MenuSubSection {
  id: string
  name: string
  description: string
  items: PublicMenuItem[]
}

export interface MenuSection extends MenuSubSection {
  subSections: MenuSubSection[]
  /** Items in the section and its sub-sections. */
  count: number
}

export function menuSections(menu: PublicMenu | null | undefined): MenuSection[] {
  return (menu?.categories ?? []).map((category) => {
    const subSections = category.categories.map(sub => ({ id: sub.id, name: sub.name, description: sub.description, items: sub.items }))
    return {
      id: category.id,
      name: category.name,
      description: category.description,
      items: category.items,
      subSections,
      count: category.items.length + subSections.reduce((sum, sub) => sum + sub.items.length, 0),
    }
  })
}

/** Every item on the menu, in menu order. */
export const menuItems = (sections: MenuSection[]) =>
  sections.flatMap(section => [...section.items, ...section.subSections.flatMap(sub => sub.items)])

/**
 * The listed items grouped by the category they sit in (a sub-category counts as its own group),
 * in menu order; categories with none of them are left out.
 */
export function groupItemsByCategory(sections: MenuSection[], itemIds: readonly string[]): { id: string, name: string, items: PublicMenuItem[] }[] {
  const wanted = new Set(itemIds)
  return sections
    .flatMap(section => [section, ...section.subSections])
    .map(({ id, name, items }) => ({ id, name, items: items.filter(item => wanted.has(item.id)) }))
    .filter(group => group.items.length)
}

/**
 * An item with anything to choose opens its detail to add: more than one version, or any add-on
 * group (optional ones too, so they can be picked). Everything else is added in one tap.
 */
export const hasChoices = (item: PublicMenuItem) => item.variations.length > 1 || item.modifierGroups.length > 0

/** The lowest price among what can be ordered (every version when all are sold out), and whether others cost more. */
export function priceOf(item: PublicMenuItem) {
  const orderable = item.variations.filter(v => !v.soldOut)
  const versions = orderable.length ? orderable : item.variations
  const cheapest = versions.reduce((min, v) => (v.priceMinor < min.priceMinor ? v : min))
  let from = versions.some(v => v.priceMinor !== cheapest.priceMinor)
  let requiredMinor = 0
  for (const group of item.modifierGroups) {
    if (!group.minSelect) continue
    // Choices are distinct. Sort a copy so the detail keeps the cafe's display order.
    const prices = group.modifiers.map(m => m.priceDeltaMinor).sort((a, b) => a - b)
    for (const price of prices.slice(0, group.minSelect)) requiredMinor += price
    if (prices.length > group.minSelect && prices[0] !== prices.at(-1)) from = true
  }
  // Promotions apply to the version only. The same required choices cost extra on both sides.
  return {
    minor: cheapest.priceMinor + requiredMinor,
    from,
    regularMinor: cheapest.regularPriceMinor === null ? null : cheapest.regularPriceMinor + requiredMinor,
    promotion: cheapest.promotion,
  }
}

// --- Search ---

/** Case- and accent-insensitive text for matching ("Café" matches "cafe"). */
const fold = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

export interface SearchGroup {
  /** "Coffee" or "Coffee → Hot". */
  path: string
  items: PublicMenuItem[]
}

/** Items whose name or description contains the query, grouped by where they are on the menu. */
export function searchMenu(sections: MenuSection[], query: string): SearchGroup[] {
  const needle = fold(query.trim())
  if (!needle) return []
  const matches = (item: PublicMenuItem) => fold(item.name).includes(needle) || fold(item.description).includes(needle)
  const groups: SearchGroup[] = []
  for (const section of sections) {
    const own = section.items.filter(matches)
    if (own.length) groups.push({ path: section.name, items: own })
    for (const sub of section.subSections) {
      const found = sub.items.filter(matches)
      if (found.length) groups.push({ path: `${section.name} → ${sub.name}`, items: found })
    }
  }
  return groups
}

const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('km', { granularity: 'grapheme' }) : null

/** Match the same folded text as searchMenu, but keep each displayed character intact. */
export function highlightParts(text: string, query: string): { text: string, match: boolean }[] {
  const needle = fold(query.trim())
  if (!needle) return [{ text, match: false }]
  const folded = fold(text)
  let at = folded.indexOf(needle)
  if (at === -1) return [{ text, match: false }]

  // Khmer clusters and decomposed accents can occupy fewer positions after folding.
  // On older browsers without segmentation, keep the original name if offsets change.
  if (!graphemes && folded.length !== text.length) return [{ text, match: false }]
  const parts: { text: string, match: boolean }[] = []
  let offset = 0
  for (const unit of graphemes?.segment(text) ?? text) {
    const segment = typeof unit === 'string' ? unit : unit.segment
    const end = offset + fold(segment).length
    while (at !== -1 && at + needle.length <= offset) {
      at = folded.indexOf(needle, at + needle.length)
    }
    const match = at !== -1 && at < end
    const last = parts.at(-1)
    if (last?.match === match) last.text += segment
    else parts.push({ text: segment, match })
    offset = end
  }
  return parts
}
