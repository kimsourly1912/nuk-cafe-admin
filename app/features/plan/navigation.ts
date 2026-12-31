import type { NavigationMenuItem } from '@nuxt/ui'

/** "Plan": the cafe's plan and what it uses, for its owner (D328). */
export const planNavigation: NavigationMenuItem = {
  label: 'Plan',
  icon: 'i-lucide-badge-check',
  to: '/admin/plan',
}
