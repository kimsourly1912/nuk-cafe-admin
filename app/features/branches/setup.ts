import type { AdminSetupStep } from '~/types/admin-setup'

/** The home page's setup step (D155): a branch with opening hours, so the menu can take orders. */
export const branchesSetup: AdminSetupStep = {
  id: 'branch-hours',
  label: 'Set your opening hours',
  description: 'Customers can order only while a branch is open.',
  page: '/admin/branches',
  async check(read) {
    const counts = await read('branches:counts', request => apiClient.admin.branches.counts(undefined, request))
    return counts.withHours > 0
  },
}

/** Optional: a pickup-only cafe has no tables. */
export const tablesSetup: AdminSetupStep = {
  id: 'branch-tables',
  label: 'Add tables and print their QR codes',
  description: 'Customers scan a table\'s code to order from their seat.',
  page: '/admin/branches?tab=tables',
  optional: true,
  async check(read) {
    const counts = await read('branches:counts', request => apiClient.admin.branches.counts(undefined, request))
    return counts.activeTables > 0
  },
}
