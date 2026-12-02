import type { AdminSearchSource } from '~/types/admin-search'
import { ADMIN_SEARCH_LIMIT } from '~/types/admin-search'
import { ITEM_STATUS_LABELS } from './utils/item-display'

/** Menu items in the admin's search (D152): the server's own search, archived ones too, each opening its editor. */
export const menuItemsSearch: AdminSearchSource = {
  id: 'products',
  label: 'Menu items',
  async search(term, request) {
    const page = await apiClient.admin.items.list({ search: term, status: 'all', pageSize: ADMIN_SEARCH_LIMIT }, request)
    return page.items.map(item => ({
      id: item.id,
      label: item.name,
      suffix: [item.categoryName, ITEM_STATUS_LABELS[item.status]].filter(Boolean).join(' · '),
      icon: 'i-lucide-utensils',
      image: item.imageUrl,
      page: `/admin/products/${item.id}`,
    }))
  },
}
