import type { AdminSetupStep } from '~/types/admin-setup'

/** The home page's setup steps (D155): the riel rate for cash in riel, and KHQR at the counter. */
export const rielRateSetup: AdminSetupStep = {
  id: 'riel-rate',
  label: 'Set the riel rate',
  description: 'The counter needs it to take cash in riel.',
  page: '/admin/payments',
  async check(read) {
    const rates = await read('exchange-rates', request => apiClient.admin.exchangeRates.get(undefined, request))
    return rates.current !== null
  },
}

export const khqrSetup: AdminSetupStep = {
  id: 'khqr',
  label: 'Take KHQR payments',
  description: 'Customers pay at the counter with any Cambodian banking app.',
  page: '/admin/payments',
  optional: true,
  async check(read) {
    const settings = await read('khqr:settings', request => apiClient.admin.khqr.get(undefined, request))
    return settings.enabled
  },
}
