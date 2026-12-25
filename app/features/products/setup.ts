import type { AdminSetupStep } from '~/types/admin-setup'
import type { ApiFetchOptions } from '~/utils/api-fetch'

const itemCounts = (request?: ApiFetchOptions) => apiClient.admin.items.counts(undefined, request)

/**
 * The home page's setup step (D155): something on the customer menu. The server decides, by the
 * menu's own rule: a published item in an archived category isn't on it.
 */
export const menuItemsSetup: AdminSetupStep = {
  id: 'menu-published',
  label: 'Publish your first menu item',
  description: 'Customers see a published item when its category is active too.',
  page: '/admin/products',
  async check(read) {
    const { any } = await read('items:on-menu', request => apiClient.admin.items.onMenu(undefined, request))
    return any
  },
}

/**
 * Photos on the menu (D160): done once every published item has one. Optional: a cafe takes orders
 * without photos, but customers choose items with one more often.
 */
export const menuPhotosSetup: AdminSetupStep = {
  id: 'menu-photos',
  label: 'Add a photo to each published item',
  description: 'Customers choose items with a photo more often.',
  page: '/admin/products?status=active&photo=missing',
  optional: true,
  async check(read) {
    const { active } = await read('items:counts', itemCounts)
    return active.items > 0 && active.withoutPhoto === 0
  },
}
