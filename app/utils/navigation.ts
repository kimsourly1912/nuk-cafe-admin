import type { NavigationMenuItem } from '@nuxt/ui'
import { availabilityRulesNavigation } from '~/features/availability-rules'
import { branchesNavigation } from '~/features/branches'
import { cafeNavigation } from '~/features/cafe'
import { categoriesNavigation } from '~/features/categories'
import { exchangeRatesNavigation } from '~/features/exchange-rates'
import { marketingNavigation } from '~/features/marketing'
import { menuDesignsNavigation } from '~/features/menu-designs'
import { modifierGroupsNavigation } from '~/features/modifier-groups'
import { notificationsNavigation } from '~/features/notifications'
import { optionSetsNavigation } from '~/features/option-sets'
import { planNavigation } from '~/features/plan'
import { productsNavigation } from '~/features/products'
import { promotionsNavigation } from '~/features/promotions'
import { reportsNavigation } from '~/features/reports'
import { sampleDataNavigation } from '~/features/sample-data'
import { staffNavigation } from '~/features/staff'
import { stampsNavigation } from '~/features/stamps'
import { supportNavigation } from '~/features/support'

/**
 * Sidebar, grouped by area. Each feature exports its own entry from its index.ts;
 * this file only decides grouping and order. `sampleData`: the environment turns the Sample data
 * page on (local and staging, D94). `studio` and `menuStudio`: it turns Studio (D324) and
 * Menu Studio (D346) on (not production).
 */
export function navigationItems(options: { sampleData: boolean, studio: boolean, menuStudio: boolean }): NavigationMenuItem[][] {
  return [
    [
      { label: 'Overview', icon: 'i-lucide-layout-dashboard', to: '/admin' },
    ],
    [
      { label: 'Menu', type: 'label' },
      productsNavigation,
      categoriesNavigation,
      optionSetsNavigation,
      modifierGroupsNavigation,
      availabilityRulesNavigation,
    ],
    [
      { label: 'Marketing', type: 'label' },
      promotionsNavigation,
      stampsNavigation,
      marketingNavigation,
      ...(options.menuStudio ? [menuDesignsNavigation] : []),
    ],
    [
      { label: 'Reports', type: 'label' },
      ...reportsNavigation,
    ],
    [
      { label: 'Cafe', type: 'label' },
      cafeNavigation,
      planNavigation,
      branchesNavigation,
      ...(options.studio ? [{ label: 'Studio', icon: 'i-lucide-layout-dashboard', to: '/admin/studio' }] : []),
    ],
    [
      { label: 'Admin', type: 'label' },
      staffNavigation,
      exchangeRatesNavigation,
      notificationsNavigation,
      supportNavigation,
      ...(options.sampleData ? [sampleDataNavigation] : []),
    ],
  ]
}
