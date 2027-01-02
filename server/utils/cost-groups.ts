import type { apiContract } from '#shared/contracts/api'

/**
 * What a signed-in request costs us (D325): every route belongs to one group, and the group decides
 * its limit per account (`accountRateLimit` in `server/utils/rate-limit.ts`). A route missing here
 * doesn't compile, and `server/tests/cost-groups.test.ts` fails.
 *
 * - `ordinary`: a light read;
 * - `heavyRead`: reads many rows (lists over a history, reports, CSV files);
 * - `save`: any other change;
 * - `order`: a customer places or cancels an order; the daily budgets count these too;
 * - `upload`: takes a file;
 * - `message`: a person makes us call Telegram, Bakong or the AI provider;
 * - `counter`: what a cafe needs to serve and settle orders. **Its writes are never counted**, so no
 *   limit can stop a payment, a refund, a return, KHQR, sold out or a pause.
 */
export type CostGroup = 'ordinary' | 'heavyRead' | 'save' | 'order' | 'upload' | 'message' | 'counter'

/** The contract's procedures anyone may call: no account to count. Their limits are per address. */
export const PUBLIC_PROCEDURES = [
  'account.providers', 'account.passwordRange', 'cafes.profile', 'tables.scan',
  'public.branches.list', 'public.branches.explore', 'public.menu.get', 'public.checkout.quote', 'public.stamps.get',
] as const

type NamesOf<Router, Prefix extends string = ''> = {
  [Key in keyof Router & string]: Router[Key] extends { '~orpc': unknown } ? `${Prefix}${Key}` : NamesOf<Router[Key], `${Prefix}${Key}.`>
}[keyof Router & string]

type SignedInProcedure = Exclude<NamesOf<typeof apiContract>, typeof PUBLIC_PROCEDURES[number]>
/** A route Nitro serves from a file (`server/api/c/[slug]/…`), as `METHOD /path` below `/api`. */
type FileRoute = `${'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'} /${string}`

export const COST_GROUPS: Record<SignedInProcedure, CostGroup> & Record<FileRoute, CostGroup> = {
  'account.sessions': 'ordinary',
  'account.confirm': 'save',
  'account.keepSignedIn': 'save',
  'account.answerGuestOrders': 'save',
  'account.deleteAccount': 'save',

  'cafes.mine': 'ordinary',

  'cafeRequests.mine': 'ordinary',
  'cafeRequests.create': 'save',
  'cafeRequests.withdraw': 'save',
  'cafeRequests.slugAvailability': 'ordinary',

  'platform.session.get': 'ordinary',

  'platform.overview.get': 'heavyRead',

  'platform.activity.list': 'heavyRead',

  'platform.health.get': 'heavyRead',

  'platform.tenants.list': 'ordinary',
  'platform.tenants.counts': 'ordinary',
  'platform.tenants.get': 'ordinary',
  'platform.tenants.create': 'save',
  'platform.tenants.suspend': 'counter',
  'platform.tenants.resume': 'counter',
  'platform.tenants.changeSlug': 'save',
  'platform.tenants.updateNotes': 'save',
  'platform.tenants.updatePlan': 'save',
  'platform.tenants.previewPlan': 'ordinary',
  'platform.tenants.owners.add': 'save',
  'platform.tenants.owners.remove': 'save',
  'platform.tenants.owners.transfer': 'save',
  'platform.tenants.slugAvailability': 'ordinary',
  'platform.tenants.ownerCandidates.search': 'ordinary',
  'platform.tenants.ownerCandidates.get': 'ordinary',

  'platform.support.open': 'save',
  'platform.support.close': 'save',

  'platform.accounts.list': 'ordinary',
  'platform.accounts.get': 'ordinary',
  'platform.accounts.ban': 'save',
  'platform.accounts.unban': 'save',
  'platform.accounts.signOut': 'save',
  'platform.accounts.temporaryPassword': 'save',
  'platform.accounts.turnOffTwoFactor': 'save',

  'platform.cafeRequests.list': 'ordinary',
  'platform.cafeRequests.counts': 'ordinary',
  'platform.cafeRequests.get': 'ordinary',
  'platform.cafeRequests.update': 'save',
  'platform.cafeRequests.approve': 'save',
  'platform.cafeRequests.reject': 'save',

  'shop.me.get': 'ordinary',

  'shop.orders.list': 'heavyRead',
  'shop.orders.place': 'order',
  'shop.orders.get': 'ordinary',
  'shop.orders.cancel': 'order',
  'shop.stamps.get': 'ordinary',
  'shop.orders.telegram.status': 'ordinary',
  'shop.orders.telegram.link': 'save',

  'counter.session.get': 'counter',

  'counter.orders.queue': 'counter',
  'counter.orders.finished': 'counter',
  'counter.orders.tables': 'counter',
  'counter.orders.create': 'counter',
  'counter.orders.get': 'counter',
  'counter.orders.history': 'counter',
  'counter.orders.ready': 'counter',
  'counter.orders.complete': 'counter',
  'counter.orders.pay': 'counter',
  'counter.orders.cancel': 'counter',
  'counter.orders.khqr.create': 'counter',
  'counter.orders.khqr.check': 'counter',

  'counter.tables.list': 'counter',
  'counter.tables.create': 'counter',
  'counter.tables.update': 'counter',
  'counter.tables.archive': 'counter',
  'counter.tables.restore': 'counter',
  'counter.tables.rotateQr': 'counter',

  'counter.pause.get': 'counter',
  'counter.pause.pause': 'counter',
  'counter.pause.resume': 'counter',

  'counter.soldOut.list': 'counter',
  'counter.soldOut.set': 'counter',

  'counter.reports.branches': 'heavyRead',
  'counter.reports.summary': 'heavyRead',
  'counter.reports.items': 'heavyRead',
  'counter.reports.orders.list': 'heavyRead',
  'counter.reports.orders.get': 'heavyRead',

  'admin.session.get': 'ordinary',

  'admin.cafe.get': 'ordinary',
  'admin.plan.get': 'ordinary',
  'admin.cafe.update': 'save',

  'admin.branches.options': 'ordinary',
  'admin.branches.counts': 'ordinary',
  'admin.branches.create': 'save',
  'admin.branches.get': 'ordinary',
  'admin.branches.update': 'save',
  'admin.branches.resume': 'counter',

  'admin.tables.list': 'ordinary',
  'admin.tables.create': 'save',
  'admin.tables.update': 'save',
  'admin.tables.archive': 'save',
  'admin.tables.restore': 'save',
  'admin.tables.rotateQr': 'save',
  'admin.tables.delete': 'save',

  'admin.layout.get': 'ordinary',
  'admin.layout.save': 'save',
  'admin.layout.history': 'ordinary',
  'admin.layout.version': 'ordinary',

  'admin.looks.list': 'ordinary',
  'admin.looks.create': 'save',
  'admin.looks.update': 'save',
  'admin.looks.delete': 'save',

  'admin.itemLooks.list': 'ordinary',
  'admin.itemLooks.create': 'save',
  'admin.itemLooks.update': 'save',
  'admin.itemLooks.delete': 'save',

  'admin.layoutGroups.list': 'ordinary',
  'admin.layoutGroups.create': 'save',
  'admin.layoutGroups.delete': 'save',

  'admin.reports.branches': 'heavyRead',
  'admin.reports.today': 'heavyRead',
  'admin.reports.summary': 'heavyRead',
  'admin.reports.items': 'heavyRead',
  'admin.reports.orders.list': 'heavyRead',
  'admin.reports.orders.get': 'heavyRead',
  'admin.reports.orders.refund': 'counter',
  'admin.reports.csv.summary': 'heavyRead',
  'admin.reports.csv.items': 'heavyRead',
  'admin.reports.csv.orders': 'heavyRead',
  'admin.reports.destinations': 'heavyRead',
  'admin.reports.telegramPreview': 'message',
  'admin.reports.send': 'message',

  'admin.categories.list': 'ordinary',
  'admin.categories.get': 'ordinary',
  'admin.categories.create': 'save',
  'admin.categories.update': 'save',
  'admin.categories.archive': 'save',
  'admin.categories.restore': 'save',
  'admin.categories.reorder': 'save',
  'admin.categories.delete': 'save',

  'admin.items.list': 'ordinary',
  'admin.items.counts': 'ordinary',
  'admin.items.onMenu': 'ordinary',
  'admin.items.get': 'ordinary',
  'admin.items.create': 'save',
  'admin.items.update': 'save',
  'admin.items.publish': 'save',
  'admin.items.unpublish': 'save',
  'admin.items.archive': 'save',
  'admin.items.restore': 'save',
  'admin.items.reorder': 'save',
  'admin.items.delete': 'save',

  'admin.optionSets.list': 'ordinary',
  'admin.optionSets.get': 'ordinary',
  'admin.optionSets.create': 'save',
  'admin.optionSets.rename': 'save',
  'admin.optionSets.archive': 'save',
  'admin.optionSets.restore': 'save',
  'admin.optionSets.delete': 'save',
  'admin.optionSets.values.add': 'save',
  'admin.optionSets.values.rename': 'save',
  'admin.optionSets.values.archive': 'save',
  'admin.optionSets.values.restore': 'save',
  'admin.optionSets.values.reorder': 'save',
  'admin.optionSets.values.delete': 'save',

  'admin.modifierGroups.list': 'ordinary',
  'admin.modifierGroups.get': 'ordinary',
  'admin.modifierGroups.create': 'save',
  'admin.modifierGroups.update': 'save',
  'admin.modifierGroups.archive': 'save',
  'admin.modifierGroups.restore': 'save',
  'admin.modifierGroups.delete': 'save',
  'admin.modifierGroups.modifiers.add': 'save',
  'admin.modifierGroups.modifiers.update': 'save',
  'admin.modifierGroups.modifiers.archive': 'save',
  'admin.modifierGroups.modifiers.restore': 'save',
  'admin.modifierGroups.modifiers.reorder': 'save',
  'admin.modifierGroups.modifiers.delete': 'save',

  'admin.availabilityRules.list': 'ordinary',
  'admin.availabilityRules.get': 'ordinary',
  'admin.availabilityRules.create': 'save',
  'admin.availabilityRules.update': 'save',
  'admin.availabilityRules.archive': 'save',
  'admin.availabilityRules.restore': 'save',
  'admin.availabilityRules.delete': 'save',

  'admin.stamps.get': 'ordinary',
  'admin.stamps.update': 'save',
  'admin.promotions.list': 'ordinary',
  'admin.promotions.get': 'ordinary',
  'admin.promotions.create': 'save',
  'admin.promotions.update': 'save',
  'admin.promotions.publish': 'save',
  'admin.promotions.end': 'save',
  'admin.promotions.delete': 'save',
  'admin.promotions.results': 'heavyRead',
  'admin.promotions.posts.list': 'ordinary',
  'admin.promotions.posts.create': 'message',

  'admin.menuDesigns.list': 'ordinary',
  'admin.menuDesigns.menu': 'ordinary',
  'admin.menuDesigns.get': 'ordinary',
  'admin.menuDesigns.create': 'save',
  'admin.menuDesigns.save': 'save',
  'admin.menuDesigns.rename': 'save',
  'admin.menuDesigns.copy': 'save',
  'admin.menuDesigns.delete': 'save',

  'admin.staff.list': 'ordinary',
  'admin.staff.get': 'ordinary',
  'admin.staff.create': 'save',
  'admin.staff.update': 'save',
  'admin.staff.disable': 'save',
  'admin.staff.resetPassword': 'save',

  'admin.exchangeRates.get': 'ordinary',
  'admin.exchangeRates.set': 'counter',

  'admin.khqr.get': 'ordinary',
  'admin.khqr.save': 'counter',
  'admin.khqr.saveToken': 'counter',
  'admin.khqr.removeToken': 'counter',
  'admin.khqr.test': 'message',
  'admin.khqr.reviews.list': 'ordinary',
  'admin.khqr.reviews.checkAgain': 'counter',
  'admin.khqr.reviews.recordReturn': 'counter',

  'admin.telegram.overview': 'ordinary',
  'admin.telegram.links.create': 'save',
  'admin.telegram.links.get': 'ordinary',
  'admin.telegram.links.cancel': 'save',
  'admin.telegram.links.confirm': 'save',
  'admin.telegram.destinations.disconnect': 'save',
  'admin.telegram.destinations.test': 'message',
  'admin.telegram.setRule': 'save',
  'admin.telegram.deliveries.list': 'ordinary',
  'admin.telegram.deliveries.get': 'ordinary',
  'admin.telegram.deliveries.retry': 'message',

  'admin.marketing.channels.list': 'ordinary',
  'admin.marketing.channels.disconnect': 'save',
  'admin.marketing.channels.links.create': 'save',
  'admin.marketing.channels.links.get': 'ordinary',
  'admin.marketing.channels.links.cancel': 'save',
  'admin.marketing.channels.links.confirm': 'save',
  'admin.marketing.posts.cancel': 'save',
  'admin.marketing.posts.retry': 'message',

  'admin.support.get': 'ordinary',
  'admin.support.allow': 'save',
  'admin.support.end': 'save',
  'admin.support.endVisit': 'save',

  'admin.sampleData.get': 'ordinary',
  'admin.sampleData.loadMenu': 'save',
  'admin.sampleData.loadBranch': 'save',
  'admin.sampleData.reset': 'save',

  'admin.media.photo': 'ordinary',

  'admin.assistant.status': 'ordinary',

  // Not in the contract: files and a stream.
  'POST /c/{slug}/admin/media': 'upload',
  'POST /c/{slug}/admin/media/photos': 'upload',
  'GET /c/{slug}/admin/media/photos/{id}/source': 'ordinary',
  'POST /c/{slug}/admin/assistant/chat': 'message',
}

const groups: Partial<Record<string, CostGroup>> = COST_GROUPS

/** A procedure's group, by its name in the contract (`['counter', 'orders', 'pay']`). */
export const procedureCostGroup = (name: readonly string[]): CostGroup | undefined => groups[name.join('.')]

const fileRoutes = Object.entries(COST_GROUPS).filter(([name]) => name.includes(' ')).map(([name, group]) => {
  const [method, path] = name.split(' ') as [string, string]
  return { method, path: new RegExp(`^/api${path.replace(/\{\w+\}/g, '[^/]+')}/?$`), group }
})

/** The group of a file route, by the request itself. */
export function fileRouteCostGroup(method: string, path: string): CostGroup | undefined {
  const pathname = path.split(/[?#]/, 1)[0]!
  return fileRoutes.find(route => route.method === method && route.path.test(pathname))?.group
}
