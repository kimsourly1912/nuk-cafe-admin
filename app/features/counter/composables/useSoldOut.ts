import { useDocumentVisibility, useIntervalFn } from '@vueuse/core'
import { soldOutRows } from '../utils/sold-out'
import type { SoldOutRow } from '../utils/sold-out'

/**
 * The Sold out page's data (step 6.3c, D105): the branch's menu as customers see it now (every
 * item and version it lists, each marked sold out or not, `GET /api/public/menu`), and who switched
 * each one off and when (`GET /api/counter/{branchId}/sold-out`). The switch sets a state (D64):
 * two people at once, or a retry, end in the state asked for, so it needs no version.
 *
 * A switch moves at once (D152): `toggle` shows the state asked for until the server answers, then
 * reconciles that version from the answer. A refusal puts the switch back and says why (a toast).
 */
export function useSoldOut(branchId: MaybeRefOrGetter<string>) {
  const menu = useApiQuery(
    () => `counter:sold-out-menu:${toValue(branchId)}`,
    request => apiClient.public.menu.get({ branchId: toValue(branchId) }, request),
    { server: false },
  )
  const list = useApiQuery(
    () => `counter:sold-out:${toValue(branchId)}`,
    request => apiClient.counter.soldOut.list({ branchId: toValue(branchId) }, request),
    { server: false },
  )
  // A second tablet can change stock independently of this browser's invalidations.
  const visibility = useDocumentVisibility()
  useIntervalFn(() => {
    if (visibility.value === 'visible' && !list.pending.value) void list.refresh()
  }, 15_000)

  /** Asked for and not answered yet, by version: shown at once. */
  const asked = ref<Record<string, boolean>>({})
  const rows = computed<SoldOutRow[] | null>(() => {
    if (!menu.data.value) return null
    return soldOutRows(menu.data.value, list.data.value ?? null).map(row => (row.variationId in asked.value
      ? { ...row, soldOut: asked.value[row.variationId]!, since: asked.value[row.variationId] ? row.since : null, by: asked.value[row.variationId] ? row.by : null }
      : row))
  })

  const set = useMutation(
    async (input: { row: SoldOutRow, soldOut: boolean }) => {
      const id = toValue(branchId)
      const variationId = input.row.variationId
      try {
        return await apiClient.counter.soldOut.set({ branchId: id, variationIds: [variationId], soldOut: input.soldOut })
      }
      catch (failure) {
        // A lost reply can follow a committed write. Read the branch again before rolling
        // back the switch. Never repeat a write over another cashier's newer decision.
        if (!ApiError.from(failure).retryable || id !== toValue(branchId)) throw failure
        await list.refresh()
        const current = list.data.value
        if (!current || current.branchId !== id || list.pending.value || list.error.value
          || current.variations.some(item => item.variationId === variationId) !== input.soldOut) throw failure
        return current
      }
    },
    {
      id: 'counter:sold-out',
      key: input => input.row.variationId,
      lock: input => `sold-out:${input.row.variationId}`,
      successMessage: false,
      errorMessage: input => `Couldn't mark ${input.row.label ? `${input.row.itemName} · ${input.row.label}` : input.row.itemName} ${input.soldOut ? 'sold out' : 'available'}`,
      invalidate: ['counter', 'menu'],
    },
  )

  async function toggle(row: SoldOutRow, soldOut: boolean) {
    asked.value = { ...asked.value, [row.variationId]: soldOut }
    const result = await set.execute({ row, soldOut })
    if (result.ok && result.data.branchId === toValue(branchId)) {
      const current = list.data.value
      const updated = result.data
      // Other rows can have newer results than this request's snapshot.
      list.data.value = current?.branchId === updated.branchId
        ? {
            ...current,
            variations: [
              ...current.variations.filter(item => item.variationId !== row.variationId),
              ...updated.variations.filter(item => item.variationId === row.variationId),
            ],
          }
        : updated
    }
    asked.value = Object.fromEntries(Object.entries(asked.value).filter(([id]) => id !== row.variationId))
  }

  return { menu, list, rows, set, toggle, error: computed(() => menu.error.value ?? list.error.value), refresh: () => Promise.all([menu.refresh(), list.refresh()]) }
}
