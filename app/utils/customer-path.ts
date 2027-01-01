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
