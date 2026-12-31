import { createSharedComposable, useDocumentVisibility, useIntervalFn, useLocalStorage, useMounted, useSessionStorage } from '@vueuse/core'
import type { PublicBranch, PublicTable } from '#shared/contracts/branches'
import { LAST_ORDERS_MINUTES, ORDER_MAX_LINES } from '#shared/contracts/order-values'
import type { CartLine } from '../utils/cart'
import { addLine, canAddLine, parseLines, setLineNote, setLineQuantity } from '../utils/cart'

/**
 * The customer site's state (D93): which branch's menu, the table a QR code named, the menu, and the
 * order before checkout. Reads go through `useApiQuery` (the menu refreshes when the customer comes
 * back to the tab, so sold-out switches show). The table and the order live in this browser only:
 * the table for this tab's visit (session storage), the order across visits (local storage).
 *
 * Server rendering (D95): the server can't see browser storage, so every stored value is read once
 * the page is mounted (`initOnMounted`). The server and the browser's first render then agree (the
 * default branch, no table, an empty order), and the stored values apply right after.
 */

/** A dine-in table from a scanned QR code (`/table/<token>`), for this tab's visit. */
export interface TableContext {
  branchId: string
  tableId: string
  label: string
  /** The QR token: placing a dine-in order names the table by it (D99). */
  token: string
}

// Browser storage can be unavailable (private windows, blocked site data): VueUse falls back to the
// default and reports the failure without throwing.
const useStoredTable = createSharedComposable(() => useSessionStorage<TableContext | null>('nuk-cafe:table', null, {
  initOnMounted: true,
  serializer: {
    read: (raw) => {
      try {
        const value = JSON.parse(raw) as Partial<TableContext> | null
        return value && typeof value.branchId === 'string' && typeof value.tableId === 'string' && typeof value.label === 'string' && typeof value.token === 'string'
          ? { branchId: value.branchId, tableId: value.tableId, label: value.label, token: value.token }
          : null
      }
      catch {
        return null
      }
    },
    write: value => JSON.stringify(value),
  },
}))

export function useTableContext() {
  const table = useStoredTable()
  return {
    table: readonly(table),
    setTable: (scanned: PublicTable, token: string) => {
      table.value = { branchId: scanned.branch.id, tableId: scanned.table.id, label: scanned.table.label, token }
    },
    clearTable: () => {
      table.value = null
    },
  }
}

/** The branch the customer picked (only offered when there are several), across visits. */
const useChosenBranch = createSharedComposable(() => useLocalStorage<string | null>('nuk-cafe:branch', null, { initOnMounted: true }))

/** Choosing the branch whose menu shows, without reading the branch list (Explore's handoff, D275). */
export function useBranchChoice() {
  const chosen = useChosenBranch()
  return {
    chosen: readonly(chosen),
    choose: (id: string) => {
      chosen.value = id
    },
  }
}

/** The active branches, whether each is open, and which one's menu is asked for. */
export function useShopBranch() {
  const { table } = useTableContext()
  const chosen = useChosenBranch()
  // Kept between visits (D173): Review order and Place order check the branch is open on the server.
  const query = useApiQuery('menu:branches', request => apiClient.public.branches.list(undefined, request), { staleTime: REFERENCE_STALE_TIME })
  const branches = computed(() => query.data.value ?? [])
  const isActive = (id: string | null | undefined): id is string => branches.value.some(b => b.id === id)
  /** The server's choice for a customer who picked none (D315). */
  const defaultBranchId = computed(() => branches.value.find(b => b.isDefault)?.id)
  /** A table's branch first, then the customer's pick while it's still active. */
  const pickedBranchId = computed(() => {
    if (isActive(table.value?.branchId)) return table.value?.branchId
    if (isActive(chosen.value)) return chosen.value
    return undefined
  })

  // An order in this browser keeps its branch when the default is another one (D315). Decided when
  // the page opens and when the default changes, not when the order does: emptying it never moves
  // the customer to another branch's menu.
  const carts = useStoredCarts()
  const mounted = useMounted()
  const orderBranchId = shallowRef<string>()
  watch([mounted, defaultBranchId], ([ready, current], [, before]) => {
    if (!ready || !current) return
    const kept = [orderBranchId.value, before, current, ...branches.value.map(b => b.id)]
      .find(id => isActive(id) && carts.value[id]?.length)
    orderBranchId.value = kept === current ? undefined : kept
  })

  /** The branch to ask for; none: the server serves its default (the same on the server and in the browser, D95). */
  const requestedBranchId = computed(() => pickedBranchId.value
    ?? (isActive(orderBranchId.value) ? orderBranchId.value : undefined))
  return {
    ...query,
    branches,
    defaultBranchId,
    pickedBranchId,
    requestedBranchId,
    choose: (id: string) => {
      chosen.value = id
    },
  }
}

export function lastOrdersPassed(branch: PublicBranch) {
  return branch.openNow && branch.closesInMinutes !== null && branch.closesInMinutes <= LAST_ORDERS_MINUTES
}

/** Alternate a lightweight branch check with a full read. Only the menu or quote
 * includes variation availability. Both reads include opening and pause status. */
export function useOrderingStatus(shop: ReturnType<typeof useShopBranch>, current: () => PublicBranch | undefined, refresh: () => unknown) {
  const visibility = useDocumentVisibility()
  let checkBranch = false
  useIntervalFn(async () => {
    if (visibility.value !== 'visible' || !current()) return
    checkBranch = !checkBranch
    if (!checkBranch) {
      void refresh()
      return
    }
    if (shop.pending.value) return
    await shop.refresh()
    const branch = current()
    if (!branch || shop.error.value) return
    const latest = shop.branches.value.find(item => item.id === branch.id)
    if (latest && (latest.openNow !== branch.openNow || latest.onlineOrdersOff !== branch.onlineOrdersOff || latest.pausedUntil !== branch.pausedUntil
      || latest.pausedThroughCutoff !== branch.pausedThroughCutoff || lastOrdersPassed(latest) !== lastOrdersPassed(branch))) void refresh()
  }, 30_000)
}

/** What the branch sells now, with its open status (`GET /api/public/menu`); the server's default branch without one. */
export function usePublicMenu(branchId: Ref<string | undefined>) {
  return useApiQuery(
    () => `menu:public:${branchId.value ?? 'default'}`,
    request => apiClient.public.menu.get(branchId.value ? { branchId: branchId.value } : {}, request),
    // Kept between visits (D173), so coming back from Review order doesn't read the whole menu
    // again. Sold out, prices and opening are checked again by the quote and by Place order.
    { staleTime: REFERENCE_STALE_TIME },
  )
}

/** Every branch's order, by branch id (a branch's menu decides what its lines mean). */
const useStoredCarts = createSharedComposable(() => useLocalStorage<Record<string, CartLine[]>>('nuk-cafe:cart', {}, {
  initOnMounted: true,
  serializer: {
    read: (raw) => {
      try {
        const value = JSON.parse(raw) as Record<string, unknown>
        if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
        return Object.fromEntries(Object.entries(value).map(([branch, lines]) => [branch, parseLines(lines)]))
      }
      catch {
        return {}
      }
    },
    write: value => JSON.stringify(value),
  },
}))

/**
 * Empties the orders kept in this browser with their notes, for every branch of every cafe. For a
 * hook, after the page is mounted (`initOnMounted`). Resolves once the storage is written.
 */
export async function clearCarts() {
  useStoredCarts().value = {}
  await nextTick()
}

/** The order for one branch: add, change a quantity (0 removes), empty. */
export function useCart(branchId: Ref<string | undefined>) {
  const carts = useStoredCarts()
  const lines = computed(() => (branchId.value ? carts.value[branchId.value] ?? [] : []))
  function update(next: CartLine[]) {
    if (!branchId.value) return
    carts.value = { ...carts.value, [branchId.value]: next }
  }
  const toast = useToast()
  return {
    lines,
    add: (line: Omit<CartLine, 'key'>) => {
      if (!canAddLine(lines.value, line)) {
        toast.add({ title: 'Your order is full', description: `An order can have up to ${ORDER_MAX_LINES} different items. Place this one first.`, color: 'warning', icon: 'i-lucide-triangle-alert' })
        return
      }
      update(addLine(lines.value, line))
    },
    setQuantity: (key: string, quantity: number) => update(setLineQuantity(lines.value, key, quantity)),
    setNote: (key: string, note: string) => update(setLineNote(lines.value, key, note)),
    /** After the order is placed. */
    clear: () => update([]),
  }
}
