import type { MenuCategory, ReorderCategoriesInput } from '#shared/contracts/menu-categories'
import { mergeOrder } from '~/utils/merge-order'
import { foldText } from '~/utils/text'
import { bySortOrder } from './category-sort'

/**
 * Categories as the tree they are: main categories with their sub-categories
 * (docs/plans/list-ui-refresh.md, D37; the new API: D55).
 */
export interface CategoryGroup {
  main: MenuCategory
  subs: MenuCategory[]
  /** The main is shown only as the context of matching sub-categories (it doesn't match itself). */
  contextOnly?: boolean
}

export interface CategoryTree {
  groups: CategoryGroup[]
  /** Sub-categories whose main category isn't in the list. */
  orphans: MenuCategory[]
}

const isSub = (c: MenuCategory) => c.parentId !== null

/** Mains in their sort order, each with its subs in theirs. */
export function buildTree(categories: MenuCategory[]): CategoryTree {
  const mains = bySortOrder(categories.filter(c => !isSub(c)))
  const mainIds = new Set(mains.map(m => m.id))
  const subs = bySortOrder(categories.filter(isSub))
  return {
    groups: mains.map(main => ({ main, subs: subs.filter(s => s.parentId === main.id) })),
    orphans: subs.filter(s => !mainIds.has(s.parentId!)),
  }
}

export interface TreeFilters {
  search?: string
  status?: string
}

function matches(category: MenuCategory, { search, status }: TreeFilters) {
  const text = foldText(search ?? '').trim()
  // The name or the description (D72): "latte" finds the category described "Lattes and flat whites".
  if (text && !foldText(category.name).includes(text) && !foldText(category.description).includes(text)) return false
  // Only a real status narrows; "all" (`ANY`) or none doesn't.
  if ((status === 'active' || status === 'archived') && category.status !== status) return false
  return true
}

/**
 * The tree narrowed by search and status. A main that matches keeps its matching subs; a main
 * that doesn't match is still shown, marked `contextOnly`, when some of its subs match, so a sub
 * is never shown without its parent.
 */
export function filterTree(tree: CategoryTree, filters: TreeFilters): CategoryTree {
  const groups = tree.groups.flatMap((group) => {
    const subs = group.subs.filter(s => matches(s, filters))
    if (matches(group.main, filters)) return [{ main: group.main, subs }]
    return subs.length ? [{ main: group.main, subs, contextOnly: true }] : []
  })
  return { groups, orphans: tree.orphans.filter(s => matches(s, filters)) }
}

/** How many categories each status has under the current search (for the status tabs). */
export function countStatuses(categories: MenuCategory[], search?: string) {
  const found = categories.filter(c => matches(c, { search }))
  const active = found.filter(c => c.status === 'active').length
  const archived = found.filter(c => c.status === 'archived').length
  return { active, archived, all: active + archived }
}

/**
 * An order of the tree's **active** categories: mains, and the subs of each main (by main id).
 * Sub-categories are numbered per main category (D37); archived ones have no place in the order.
 */
export interface TreeOrder {
  mains: string[]
  subs: Record<string, string[]>
}

export function orderOf(tree: CategoryTree): TreeOrder {
  const active = (list: MenuCategory[]) => list.filter(c => c.status === 'active').map(c => c.id)
  const mains = tree.groups.filter(g => g.main.status === 'active')
  return {
    mains: mains.map(g => g.main.id),
    subs: Object.fromEntries(mains.map(g => [g.main.id, active(g.subs)])),
  }
}

const same = (a: string[] = [], b: string[] = []) => a.length === b.length && a.every((id, i) => id === b[i])

/** The top level's key in `MovedLists`; any other key is the main category whose subs were moved. */
export const MAINS = 'mains'

/**
 * The lists this person moved something in, and only those, in their new order. Each category has
 * the version it had when the move started.
 */
export type MovedLists = Record<string, { id: string, version: number }[]>

const listIn = (order: TreeOrder, key: string) => (key === MAINS ? order.mains : order.subs[key])

/** The server's order, with the moved lists in theirs. */
export function withMoved(server: TreeOrder, moved: MovedLists): TreeOrder {
  const ids = (key: string, list: string[]) => moved[key]?.map(item => item.id) ?? list
  return {
    mains: ids(MAINS, server.mains),
    subs: Object.fromEntries(Object.entries(server.subs).map(([main, list]) => [main, ids(main, list)])),
  }
}

/**
 * One list moved to `ids`. Its versions stay those of its first move: someone else's change since is
 * then refused (409) instead of undone. A list back in the server's order isn't moved anymore.
 */
export function moveList(moved: MovedLists, key: string, ids: string[], server: TreeOrder, versions: Map<string, number>): MovedLists {
  const { [key]: before, ...others } = moved
  if (same(listIn(server, key), ids)) return others
  const started = new Map(before?.map(item => [item.id, item.version]))
  return { ...others, [key]: ids.map(id => ({ id, version: started.get(id) ?? versions.get(id) ?? 0 })) }
}

/**
 * The moved lists after the categories were read again: categories that are gone drop out, new ones
 * go last, and a list someone else already put in this order is done.
 */
export function refreshMoved(moved: MovedLists, server: TreeOrder, versions: Map<string, number>): MovedLists {
  return Object.keys(moved).reduce((lists, key) => {
    const ids = mergeOrder(moved[key]!.map(item => item.id), listIn(server, key) ?? [])
    return moveList(lists, key, ids, server, versions)
  }, moved)
}

/**
 * The requests that save the new order: one per moved list (the mains first; the subs of each main
 * separately), each listing every active child of that parent. The server refuses a list that no
 * longer matches the parent's children or names an old version (409).
 */
export function reorderRequests(moved: MovedLists): ReorderCategoriesInput[] {
  const { [MAINS]: mains, ...subs } = moved
  return [
    ...(mains ? [{ parentId: null, items: mains }] : []),
    ...Object.entries(subs).map(([parentId, items]) => ({ parentId, items })),
  ]
}
