import type { PublicMenu, PublicMenuQuery } from '#shared/contracts/public-menu'
import type { Db } from '#server/utils/batch'
import { toIso } from '#server/utils/time'
import { localDate } from '#server/utils/weekly-windows'
import { getShopBranch } from '#server/features/branches'
import type { ShopBranch } from '#server/features/branches'
import { imageSets } from '#server/features/media'
import type { RuleForCheck } from './availability.rules'
import { localTime } from './availability.rules'
import * as repo from './catalog.repository'
import type { Catalog } from './catalog.rules'
import { groupOnItem, isEverOnMenu, menuAt } from './catalog.rules'
import { listSoldOutIds } from './soldout.repository'
import { applyPromotions } from './promotions.rules'
import { runningAt } from './promotions.service'

/**
 * The customer menu (docs/server/data-model.md → Menu, D65): the catalog (what could be sold,
 * independent of time and branch) narrowed to one branch at one moment. The twelve base reads
 * share one fresh database snapshot (D169); quotes and placement select only their cart items.
 */

const groupBy = <T, K>(rows: T[], key: (row: T) => K) => {
  const map = new Map<K, T[]>()
  for (const row of rows) {
    const group = key(row)
    const bucket = map.get(group)
    if (bucket) bucket.push(row)
    else map.set(group, [row])
  }
  return map
}

/** Active categories and sellable items of this cafe; an internal cart selection narrows item relations. */
export async function loadCatalog(db: Db, tenantId: string, itemIds?: readonly string[]): Promise<Catalog> {
  const [categories, categoryLinks, items, itemLinks, variations, itemSets, values, itemGroups, modifiers, ownPrices, rules, windows] = await repo.catalogRows(db, tenantId, itemIds)
  const images = await imageSets(db, tenantId, items.flatMap(i => i.imageAssetId ? [i.imageAssetId] : []))

  const categoryRules = groupBy(categoryLinks, l => l.categoryId)
  const itemRules = groupBy(itemLinks, l => l.itemId)
  const variationsOf = groupBy(variations, v => v.itemId)
  const setsOf = groupBy(itemSets, s => s.itemId)
  const valuesOf = groupBy(values, v => v.setId)
  const valueNames = new Map(values.map(v => [v.id, v.name]))
  const valueSet = new Map(values.map(v => [v.id, v.setId]))
  const groupsOf = groupBy(itemGroups, g => g.itemId)
  const modifiersOf = groupBy(modifiers, m => m.groupId)
  const pricesOf = new Map([...groupBy(ownPrices, p => p.itemId)].map(([itemId, list]) => [itemId, new Map(list.map(p => [p.modifierId, p.priceDeltaMinor]))]))
  const windowsOf = groupBy(windows, w => w.ruleId)

  // Only categories whose parent is active too (an active sub-category always has one; kept safe).
  const active = new Set(categories.filter(c => c.parentId === null).map(c => c.id))
  const shown = categories.filter(c => c.parentId === null || active.has(c.parentId))
  const shownIds = new Set(shown.map(c => c.id))

  return {
    categories: shown.map(c => ({ ...c, ruleIds: (categoryRules.get(c.id) ?? []).map(l => l.ruleId) })),
    items: items.filter(item => shownIds.has(item.categoryId)).flatMap((item) => {
      const sets = setsOf.get(item.id) ?? []
      const setOrder = new Map(sets.map((s, i) => [s.setId, i]))
      const own = pricesOf.get(item.id) ?? new Map<string, number>()
      const sellable = (variationsOf.get(item.id) ?? []).map((v) => {
        const valueIds = (v.combinationKey ? v.combinationKey.split(',') : [])
          .sort((a, b) => (setOrder.get(valueSet.get(a) ?? '') ?? 0) - (setOrder.get(valueSet.get(b) ?? '') ?? 0))
        return { id: v.id, valueIds, label: valueIds.map(id => valueNames.get(id) ?? '').join(', '), priceMinor: v.priceMinor }
      })
      if (!sellable.length) return []
      return [{
        id: item.id,
        categoryId: item.categoryId,
        name: item.name,
        description: item.description,
        image: item.imageAssetId ? images.get(item.imageAssetId) ?? null : null,
        ruleIds: (itemRules.get(item.id) ?? []).map(l => l.ruleId),
        optionSets: sets.map(s => ({ id: s.setId, name: s.name, values: (valuesOf.get(s.setId) ?? []).map(v => ({ id: v.id, name: v.name })) })),
        variations: sellable,
        modifierGroups: (groupsOf.get(item.id) ?? []).flatMap((g) => {
          const group = groupOnItem(
            { id: g.groupId, name: g.name, minSelect: g.rulesOverridden ? g.ownMin ?? 0 : g.groupMin, maxSelect: g.rulesOverridden ? g.ownMax : g.groupMax },
            (modifiersOf.get(g.groupId) ?? []).map(m => ({ id: m.id, name: m.name, priceDeltaMinor: own.get(m.id) ?? m.priceDeltaMinor, isDefault: m.isDefault })),
          )
          return group ? [group] : []
        }),
      }]
    }),
    rules: Object.fromEntries(rules.map((r): [string, RuleForCheck] => [r.id, { status: r.status, windows: (windowsOf.get(r.id) ?? []).map(({ ruleId: _, ...w }) => w) }])),
  }
}

/**
 * Whether this cafe's customers can see any item, at some time of the week: a menu sold only in the
 * morning still counts at night. Sold-out items count too, as the menu shows them.
 */
export async function hasItemOnMenu(db: Db, tenantId: string): Promise<boolean> {
  return isEverOnMenu(await loadCatalog(db, tenantId))
}

/**
 * What the tenant's branch sells at `now`: available items (in the branch's time zone), their versions marked
 * sold out or not there, and whether the branch is open. Without `branchId`, the customers'
 * default branch (D315). Unknown and archived branches are 404, and so is no branch at all. `itemIds` is internal
 * checkout/placement selection, never a browser query parameter; dynamic checks remain current.
 */
export async function getPublicMenu(db: Db, tenantId: string, query: PublicMenuQuery, now = new Date(), itemIds?: readonly string[]): Promise<PublicMenu> {
  return (await getOrderMenu(db, tenantId, query, now, itemIds)).menu
}

/**
 * The same menu with the plan that decided whether the branch takes orders or what a promotion takes off,
 * for the order's own batch (D328); absent when no plan could change either. One plan decides both.
 */
export async function getOrderMenu(db: Db, tenantId: string, query: PublicMenuQuery, now = new Date(), itemIds?: readonly string[]): Promise<{ menu: PublicMenu, plan: ShopBranch['plan'] }> {
  const { branch, plan: branchPlan } = await getShopBranch(db, tenantId, query.branchId, now)
  const [catalog, soldOut, { promotions, plan }] = await Promise.all([
    loadCatalog(db, tenantId, itemIds),
    listSoldOutIds(db, tenantId, branch.id),
    runningAt(db, tenantId, branch.id, localDate(now, branch.timezone), now, branchPlan),
  ])
  // Prices after the promotions running at this branch today (M1, D163): the bigger discount wins.
  const priced = applyPromotions(menuAt(catalog, localTime(now, branch.timezone), soldOut), promotions)
  return {
    menu: {
      branch,
      currency: 'USD',
      at: toIso(now),
      categories: priced.categories,
      promotions: priced.promotions,
    },
    plan,
  }
}
