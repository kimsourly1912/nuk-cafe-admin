import type { BranchCounts } from '#shared/contracts/branches'
import type { AdminSetupStep } from '~/types/admin-setup'

/** The home page's setup step (D155): a branch with opening hours, so the menu can take orders. */
export const branchesSetup: AdminSetupStep = {
  id: 'branch-hours',
  label: 'Set your opening hours',
  description: 'Customers can order only while a branch is open.',
  page: '/admin/branches',
  async check(read) {
    const counts = await read<BranchCounts>('/admin/branches/counts')
    return counts.withHours > 0
  },
}
