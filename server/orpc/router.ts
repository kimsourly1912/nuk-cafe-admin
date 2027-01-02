import { api } from './base'

/**
 * The implemented API (docs/plans/api-contract.md): each contract group is loaded the first time a
 * request matches its paths, like Nitro's own lazy route handlers. TypeScript checks the shape
 * against `apiContract`, so a contract procedure without an implementation fails the build.
 */
const identity = () => import('#server/features/identity/identity.procedures')
const tenants = () => import('#server/features/tenants/tenants.procedures')
const branches = () => import('#server/features/branches/branches.procedures')
const orders = () => import('#server/features/orders/orders.procedures')
const stamps = () => import('#server/features/stamps/stamps.procedures')
const menu = () => import('#server/features/menu/menu.procedures')

export const apiRouter = api.router({
  account: api.account.lazy(() => identity().then(m => ({ default: m.accountProcedures }))),
  cafes: api.cafes.lazy(() => tenants().then(m => ({ default: m.cafesProcedures }))),
  cafeRequests: api.cafeRequests.lazy(() => tenants().then(m => ({ default: m.cafeRequestsProcedures }))),
  tables: api.tables.lazy(() => branches().then(m => ({ default: m.tablesProcedures }))),
  platform: {
    session: api.platform.session.lazy(() => identity().then(m => ({ default: m.platformSessionProcedures }))),
    overview: api.platform.overview.lazy(() => tenants().then(m => ({ default: m.platformOverviewProcedures }))),
    activity: api.platform.activity.lazy(() => tenants().then(m => ({ default: m.platformActivityProcedures }))),
    health: api.platform.health.lazy(() => tenants().then(m => ({ default: m.platformHealthProcedures }))),
    tenants: api.platform.tenants.lazy(() => tenants().then(m => ({ default: m.platformTenantsProcedures }))),
    support: api.platform.support.lazy(() => import('#server/features/support/support.procedures').then(m => ({ default: m.platformSupportProcedures }))),
    accounts: api.platform.accounts.lazy(() => identity().then(m => ({ default: m.platformAccountsProcedures }))),
    cafeRequests: api.platform.cafeRequests.lazy(() => tenants().then(m => ({ default: m.platformCafeRequestsProcedures }))),
  },
  public: {
    branches: api.public.branches.lazy(() => branches().then(m => ({ default: m.publicBranchesProcedures }))),
    menu: api.public.menu.lazy(() => menu().then(m => ({ default: m.publicMenuProcedures }))),
    checkout: api.public.checkout.lazy(() => orders().then(m => ({ default: m.publicCheckoutProcedures }))),
    stamps: api.public.stamps.lazy(() => stamps().then(m => ({ default: m.publicStampsProcedures }))),
  },
  shop: {
    me: api.shop.me.lazy(() => import('#server/features/customers/customers.procedures').then(m => ({ default: m.shopMeProcedures }))),
    orders: api.shop.orders.lazy(() => orders().then(m => ({ default: m.shopOrdersProcedures }))),
    stamps: api.shop.stamps.lazy(() => stamps().then(m => ({ default: m.shopStampsProcedures }))),
  },
  counter: {
    session: api.counter.session.lazy(() => identity().then(m => ({ default: m.counterSessionProcedures }))),
    orders: api.counter.orders.lazy(() => orders().then(m => ({ default: m.counterOrdersProcedures }))),
    tables: api.counter.tables.lazy(() => branches().then(m => ({ default: m.counterTablesProcedures }))),
    pause: api.counter.pause.lazy(() => branches().then(m => ({ default: m.counterPauseProcedures }))),
    soldOut: api.counter.soldOut.lazy(() => menu().then(m => ({ default: m.counterSoldOutProcedures }))),
    reports: api.counter.reports.lazy(() => orders().then(m => ({ default: m.counterReportsProcedures }))),
  },
  admin: {
    session: api.admin.session.lazy(() => identity().then(m => ({ default: m.adminSessionProcedures }))),
    cafe: api.admin.cafe.lazy(() => tenants().then(m => ({ default: m.cafeProcedures }))),
    plan: api.admin.plan.lazy(() => tenants().then(m => ({ default: m.cafePlanProcedures }))),
    branches: api.admin.branches.lazy(() => branches().then(m => ({ default: m.adminBranchesProcedures }))),
    tables: api.admin.tables.lazy(() => branches().then(m => ({ default: m.adminTablesProcedures }))),
    layout: api.admin.layout.lazy(() => branches().then(m => ({ default: m.adminLayoutProcedures }))),
    looks: api.admin.looks.lazy(() => branches().then(m => ({ default: m.adminLooksProcedures }))),
    itemLooks: api.admin.itemLooks.lazy(() => branches().then(m => ({ default: m.adminItemLooksProcedures }))),
    layoutGroups: api.admin.layoutGroups.lazy(() => branches().then(m => ({ default: m.adminLayoutGroupsProcedures }))),
    reports: api.admin.reports.lazy(() => orders().then(m => ({ default: m.adminReportsProcedures }))),
    categories: api.admin.categories.lazy(() => menu().then(m => ({ default: m.adminCategoriesProcedures }))),
    items: api.admin.items.lazy(() => menu().then(m => ({ default: m.adminItemsProcedures }))),
    optionSets: api.admin.optionSets.lazy(() => menu().then(m => ({ default: m.adminOptionSetsProcedures }))),
    modifierGroups: api.admin.modifierGroups.lazy(() => menu().then(m => ({ default: m.adminModifierGroupsProcedures }))),
    availabilityRules: api.admin.availabilityRules.lazy(() => menu().then(m => ({ default: m.adminAvailabilityRulesProcedures }))),
    promotions: api.admin.promotions.lazy(() => menu().then(m => ({ default: m.adminPromotionsProcedures }))),
    stamps: api.admin.stamps.lazy(() => stamps().then(m => ({ default: m.adminStampsProcedures }))),
    menuDesigns: api.admin.menuDesigns.lazy(() => import('#server/features/menu-designs/menu-designs.procedures').then(m => ({ default: m.adminMenuDesignsProcedures }))),
    staff: api.admin.staff.lazy(() => identity().then(m => ({ default: m.adminStaffProcedures }))),
    exchangeRates: api.admin.exchangeRates.lazy(() => orders().then(m => ({ default: m.adminExchangeRatesProcedures }))),
    khqr: api.admin.khqr.lazy(() => orders().then(m => ({ default: m.adminKhqrProcedures }))),
    telegram: api.admin.telegram.lazy(() => import('#server/features/notifications/notifications.procedures').then(m => ({ default: m.adminTelegramProcedures }))),
    marketing: api.admin.marketing.lazy(() => import('#server/features/marketing/marketing.procedures').then(m => ({ default: m.adminMarketingProcedures }))),
    support: api.admin.support.lazy(() => import('#server/features/support/support.procedures').then(m => ({ default: m.adminSupportProcedures }))),
    sampleData: api.admin.sampleData.lazy(() => import('#server/features/sample-data/sample-data.procedures').then(m => ({ default: m.adminSampleDataProcedures }))),
    media: api.admin.media.lazy(() => import('#server/features/media/media.procedures').then(m => ({ default: m.adminMediaProcedures }))),
    assistant: api.admin.assistant.lazy(() => import('#server/features/assistant/assistant.procedures').then(m => ({ default: m.adminAssistantProcedures }))),
  },
})
