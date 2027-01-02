import type { MenuDesignContent } from '#shared/contracts/menu-designs'

export interface MenuIdInDesign {
  kind: 'item' | 'category'
  id: string
  /** The request field it came from, for the refusal. */
  path: string
}

/** Every menu record a design names, with where. */
export function menuIdsIn(design: MenuDesignContent): MenuIdInDesign[] {
  return design.things.flatMap((thing, index): MenuIdInDesign[] => {
    const at = `design.things.${index}`
    if (thing.type === 'photo') return [{ kind: 'item', id: thing.itemId, path: `${at}.itemId` }]
    if (thing.type !== 'menu') return []
    return [
      { kind: 'category', id: thing.categoryId, path: `${at}.categoryId` },
      ...thing.itemIds.map((id, i) => ({ kind: 'item' as const, id, path: `${at}.itemIds.${i}` })),
      ...thing.bestItemIds.map((id, i) => ({ kind: 'item' as const, id, path: `${at}.bestItemIds.${i}` })),
    ]
  })
}
