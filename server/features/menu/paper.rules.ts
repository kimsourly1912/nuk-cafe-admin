import type { PaperItem, PaperMenu } from '#shared/contracts/menu-designs'
import type { Catalog, CatalogItem } from './catalog.rules'

/**
 * An item's prices for paper: only the choices that change the price stay. A latte sold hot and
 * iced in two sizes at one price each reads "Small $2.50, Large $3.00", not four lines.
 */
export function paperPrices(item: Pick<CatalogItem, 'optionSets' | 'variations'>): PaperItem['prices'] {
  const names = new Map(item.optionSets.flatMap(set => set.values.map(value => [value.id, value.name])))
  let choices = item.optionSets.map((_, index) => index)
  const keyOf = (valueIds: string[], by: number[]) => by.map(index => valueIds[index] ?? '').join()
  const onePriceEach = (by: number[]) => {
    const prices = new Map<string, number>()
    return item.variations.every((v) => {
      const key = keyOf(v.valueIds, by)
      const known = prices.get(key)
      prices.set(key, v.priceMinor)
      return known === undefined || known === v.priceMinor
    })
  }
  // From the last set: the first one (usually the size) is the one people look for.
  for (const index of choices.toReversed()) {
    const without = choices.filter(other => other !== index)
    if (onePriceEach(without)) choices = without
  }
  const seen = new Set<string>()
  return item.variations.flatMap((v) => {
    const key = keyOf(v.valueIds, choices)
    if (seen.has(key)) return []
    seen.add(key)
    return [{ label: choices.flatMap(index => names.get(v.valueIds[index] ?? '') ?? []).join(', '), priceMinor: v.priceMinor }]
  })
}

/** Every category with items, in the menu's order; a sub-category stands on its own. */
export function paperMenuOf(catalog: Catalog): PaperMenu {
  const top = catalog.categories.filter(category => category.parentId === null)
  return {
    categories: top.flatMap(parent => [parent, ...catalog.categories.filter(category => category.parentId === parent.id)]).flatMap((category) => {
      const items = catalog.items.filter(item => item.categoryId === category.id)
      if (!items.length) return []
      return [{ id: category.id, name: category.name, items: items.map(item => ({ id: item.id, name: item.name, image: item.image, prices: paperPrices(item) })) }]
    }),
  }
}
