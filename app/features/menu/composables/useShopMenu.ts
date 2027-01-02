import { createSharedComposable, tryOnMounted, useDocumentVisibility, useIntervalFn, useLocalStorage, useMounted, useSessionStorage, useTimeoutFn } from '@vueuse/core'
import type { PublicBranch, PublicTable } from '#shared/contracts/branches'
import { LAST_ORDERS_MINUTES, ORDER_MAX_LINES } from '#shared/contracts/order-values'
import type { CartLine, StoredCarts, StoredNotes } from '../utils/cart'
import { addLine, adoptCarts, adoptNotes, branchOfCart, canAddLine, cartKey, clipNote, editLine, hasAccountCart, joinLineNotes, parseLines, restoreLine, setLineQuantity } from '../utils/cart'
import { useCheckoutAttempt } from './useCheckoutAttempt'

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
  /** When it was scanned, or the customer last said they're still there; 0 when saved without a time. */
  scannedAt: number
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
          ? { branchId: value.branchId, tableId: value.tableId, label: value.label, token: value.token, scannedAt: typeof value.scannedAt === 'number' ? value.scannedAt : 0 }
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
      table.value = { branchId: scanned.branch.id, tableId: scanned.table.id, label: scanned.table.label, token, scannedAt: Date.now() }
    },
    /** Still at the table: it counts for another while (`shouldAskTable`). */
    keepTable: () => {
      if (table.value) table.value = { ...table.value, scannedAt: Date.now() }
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
  // Also when an account is known: its order may be at another branch than a visitor's.
  const { carts, userId } = useStoredCarts()
  const mounted = useMounted()
  const orderBranchId = shallowRef<string>()
  watch([mounted, defaultBranchId, userId], ([ready, current, user], [, before, previousUser]) => {
    if (!ready || !current) return
    const kept = [orderBranchId.value, before, current, ...branches.value.map(b => b.id)]
      .find(id => isActive(id) && carts.value[cartKey(id, user)]?.length)
    // Someone else without an order: the menu on screen stays.
    if (!kept && user !== previousUser) return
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

/**
 * The orders in this browser, by whose and by branch (`cartKey`; a branch's menu decides what its
 * lines mean). A visitor's join the account that signs in, on whatever page it does.
 */
const useStoredCarts = createSharedComposable(() => {
  const carts = useLocalStorage<StoredCarts>('nuk-cafe:cart', {}, {
    initOnMounted: true,
    serializer: {
      read: (raw) => {
        try {
          const value = JSON.parse(raw) as Record<string, unknown>
          if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
          return Object.fromEntries(Object.entries(value).map(([key, lines]) => [key, parseLines(lines)]))
        }
        catch {
          return {}
        }
      },
      write: value => JSON.stringify(value),
    },
  })
  const notes = useLocalStorage<StoredNotes>('nuk-cafe:order-notes', {}, {
    initOnMounted: true,
    serializer: {
      read: (raw) => {
        try {
          const value = JSON.parse(raw) as Record<string, unknown>
          if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
          return Object.fromEntries(Object.entries(value).flatMap(([key, note]) => (typeof note === 'string' && note.trim() ? [[key, clipNote(note)]] : [])))
        }
        catch {
          return {}
        }
      },
      write: value => JSON.stringify(value),
    },
  })
  const { userId } = useSessionIdentity()
  const attempt = useCheckoutAttempt()
  // After the storage is read (registered after it), and at each sign-in from then on. Not at every
  // change: a tab that still believes an ended sign-in must not take the next visitor's order.
  const read = ref(false)
  tryOnMounted(() => {
    read.value = true
  })
  if (import.meta.client) {
    watch([read, userId], ([ready, user]) => {
      if (!ready || !user) return
      notes.value = adoptNotes(notes.value, user)
      carts.value = adoptCarts(carts.value, user)
    }, { immediate: true, flush: 'sync' })
    // An order kept from before D345 gets its one note when the page opens, not while an older tab may
    // still be typing in it. Never while a placement waits for its answer: a retry must send the lines
    // as they were sent the first time, so that order changes once the answer is known.
    watch([read, attempt.uncertain], ([ready]) => {
      if (!ready) return
      for (const [key, lines] of Object.entries(carts.value)) {
        if (attempt.hasPending(branchOfCart(key))) continue
        const joined = joinLineNotes(lines, notes.value[key] ?? '')
        if (joined.lines === lines) continue
        notes.value = { ...notes.value, [key]: joined.note }
        carts.value = { ...carts.value, [key]: joined.lines }
      }
    }, { immediate: true, flush: 'sync' })
  }
  return { carts, notes, userId }
})

/** For a plugin, once the page is mounted: an order joins its account also where no page shows it. */
export function followCartOwner() {
  useStoredCarts()
}

/**
 * Empties the orders kept in this browser and their notes, for every branch of every cafe. For a
 * hook, after the page is mounted (`initOnMounted`). Resolves once the storage is written.
 */
export async function clearCarts() {
  const stored = useStoredCarts()
  stored.carts.value = {}
  stored.notes.value = {}
  await nextTick()
}

/** How long a removed line can be taken back. */
const UNDO_MS = 6_000

/**
 * This person's order for one branch: add, change a quantity (0 removes), empty. On a phone "−"
 * removes at 1, so a removed line can be taken back for a few seconds (D341).
 */
export function useCart(branchId: Ref<string | undefined>) {
  const { carts, notes, userId } = useStoredCarts()
  const key = computed(() => (branchId.value ? cartKey(branchId.value, userId.value) : undefined))
  const lines = computed(() => (key.value ? carts.value[key.value] ?? [] : []))
  function update(next: CartLine[]) {
    if (!key.value) return
    carts.value = { ...carts.value, [key.value]: next }
  }
  /** The order's one note for the cafe (D345), as typed. */
  const note = computed({
    get: () => (key.value ? notes.value[key.value] ?? '' : ''),
    set: (next) => {
      if (key.value) notes.value = { ...notes.value, [key.value]: clipNote(next) }
    },
  })
  const toast = useToast()
  /** The line just removed, for `LineRemoved`'s Undo. Gone when the order on screen becomes another person's. */
  const removed = shallowRef<{ line: CartLine, index: number, note: string }>()
  const forget = useTimeoutFn(() => (removed.value = undefined), UNDO_MS, { immediate: false })
  watch([key, useSessionIdentity().generation], () => (removed.value = undefined), { flush: 'sync' })
  function setQuantity(lineKey: string, quantity: number) {
    const index = lines.value.findIndex(line => line.key === lineKey)
    const line = lines.value[index]
    update(setLineQuantity(lines.value, lineKey, quantity))
    if (quantity > 0 || !line) return
    removed.value = { line, index, note: note.value }
    // An emptied order leaves no note behind for the next one; Undo brings it back.
    if (!lines.value.length) note.value = ''
    forget.start()
  }
  function undoRemove() {
    if (!removed.value) return
    if (!note.value) note.value = removed.value.note
    update(restoreLine(lines.value, removed.value.line, removed.value.index))
    removed.value = undefined
  }
  return {
    lines,
    /** Signed out, and an account's order for this branch waits for it to sign in again. */
    waitsForAccount: computed(() => Boolean(branchId.value && !userId.value && hasAccountCart(carts.value, branchId.value))),
    add: (line: Omit<CartLine, 'key'>) => {
      if (!canAddLine(lines.value, line)) {
        toast.add({ title: 'Your order is full', description: `An order can have up to ${ORDER_MAX_LINES} different items. Place this one first.`, color: 'warning', icon: 'i-lucide-triangle-alert' })
        return
      }
      update(addLine(lines.value, line))
    },
    /** Other choices for a line, from the choices sheet (D343). */
    edit: (key: string, change: Parameters<typeof editLine>[2]) => update(editLine(lines.value, key, change)),
    setQuantity,
    removed: readonly(removed),
    undoRemove,
    note,
    /** "Clear", and after the order is placed. */
    clear: () => {
      note.value = ''
      update([])
    },
  }
}
