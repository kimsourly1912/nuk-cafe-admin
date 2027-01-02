// Public API of the orders feature (the customer's orders, step 6.2b, D100; tracking, 6.5b, D114).
// The order pages are rendered by their route files.
export { formatPickupNumber, tableName } from './utils/order'
// The phone's bottom bar on a cafe's pages (D341): the shop layout shows it where a page asks for it.
export { default as CustomerNav } from './components/CustomerNav.vue'
// The menu's bar while an order is in progress (mount it only for a signed-in customer).
export { default as ActiveOrdersBar } from './components/ActiveOrdersBar.vue'
// The menu's row for the last finished order, with Order again (D343; the same condition).
export { default as LastOrder } from './components/LastOrder.vue'
