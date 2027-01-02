import { splitTenantUrl } from './tenant-path'

/**
 * Whether a customer can see this address (D341): a cafe's menu, orders and account, the account
 * pages, the platform's own pages. Not the workspaces, the testers' docs, or Explore's café.
 */
export function isCustomerPath(path: string): boolean {
  const inCafe = splitTenantUrl(path)?.path
  return inCafe === undefined
    ? !/^\/(?:platform|docs)(?:[/?#]|$)/.test(path)
    : !/^\/(?:admin|counter|explore)(?:[/?#]|$)/.test(inCafe)
}

/** The screens of a cafe's customer site, in the order they follow each other (D345): menu, orders, account, Your order, an order. */
const SCREENS = [/^\/$/, /^\/orders$/, /^\/account$/, /^\/checkout$/, /^\/orders\/[^/]+$/]

/** Where an address is among them; -1: not one of them. */
export function screenIndex(path: string): number {
  const page = splitTenantUrl(path)
  if (!page) return -1
  const rest = page.path.replace(/(.)\/$/, '$1') || '/'
  return SCREENS.findIndex(screen => screen.test(rest))
}
