import { REFUND_PAGE } from '#shared/contracts/paused-cafe'

/** Where the admin of a paused cafe leads (D320). The counter is another workspace: a full page load (D141). */
export const pausedCafeLinks = (path: (path: string) => string) => [
  { label: 'Open the counter', to: path('/counter'), external: true },
  { label: 'Refund an order', to: path(REFUND_PAGE) },
]
