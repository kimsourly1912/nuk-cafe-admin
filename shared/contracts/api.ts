import { accountContract, shopMeContract } from './account'
import { platformAccountsContract } from './accounts'
import { adminBranchesContract, adminTablesContract, counterPauseContract, counterTablesContract, publicBranchesContract, tablesContract } from './branches'
import { cafeContract, cafesContract } from './cafe'
import { cafeRequestsContract, platformCafeRequestsContract } from './cafe-requests'
import { adminSessionContract, counterSessionContract } from './identity'
import { adminAssistantContract } from './assistant'
import { adminMarketingContract } from './marketing'
import { adminMediaContract } from './media'
import { adminSampleDataContract } from './sample-data'
import { adminTelegramContract } from './notifications'
import { adminStaffContract } from './staff'
import { adminAvailabilityRulesContract } from './menu-availability'
import { adminCategoriesContract } from './menu-categories'
import { adminItemsContract } from './menu-items'
import { adminModifierGroupsContract } from './menu-modifiers'
import { adminOptionSetsContract } from './menu-options'
import { adminMenuDesignsContract } from './menu-designs'
import { adminPromotionsContract } from './menu-promotions'
import { counterSoldOutContract } from './menu-sold-out'
import { adminExchangeRatesContract, adminKhqrContract, counterOrdersContract, publicCheckoutContract, shopOrdersContract } from './orders'
import { platformActivityContract, platformOverviewContract } from './platform-activity'
import { platformHealthContract } from './platform-health'
import { adminPlanContract } from './plans'
import { publicMenuContract } from './public-menu'
import { adminReportsContract, counterReportsContract } from './reports'
import { adminStampsContract, publicStampsContract, shopStampsContract } from './stamps'
import { adminSupportContract, platformSupportContract } from './support'
import { adminItemLooksContract, adminLayoutContract, adminLayoutGroupsContract, adminLooksContract } from './shop-layout'
import { platformSessionContract, platformTenantsContract } from './tenants'

/**
 * The API contract (docs/plans/api-contract.md): every endpoint defined once, with its method,
 * path, input and output. The server implements it (`server/orpc/`), `/api/openapi.json`
 * describes it, and the app calls it through `apiClient` with nothing typed by hand.
 *
 * Grouped by surface (who calls), then by resource; each group is implemented by one server
 * feature. Paths are relative to `/api`; a cafe's surfaces (`admin`, `counter`, `shop`, `public`)
 * start with `/c/{slug}/` (D140), and the app's client fills the cafe from the page.
 */
export const apiContract = {
  /** The signed-in account, and the anonymous helpers of the sign-up and sign-in pages. */
  account: accountContract,
  cafes: cafesContract,
  cafeRequests: cafeRequestsContract,
  tables: tablesContract,
  platform: {
    session: platformSessionContract,
    overview: platformOverviewContract,
    activity: platformActivityContract,
    health: platformHealthContract,
    tenants: platformTenantsContract,
    support: platformSupportContract,
    accounts: platformAccountsContract,
    cafeRequests: platformCafeRequestsContract,
  },
  public: {
    branches: publicBranchesContract,
    menu: publicMenuContract,
    checkout: publicCheckoutContract,
    stamps: publicStampsContract,
  },
  /** The customer site's signed-in surface: a customer account or a guest (D156). */
  shop: {
    me: shopMeContract,
    orders: shopOrdersContract,
    stamps: shopStampsContract,
  },
  /** A branch's counter (D101, D198): the path's branch, with the caller's role there. */
  counter: {
    session: counterSessionContract,
    orders: counterOrdersContract,
    tables: counterTablesContract,
    pause: counterPauseContract,
    soldOut: counterSoldOutContract,
    reports: counterReportsContract,
  },
  admin: {
    session: adminSessionContract,
    cafe: cafeContract,
    plan: adminPlanContract,
    branches: adminBranchesContract,
    tables: adminTablesContract,
    layout: adminLayoutContract,
    looks: adminLooksContract,
    itemLooks: adminItemLooksContract,
    layoutGroups: adminLayoutGroupsContract,
    reports: adminReportsContract,
    categories: adminCategoriesContract,
    items: adminItemsContract,
    optionSets: adminOptionSetsContract,
    modifierGroups: adminModifierGroupsContract,
    availabilityRules: adminAvailabilityRulesContract,
    promotions: adminPromotionsContract,
    stamps: adminStampsContract,
    menuDesigns: adminMenuDesignsContract,
    staff: adminStaffContract,
    exchangeRates: adminExchangeRatesContract,
    khqr: adminKhqrContract,
    telegram: adminTelegramContract,
    marketing: adminMarketingContract,
    support: adminSupportContract,
    sampleData: adminSampleDataContract,
    media: adminMediaContract,
    assistant: adminAssistantContract,
  },
}

export type ApiContract = typeof apiContract

/** The surfaces under a cafe's address, `/c/{slug}/<surface>/…` (D140). */
export const CAFE_SURFACES = ['admin', 'counter', 'shop', 'public'] as const
