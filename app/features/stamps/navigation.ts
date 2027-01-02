import type { NavigationMenuItem } from '@nuxt/ui'

/** The stamp card (D348): a stamp for each drink, and a free one for a full card. */
export const stampsNavigation: NavigationMenuItem = {
  label: 'Stamp card',
  icon: 'i-lucide-gift',
  to: '/admin/stamp-card',
}
