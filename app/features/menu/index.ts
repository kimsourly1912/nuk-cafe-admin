// Public API of the menu feature (the customer menu, D93): building blocks other code may use.
// Never export pages or forms from here. Route files import those directly.
// "Opens tomorrow at 7:00 AM", also for the counter's closed banner (D102).
export { openingText } from './utils/opening'
// Whose cart it is, and leaving this browser empties them all (D317, D334, the session boundary).
export { clearCarts, followCartOwner } from './composables/useShopMenu'
export { useCheckoutAttempt } from './composables/useCheckoutAttempt'
// Order again from an earlier order (the orders feature's page, step 6.5b, D114).
export { useOrderAgain } from './composables/useOrderAgain'
export type { PastLine } from './utils/cart'
// Explore's café counter opens this branch's menu, and shows its order's size (D275, step E4).
export { useBranchOrderCount, useMenuHandoff } from './composables/useMenuHandoff'
