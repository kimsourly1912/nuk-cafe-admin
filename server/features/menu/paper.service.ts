import type { PaperMenu } from '#shared/contracts/menu-designs'
import type { Db } from '#server/utils/batch'
import { loadCatalog } from './catalog.service'
import * as repo from './paper.repository'
import { paperMenuOf } from './paper.rules'

/**
 * The menu as paper shows it (Menu Studio, D345): every published item in an active category at its
 * normal price. Nothing about a branch, the time of day, a promotion or a sold-out day is asked:
 * a printed page outlives all of them.
 */
export async function getPaperMenu(db: Db, tenantId: string): Promise<PaperMenu> {
  return paperMenuOf(await loadCatalog(db, tenantId))
}

/** Which of `ids` are items and categories of this cafe, in any state (a draft or archived one comes back). */
export async function menuIdsOfCafe(db: Db, tenantId: string, ids: readonly string[]): Promise<{ items: Set<string>, categories: Set<string> }> {
  const [items, categories] = await db.batch([repo.itemsAmong(db, tenantId, ids), repo.categoriesAmong(db, tenantId, ids)])
  return { items: new Set(items.map(row => row.id)), categories: new Set(categories.map(row => row.id)) }
}
