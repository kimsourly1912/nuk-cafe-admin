import type { Order, OrderSummary } from '#shared/contracts/orders'
import { useOrderAgain } from '~/features/menu'
import { tableName } from '../utils/order'

/**
 * Order again (D114), from the order's page, a row of Your orders and the menu's last order (which
 * first read the order's lines): what's still sold goes into the order in this browser, a message
 * says what didn't, and Your order opens (D343). `reordering` is the order it's working on.
 */
export function useReorder() {
  const { orderAgain, switchToPickup } = useOrderAgain()
  const tenantPath = useTenantPath()
  const toast = useToast()
  const notify = useNotify()
  const { generation } = useSessionIdentity()
  const reordering = ref<string | null>(null)

  async function reorder(order: Order | OrderSummary) {
    if (reordering.value) return
    const startedIn = generation.value
    reordering.value = order.id
    try {
      const from = 'lines' in order ? order : await apiClient.shop.orders.get({ orderId: order.id })
      // Another person's session since: their order isn't this one's to fill.
      if (startedIn !== generation.value) return
      const lines = from.lines.map(line => ({
        itemId: line.itemId,
        variationId: line.variationId,
        modifierIds: line.modifiers.map(m => m.id),
        quantity: line.quantity,
        note: line.note,
        name: line.itemName,
      }))
      const result = await orderAgain({ branchId: from.branch.id, lines })
      if (!result.added && !result.didNotFit && !result.needsAddOnChoices.length) {
        toast.add({ title: 'Nothing from this order is available now', description: `${previewList(result.skipped)} ${result.skipped.length === 1 ? 'isn\'t' : 'aren\'t'} on the menu now.`, color: 'warning', icon: 'i-lucide-triangle-alert' })
        return
      }
      const skipped = result.skipped.length ? `${previewList(result.skipped)} ${result.skipped.length === 1 ? 'isn\'t' : 'aren\'t'} available now.` : ''
      const didNotFit = result.didNotFit ? `${pluralize(result.didNotFit, ['item', 'items'])} couldn't fit in your order.` : ''
      const needsAddOnChoices = result.needsAddOnChoices.length ? `Choose add-ons again for ${previewList(result.needsAddOnChoices)}.` : ''
      // The menu opens at the scanned table's branch, not this order's: say where the items are.
      const table = result.added ? result.tableElsewhere : null
      const elsewhere = table ? `This menu is for ${tableName(table.label)} at ${table.branchName}. Switch to pickup to see your items.` : ''
      toast.add({
        title: result.added ? `Added ${pluralize(result.added, ['item', 'items'])} to your order${table ? ` at ${from.branch.name}` : ''}` : 'No items added to your order',
        description: [elsewhere, didNotFit, skipped, needsAddOnChoices].filter(Boolean).join(' ') || undefined,
        color: didNotFit || skipped || needsAddOnChoices ? 'warning' : 'success',
        icon: 'i-lucide-shopping-bag',
        ...(table && { actions: [{ label: 'Switch to pickup', color: 'neutral', variant: 'outline', onClick: switchToPickup }], duration: 10_000 }),
      })
      // With a table elsewhere, Your order would open empty: the menu explains it better.
      if (result.added) await navigateTo(tenantPath(table ? '/' : '/checkout'))
    }
    catch (error) {
      notify.error('Couldn\'t load the menu', error)
    }
    finally {
      reordering.value = null
    }
  }

  return { reorder, reordering }
}
