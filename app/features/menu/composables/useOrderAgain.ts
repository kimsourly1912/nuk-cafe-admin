import type { PastLine } from '../utils/cart'
import { canAddLine, reorderLines } from '../utils/cart'
import { menuItems, menuSections } from '../utils/menu'
import { useCart, useShopBranch, useTableContext } from './useShopMenu'

/**
 * Order again (step 6.5b, D114): the lines of an earlier order that are still on its branch's menu
 * go into the order in this browser for that branch, and the menu shows that branch next. A table this
 * tab scanned decides instead (one tab, one table, D141, D345): its branch's menu, at that table.
 * Reports what fit, what was unavailable and what needs new add-on choices. Throws if the menu can't be read.
 */
export function useOrderAgain() {
  const branchId = ref<string>()
  const cart = useCart(branchId)
  const shop = useShopBranch()
  const { table } = useTableContext()
  const cartQuantity = () => cart.lines.value.reduce((sum, line) => sum + line.quantity, 0)

  /** The scanned table's branch, else the order's. Another cafe's table never decides. */
  async function branchFor(orderBranchId: string) {
    const scanned = table.value
    if (!scanned || scanned.branchId === orderBranchId) return orderBranchId
    if (!shop.branches.value.length) await shop.refresh()
    return shop.branches.value.some(b => b.id === scanned.branchId) ? scanned.branchId : orderBranchId
  }

  async function orderAgain(order: { branchId: string, lines: PastLine[] }) {
    const target = await branchFor(order.branchId)
    const menu = await apiClient.public.menu.get({ branchId: target })
    const result = reorderLines(order.lines, menuItems(menuSections(menu)))
    branchId.value = target
    const before = cartQuantity()
    for (const line of result.lines) {
      // The order page reports the cart limit once, for the whole reorder.
      if (canAddLine(cart.lines.value, line)) cart.add(line)
    }
    const added = cartQuantity() - before
    const requested = result.lines.reduce((sum, line) => sum + line.quantity, 0)
    shop.choose(target)
    return { added, didNotFit: requested - added, skipped: result.skipped, needsAddOnChoices: result.needsAddOnChoices }
  }

  return { orderAgain }
}
