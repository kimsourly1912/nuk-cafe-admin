/**
 * What still works while the platform has paused a cafe (D323): no new orders, but its staff finish
 * the ones it already has. **Deny by default**: every API route and page of a cafe that isn't named
 * here is refused with 403 `TENANT_SUSPENDED` (`requireTenant`, `server/middleware/31.cafe-pages.ts`),
 * and `server/tests/paused-cafe.test.ts` goes through all of them. Being listed only lets a request
 * past the pause: the role, branch, version and idempotency key are checked as always.
 *
 * Before adding one: it must be needed to finish, follow or refund an order placed before the pause,
 * and must not start an order or change the cafe's setup.
 */

/** Procedures by their name in the API contract (`apiContract.counter.orders.queue`). */
export const PAUSED_CAFE_PROCEDURES = [
  // The counter: sign in, see the branch's orders, and take each one to its end.
  'counter.session.get',
  'counter.orders.queue',
  'counter.orders.finished',
  'counter.orders.get',
  'counter.orders.history',
  'counter.orders.pay',
  'counter.orders.khqr.create',
  'counter.orders.khqr.check',
  'counter.orders.ready',
  'counter.orders.complete',
  'counter.orders.cancel',

  // A customer: their own orders, never a new one (`shop.orders.place`).
  'shop.me.get',
  'shop.orders.list',
  'shop.orders.get',
  'shop.orders.cancel',
  'shop.orders.telegram.status',
  'shop.orders.telegram.link',

  // An owner's refund (D233) and the reads its page needs: find the order, open it.
  'admin.session.get',
  'admin.reports.branches',
  'admin.reports.orders.list',
  'admin.reports.orders.get',
  'admin.reports.orders.refund',
] as const

/** The order history, where an owner refunds an order (D233). */
export const REFUND_PAGE = '/admin/reports/orders'

/** The pages those need, below `/c/<slug>`. */
export const PAUSED_CAFE_PAGES = [
  '/counter',
  '/counter/sign-in',
  '/counter/change-password',
  '/counter/account-security',
  '/counter/{branchId}',
  '/counter/{branchId}/finished',
  '/counter.webmanifest',

  '/orders',
  '/orders/{id}',
  // Their account and Sign out (D341): on a phone, the only way to them.
  '/account',

  '/admin/login',
  '/admin/change-password',
  REFUND_PAGE,
  '/admin.webmanifest',
] as const

/** Whether the page `/c/<slug>/…` (its path, without a query) opens while its cafe is paused. */
export function pageOpensWhilePaused(pathname: string): boolean {
  const segments = pathname.replace(/\/$/, '').split('/').slice(3)
  return PAUSED_CAFE_PAGES.some((page) => {
    const names = page.split('/').slice(1)
    return names.length === segments.length && names.every((name, index) => name.startsWith('{') ? segments[index] !== '' : name === segments[index])
  })
}

/** On an answer for a paused cafe from a route that still works: how an open page learns of the pause. */
export const CAFE_PAUSED_HEADER = 'X-Cafe-Paused'
