import type { MenuCategory } from '#shared/contracts/menu-categories'
import { moveItem } from '../schemas/category-sort'
import type { CategoryTree, MovedLists } from '../schemas/category-tree'
import { buildTree, countStatuses, filterTree, MAINS, moveList, orderOf, refreshMoved, reorderRequests, withMoved } from '../schemas/category-tree'
import { useCategoryMutations } from './useCategories'
import { useAllCategories } from './useCategoryOptions'

/**
 * The categories page as a tree (docs/plans/list-ui-refresh.md, D37): the whole list is loaded
 * (it's small), filtered and counted on the client, and ordered by drag and drop per level:
 * main categories among themselves, sub-categories within their main.
 *
 * - Reordering is available only with no search and the Active tab (every active category shown);
 *   archived categories have no place in the order.
 * - A new order is local until saved, and counts as unsaved (route change, logout, reload ask). Only
 *   the lists this person moved are kept locally (`MovedLists`), each with the versions its first
 *   move started from; every other list follows the server.
 * - Save sends one request per moved list, each with every active child and that version
 *   (`reorderRequests`), one after the other; a failure stops and keeps the rest unsaved. So an order
 *   someone else saved meanwhile is refused (409), never undone unseen.
 * - After a refused save (someone else changed a level: 409), `reload()` fetches the latest
 *   categories and versions while keeping the local order (new or removed categories merged in),
 *   so Save can be tried again without redoing the moves (D72).
 */
export function useCategoryTree(
  filters: { search: string, status: string },
  /** Rows to leave out, e.g. deleted ones before the refetch arrives. */
  hidden: (id: string) => boolean = () => false,
) {
  // No empty-list default: `loading` means "no data yet", and an empty default would count as
  // data, showing the empty state instead of the placeholders during the first load.
  const { data, loading, refreshing, error, refresh } = useAllCategories()
  const categories = computed<MenuCategory[]>(() => (data.value ?? []).filter(c => !hidden(c.id)))
  const serverTree = computed(() => buildTree(categories.value))
  const serverOrder = computed(() => orderOf(serverTree.value))

  /** Only the whole active tree can be reordered: with a search or another tab, parts are hidden. */
  const sortable = computed(() => !filters.search && filters.status === 'active')

  const { reorder } = useCategoryMutations()
  const saving = ref(false)
  /** Why the last save stopped (kept until the next save or reload). */
  const saveError = shallowRef<ApiError>()
  const notify = useNotify()

  /** The lists moved and not saved yet; the rest is the server's order. */
  const moved = ref<MovedLists>({})
  const order = computed(() => withMoved(serverOrder.value, moved.value))
  const versions = computed(() => new Map(categories.value.map(c => [c.id, c.version])))
  const unsaved = useUnsavedChanges(moved, { paused: saving, onDiscard: reset })

  /** Back to the server's order. */
  function reset() {
    saveError.value = undefined
    moved.value = {}
    unsaved.markClean()
  }

  // Fresh data: the lists not moved here follow it. A moved one keeps its order and versions, and
  // only gains or loses categories that appeared or disappeared elsewhere.
  watch(serverOrder, (next) => {
    moved.value = refreshMoved(moved.value, next, versions.value)
  })

  /**
   * The server tree in the local order. The order holds only active categories (archived ones have
   * no position); archived ones follow the active ones at each level, in the server's order.
   */
  const orderedTree = computed<CategoryTree>(() => {
    const groups = new Map(serverTree.value.groups.map(g => [g.main.id, g]))
    const archivedMains = serverTree.value.groups.filter(g => g.main.status === 'archived').map(g => g.main.id)
    return {
      groups: [...order.value.mains, ...archivedMains].flatMap((id) => {
        const group = groups.get(id)
        if (!group) return []
        const subs = new Map(group.subs.map(s => [s.id, s]))
        // A main without an order entry (an archived one) keeps its active subs in server order,
        // so no category is ever left out of the tree.
        const activeSubs = order.value.subs[id]
        const active = activeSubs
          ? activeSubs.flatMap(subId => subs.get(subId) ?? [])
          : group.subs.filter(s => s.status === 'active')
        return [{ main: group.main, subs: [...active, ...group.subs.filter(s => s.status === 'archived')] }]
      }),
      orphans: serverTree.value.orphans,
    }
  })

  const tree = computed(() => filterTree(orderedTree.value, filters))
  const counts = computed(() => countStatuses(categories.value, filters.search))

  // Moves happen only on the Active tab (`sortable`), where positions count active categories.
  const activeIds = (list: MenuCategory[]) => list.filter(c => c.status === 'active').map(c => c.id)

  function move(key: string, ids: string[]) {
    moved.value = moveList(moved.value, key, ids, serverOrder.value, versions.value)
  }

  /** Moves a main category by its position in the list shown. */
  function moveMain(from: number, to: number) {
    move(MAINS, moveItem(activeIds(orderedTree.value.groups.map(g => g.main)), from, to))
  }

  /** Moves a sub-category within its main category. */
  function moveSub(mainId: string, from: number, to: number) {
    const group = orderedTree.value.groups.find(g => g.main.id === mainId)
    if (!group) return
    move(mainId, moveItem(activeIds(group.subs), from, to))
  }

  async function save() {
    const requests = reorderRequests(moved.value)
    if (!requests.length) return reset()
    saving.value = true
    saveError.value = undefined
    // One level at a time; each is atomic on the server. A failure stops here: the levels already
    // saved stay saved, and aren't moved anymore.
    let ok = true
    for (const request of requests) {
      const result = await reorder.execute(request)
      if (!result.ok) {
        if (result.status === 'error') saveError.value = result.error
        ok = false
        break
      }
      // The answer is the list as saved: shown at once, without waiting for the refetch.
      const saved = new Map(result.data.map(category => [category.id, category]))
      data.value = (data.value ?? []).map(category => saved.get(category.id) ?? category)
      const { [request.parentId ?? MAINS]: _, ...others } = moved.value
      moved.value = others
    }
    saving.value = false
    if (ok) {
      notify.success('Category order saved')
    }
  }

  /** The latest categories; a pending order is kept, and saved over their versions from now on. */
  async function reload() {
    await refresh()
    moved.value = Object.fromEntries(Object.entries(moved.value).map(([key, items]) => [key, items.map(({ id, version }) => ({ id, version: versions.value.get(id) ?? version }))]))
    saveError.value = undefined
  }

  return {
    /** Every category loaded, archived ones included. */
    categories,
    tree,
    counts,
    total: computed(() => categories.value.length),
    loading,
    refreshing,
    error,
    refresh,
    sortable,
    saving,
    saveError,
    reload,
    isDirty: unsaved.isDirty,
    moveMain,
    moveSub,
    save,
    reset,
  }
}
