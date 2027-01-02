import type { CounterOrder } from '#shared/contracts/orders'
import type { ColumnId } from '../utils/counter'
import { COLUMNS, matchesSearch } from '../utils/counter'
import { waitingOrders } from '../utils/waiting'

export type WaitingTab = 'all' | ColumnId

/** The tabs and the search over the waiting orders (D344): All, To pay, Preparing and Ready, each with its count. */
export function useWaitingTabs(orders: () => CounterOrder[]) {
  const tab = ref<WaitingTab>('all')
  const search = ref('')
  const found = computed(() => waitingOrders(orders()).filter(order => matchesSearch(order, search.value)))
  const inTab = (id: WaitingTab) => (id === 'all' ? found.value : found.value.filter(order => order.status === COLUMNS.find(column => column.id === id)?.status))
  const items = computed(() => [{ id: 'all' as const, label: 'All', color: 'neutral' as const }, ...COLUMNS].map(({ id, label, color }) => ({
    label,
    value: id,
    badge: { label: String(inTab(id).length), color, variant: 'subtle' as const },
  })))
  return { tab, search, items, shown: computed(() => inTab(tab.value)) }
}
