import type { Db } from '#server/utils/batch'
import { inJsonArray, inTenant } from '#server/utils/query'
import { menuCategories, menuItems } from './menu.schema'

export function itemsAmong(db: Db, tenantId: string, ids: readonly string[]) {
  return db.select({ id: menuItems.id }).from(menuItems).where(inTenant(menuItems, tenantId, inJsonArray(menuItems.id, ids)))
}

export function categoriesAmong(db: Db, tenantId: string, ids: readonly string[]) {
  return db.select({ id: menuCategories.id }).from(menuCategories).where(inTenant(menuCategories, tenantId, inJsonArray(menuCategories.id, ids)))
}
