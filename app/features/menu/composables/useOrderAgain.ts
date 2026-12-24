import type { PastLine } from '../utils/cart'
import { canAddLine, reorderLines } from '../utils/cart'
import { menuItems, menuSections } from '../utils/menu'
import { useCart, useShopBranch, useTableContext } from './useShopMenu'

/**
 * Order again (step 6.5b, D114): the lines of an earlier order that are still on its branch's menu
 * go into the order in this browser for that branch, and the menu shows that branch next. The
 * table isn't carried over: the new order is pickup unless this tab scanned the table's QR.
 * Reports what fit, what was unavailable and what needs new add-on choices. Throws if the menu can't be read.
 *
 * A table this tab scanned at another branch still wins (one tab, one table, D141): the menu shows
 * the table's branch. `tableElsewhere` names it, so the page can say where the items went and offer
 * Switch to pickup, which shows them.
 */
export function useOrderAgain() {
  const branchId = ref<string>()
  const cart = useCart(branchId)
  const shop = useShopBranch()
  const { table, clearTable } = useTableContext()
  const cartQuantity = () => cart.lines.value.reduce((sum, line) => sum + line.quantity, 0)

  /** The scanned table, when its branch's menu shows instead of this one. Another cafe's table never does. */
  async function tableElsewhere(orderBranchId: string) {
    const scanned = table.value
    if (!scanned || scanned.branchId === orderBranchId) return null
    if (!shop.branches.value.length) await shop.refresh()
    const branch = shop.branches.value.find(b => b.id === scanned.branchId)
    return branch ? { label: scanned.label, branchName: branch.name } : null
  }

  async function orderAgain(order: { branchId: string, lines: PastLine[] }) {
    const menu = await apiClient.public.menu.get({ branchId: order.branchId })
    const result = reorderLines(order.lines, menuItems(menuSections(menu)))
    branchId.value = order.branchId
    const before = cartQuantity()
    for (const line of result.lines) {
      // The order page reports the cart limit once, for the whole reorder.
      if (canAddLine(cart.lines.value, line)) cart.add(line)
    }
    const added = cartQuantity() - before
    const requested = result.lines.reduce((sum, line) => sum + line.quantity, 0)
    shop.choose(order.branchId)
    return { tableElsewhere: await tableElsewhere(order.branchId), added, didNotFit: requested - added, skipped: result.skipped, needsAddOnChoices: result.needsAddOnChoices }
  }

  return { orderAgain, switchToPickup: clearTable }
}
