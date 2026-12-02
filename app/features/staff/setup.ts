import type { AdminSetupStep } from '~/types/admin-setup'

/** The home page's setup step (D155): someone besides the owner, for the counter. */
export const staffSetup: AdminSetupStep = {
  id: 'staff',
  label: 'Add your staff',
  description: 'Cashiers sign in to the counter with their own account.',
  page: '/admin/staff',
  optional: true,
  async check(read) {
    const page = await read('staff:first', request => apiClient.admin.staff.list({ pageSize: 1 }, request))
    return page.total > 1
  },
}
