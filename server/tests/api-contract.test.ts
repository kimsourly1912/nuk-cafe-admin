import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isContractProcedure, oc } from '@orpc/contract'
import type { AnyContractRouter } from '@orpc/contract'
import { createError } from 'h3'
import { implement, ORPCError, ValidationError } from '@orpc/server'
import { OpenAPIHandler } from '@orpc/openapi/fetch'
import { describe, expect, it } from 'vitest'
import * as v from 'valibot'
import { ACCOUNT_KINDS } from '#shared/contracts/accounts'
import { apiContract, CAFE_SURFACES } from '#shared/contracts/api'
import { csvDownload } from '#server/features/orders/reports.csv'
import { deleteAtVersion, intParam, textFileDownload, withPath, withPathPipe } from '#shared/contracts/common'
import { DESIGN_MAX_BODY_BYTES } from '#shared/contracts/menu-designs'
import { LAYOUT_MAX_BODY_BYTES, publicExploreLayoutOutput } from '#shared/contracts/shop-layout'
import { STAFF_ROLE_FILTERS, staffListQuerySchema } from '#shared/contracts/staff'
import { bodyLimitOf, LARGE_BODIES, pathParams, toApiError } from '#server/orpc/bridge'

// The API contract (docs/plans/api-contract.md) replaces file routes one domain at a time. These
// checks keep the two kinds apart and keep the rules routes.test.ts applies to file routes.

interface Entry { name: string, method: string, path: string, requiresIdempotencyKey: boolean }

function procedures(router: AnyContractRouter, prefix: string[] = []): Entry[] {
  if (isContractProcedure(router)) {
    const { route, meta } = router['~orpc']
    return [{ name: prefix.join('.'), method: route.method ?? 'POST', path: route.path ?? '', requiresIdempotencyKey: meta.requiresIdempotencyKey === true }]
  }
  return Object.entries(router).flatMap(([key, value]) => procedures(value as AnyContractRouter, [...prefix, key]))
}

const apiDir = fileURLToPath(new URL('../api', import.meta.url))
const featuresDir = fileURLToPath(new URL('../features', import.meta.url))
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
  .flatMap(entry => entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)])

/** A Nitro file route as `METHOD /path` in the contract's notation (`[slug]` → `{slug}`). */
function fileRoute(file: string): string | undefined {
  const match = /^(.*?)(?:\.(get|post|put|patch|delete))?\.ts$/.exec(relative(apiDir, file).replaceAll('\\', '/'))
  if (!match?.[2]) return undefined
  const path = `/${match[1]}`.replace(/\/index$/, '').replace(/\[(\w+)\]/g, '{$1}')
  return `${match[2].toUpperCase()} ${path}`
}

const all = procedures(apiContract)
const procedureOf = (name: string) => name.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], apiContract) as { '~orpc': { route: { inputStructure?: string, successStatus?: number } } }

describe('the API contract', () => {
  it('has unique names and unique method + path pairs', () => {
    const keys = all.map(entry => `${entry.method} ${entry.path}`)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('no file route shadows a procedure (a file route would win silently)', () => {
    const routes = new Set(files(apiDir).map(fileRoute).filter(Boolean))
    expect(all.filter(entry => routes.has(`${entry.method} ${entry.path}`))).toEqual([])
  })

  it('puts a cafe\'s surfaces under its address, and nothing else there (D140)', () => {
    for (const entry of all) {
      const surface = entry.name.split('.')[0]!
      if ((CAFE_SURFACES as readonly string[]).includes(surface)) expect(entry.path).toMatch(new RegExp(`^/c/\\{slug\\}/${surface}/`))
      else expect(entry.path).not.toContain('{slug}')
    }
  })
})

/**
 * Each implemented procedure in the features' `*.procedures.ts`: its contract name (`api.x.y`, the
 * chain's start) and its source up to the next one, so the middlewares and the handler's body.
 */
const procedureFiles = files(featuresDir).filter(file => file.endsWith('.procedures.ts'))
const implemented = procedureFiles.flatMap((file) => {
  const source = readFileSync(file, 'utf8')
  const starts = [...source.matchAll(/(?<![.\w])api\.([\w.]+?)(?=\s*\.(?:use|handler)\()/g)]
  return starts.map((match, index) => ({
    file: relative(featuresDir, file).replaceAll('\\', '/'),
    name: match[1]!,
    source: source.slice(match.index, starts[index + 1]?.index ?? source.length),
  }))
})
const chain = (name: string) => implemented.find(entry => entry.name === name)!.source

describe('procedure files', () => {
  it('implement every procedure of the contract once', () => {
    expect(implemented.map(entry => entry.name).sort()).toEqual(all.map(entry => entry.name).sort())
  })

  // Deny by default (docs/server/security.md → Checking): the admin checks the role in the cafe.
  // `admin.session.get` is the admin's own session check, answered on a temporary password and
  // for a support visit (D52, D193), so it reads the session itself (D243).
  const ADMIN_SESSION = 'admin.session.get'

  it.each(all.filter(entry => entry.name.startsWith('admin.') && entry.name !== ADMIN_SESSION).map(entry => [entry.name]))('%s checks the role in the cafe', (name) => {
    expect(chain(name)).toContain('.use(admin(')
  })

  it('admin.session.get reads the cafe and a workspace session (a day from sign-in, D243)', () => {
    const source = chain(ADMIN_SESSION)
    expect(source).toContain('requireTenant(event)')
    expect(source).toContain('workspaceSession(event)')
    expect(source).not.toContain('getUserSession(')
  })

  // "Last active here" (D248): recorded after letting the owner in; a support visit isn't the cafe's staff.
  it('admin.session.get records the visit after the session check, and never for a support visit', () => {
    const source = chain(ADMIN_SESSION)
    expect(source.indexOf('recordWorkspaceVisit(')).toBeGreaterThan(source.indexOf('adminSession('))
    expect(source.indexOf('adminSession(')).toBeGreaterThan(-1)
    expect(source.indexOf('recordWorkspaceVisit(')).toBeLessThan(source.indexOf('supportSession('))
  })

  // Giving admin access asks for the password again (D246), after the permission check: staff
  // create when it gives admin, an access change through the service when it makes a new admin.
  it.each([['admin.staff.create', 'if (input.admin) await requireConfirmation(context.event)'], ['admin.staff.update', 'confirmAdminGrant: () => requireConfirmation(context.event)']])('%s asks for a fresh confirmation after the permission check', (name, check) => {
    const source = chain(name)
    expect(source.indexOf(check)).toBeGreaterThan(source.indexOf('.use(admin('))
    expect(source.indexOf('.use(admin(')).toBeGreaterThan(-1)
  })

  // The platform console (D142): the platform role, a workspace session (a day from sign-in, D243),
  // and no cafe. `platform.session.get` is the console's own session check, answered even on a
  // temporary password, so it reads the session itself.
  it.each(all.filter(entry => entry.name.startsWith('platform.')).map(entry => [entry.name]))('%s checks the platform role and acts in no cafe', (name) => {
    const source = chain(name)
    if (name === 'platform.session.get') expect(source).toContain('workspaceSession(')
    else expect(source).toContain('.use(platform(')
    expect(source).not.toMatch(/getUserSession\(|requireTenant\(|publicCafe\(|\badmin\(/)
  })

  // A cafe's public surface resolves the cafe from its address (D140).
  it.each(all.filter(entry => entry.name.startsWith('public.')).map(entry => [entry.name]))('%s resolves the cafe from its address', (name) => {
    expect(chain(name)).toContain('.use(publicCafe())')
  })

  it('outside a cafe\'s address, nothing acts in one', () => {
    const outside = implemented.filter(entry => !(CAFE_SURFACES as readonly string[]).includes(entry.name.split('.')[0]!))
    expect(outside.filter(entry => /requireTenant\(|publicCafe\(|requirePermission\(|\badmin\(/.test(entry.source)).map(entry => entry.name)).toEqual([])
  })

  // Dangerous changes ask for the password again (D246), after the permission check: a cafe's owners,
  // turning off someone's two-step sign-in, giving someone a temporary password, and where a cafe's payments go (KHQR).
  const DANGEROUS = ['platform.tenants.updatePlan', 'platform.tenants.owners.add', 'platform.tenants.owners.remove', 'platform.tenants.owners.transfer', 'platform.accounts.turnOffTwoFactor', 'platform.accounts.temporaryPassword', 'admin.staff.resetPassword', 'admin.khqr.save', 'admin.khqr.saveToken', 'admin.khqr.removeToken']

  it.each(DANGEROUS.map(name => [name]))('%s asks for a fresh confirmation after the permission check', (name) => {
    const source = chain(name)
    const permission = Math.max(source.indexOf('.use(platform('), source.indexOf('.use(admin('))
    expect(permission).toBeGreaterThan(-1)
    expect(source.indexOf('.use(confirmed())')).toBeGreaterThan(permission)
  })

  it('every change to the KHQR settings or token is in the list', () => {
    const khqr = all.filter(entry => entry.name.startsWith('admin.khqr.') && entry.method !== 'GET' && !['admin.khqr.test', 'admin.khqr.reviews.checkAgain', 'admin.khqr.reviews.recordReturn'].includes(entry.name)).map(entry => entry.name)
    expect(khqr.sort()).toEqual(DANGEROUS.filter(name => name.startsWith('admin.khqr.')).sort())
  })

  // Each admin procedure's own permission, as its file route had it: a weaker one fails here.
  const ADMIN_PERMISSIONS: Record<string, string> = {
    'admin.cafe.get': 'settings: [\'manage\']',
    'admin.plan.get': 'plan: [\'read\']',
    'admin.cafe.update': 'settings: [\'manage\']',
    'admin.branches.options': 'branch: [\'read\']',
    'admin.branches.counts': 'branch: [\'read\']',
    'admin.branches.get': 'branch: [\'read\']',
    'admin.branches.create': 'branch: [\'create\']',
    'admin.branches.update': 'branch: [\'update\']',
    'admin.branches.resume': 'branch: [\'update\']',
    ...Object.fromEntries(['list', 'create', 'update', 'archive', 'restore', 'rotateQr', 'delete'].map(name => [`admin.tables.${name}`, 'branch: [\'update\']'])),
    ...Object.fromEntries(['get', 'save', 'history', 'version'].map(name => [`admin.layout.${name}`, 'branch: [\'update\']'])),
    ...Object.fromEntries(['looks', 'itemLooks', 'layoutGroups'].flatMap(group => ['list', 'create', 'update', 'delete'].map(name => [`admin.${group}.${name}`, 'furniture: [\'manage\']']))),
    ...Object.fromEntries(['branches', 'today', 'summary', 'items', 'orders.list', 'orders.get', 'orders.refund'].map(name => [`admin.reports.${name}`, 'report: [\'read\']'])),
    ...Object.fromEntries(['csv.summary', 'csv.items', 'csv.orders', 'destinations', 'telegramPreview', 'send'].map(name => [`admin.reports.${name}`, 'report: [\'export\']'])),
    ...Object.fromEntries(['categories', 'items'].flatMap(group => ['list', 'get', ...(group === 'items' ? ['counts'] : [])].map(name => [`admin.${group}.${name}`, 'menu: [\'read\']']))),
    ...Object.fromEntries(['create', 'update', 'archive', 'restore', 'reorder', 'delete'].flatMap(name => [[`admin.categories.${name}`, 'menu: [\'write\']'], [`admin.items.${name}`, 'menu: [\'write\']']])),
    ...Object.fromEntries(['optionSets', 'modifierGroups'].flatMap(group => ['list', 'get'].map(name => [`admin.${group}.${name}`, 'menu: [\'read\']']))),
    ...Object.fromEntries(['create', 'rename', 'archive', 'restore', 'delete', 'values.add', 'values.rename', 'values.archive', 'values.restore', 'values.reorder', 'values.delete'].map(name => [`admin.optionSets.${name}`, 'menu: [\'write\']'])),
    ...Object.fromEntries(['create', 'update', 'archive', 'restore', 'delete', 'modifiers.add', 'modifiers.update', 'modifiers.archive', 'modifiers.restore', 'modifiers.reorder', 'modifiers.delete'].map(name => [`admin.modifierGroups.${name}`, 'menu: [\'write\']'])),
    ...Object.fromEntries(['availabilityRules.list', 'availabilityRules.get', 'promotions.list', 'promotions.get', 'promotions.results', 'promotions.posts.list', 'stamps.get'].map(name => [`admin.${name}`, 'menu: [\'read\']'])),
    ...Object.fromEntries(['create', 'update', 'archive', 'restore', 'delete'].map(name => [`admin.availabilityRules.${name}`, 'menu: [\'write\']'])),
    ...Object.fromEntries(['create', 'update', 'publish', 'end', 'delete', 'posts.create'].map(name => [`admin.promotions.${name}`, 'menu: [\'write\']'])),
    'admin.stamps.update': 'menu: [\'write\']',
    'admin.staff.list': 'staff: [\'read\']',
    'admin.staff.get': 'staff: [\'read\']',
    'admin.staff.create': 'staff: [\'create\']',
    'admin.staff.update': 'staff: [\'update\']',
    'admin.staff.disable': 'staff: [\'disable\']',
    'admin.staff.resetPassword': 'staff: [\'reset-password\']',
    ...Object.fromEntries(['exchangeRates.get', 'exchangeRates.set', 'khqr.get', 'khqr.save', 'khqr.saveToken', 'khqr.removeToken', 'khqr.test'].map(name => [`admin.${name}`, 'settings: [\'manage\']'])),
    'admin.khqr.reviews.list': 'payment: [\'review\']',
    'admin.khqr.reviews.recordReturn': 'payment: [\'review\']',
    'admin.khqr.reviews.checkAgain': 'payment: [\'review\']',
    ...Object.fromEntries(['overview', 'links.create', 'links.get', 'links.cancel', 'links.confirm', 'destinations.disconnect', 'destinations.test', 'setRule', 'deliveries.list', 'deliveries.get', 'deliveries.retry'].map(name => [`admin.telegram.${name}`, 'settings: [\'manage\']'])),
    ...Object.fromEntries(['list', 'menu', 'get'].map(name => [`admin.menuDesigns.${name}`, 'menu: [\'read\']'])),
    ...Object.fromEntries(['create', 'save', 'rename', 'copy', 'delete'].map(name => [`admin.menuDesigns.${name}`, 'menu: [\'write\']'])),
    'admin.marketing.channels.list': 'menu: [\'read\']',
    ...Object.fromEntries(['channels.disconnect', 'channels.links.create', 'channels.links.get', 'channels.links.cancel', 'channels.links.confirm'].map(name => [`admin.marketing.${name}`, 'settings: [\'manage\']'])),
    'admin.marketing.posts.cancel': 'menu: [\'write\']',
    'admin.marketing.posts.retry': 'menu: [\'write\']',
    ...Object.fromEntries(['get', 'allow', 'end', 'endVisit'].map(name => [`admin.support.${name}`, 'support: [\'grant\']'])),
    ...Object.fromEntries(['get', 'loadMenu', 'loadBranch', 'reset'].map(name => [`admin.sampleData.${name}`, 'menu: [\'write\', \'publish\'], branch: [\'update\'], settings: [\'manage\']'])),
    'admin.media.photo': 'media: [\'upload\']',
    'admin.assistant.status': 'assistant: [\'use\']',
    'admin.items.onMenu': 'menu: [\'read\']',
    'admin.items.publish': 'menu: [\'publish\']',
    'admin.items.unpublish': 'menu: [\'publish\']',
  }

  it.each(all.filter(entry => entry.name.startsWith('admin.') && entry.name !== 'admin.session.get').map(entry => [entry.name]))('%s checks its own permission', (name) => {
    expect(ADMIN_PERMISSIONS[name], `add ${name} to ADMIN_PERMISSIONS`).toBeDefined()
    expect(chain(name)).toContain(`.use(admin({ ${ADMIN_PERMISSIONS[name]} }))`)
  })

  // Hours are a setting (security.md): a branch's update checks `settings:manage` when it changes them.
  it('admin.branches.update also checks settings:manage for hours', () => {
    expect(chain('admin.branches.update')).toMatch(/if \(input\.hours\) await requirePermission\(context\.event, \{ settings: \['manage'\] \}\)/)
  })

  // A refund (D233): the admin's own check, then `payment:refund` at the path's branch (owners only, D45).
  it('admin.reports.orders.refund also checks payment:refund at the order\'s branch', () => {
    const source = chain('admin.reports.orders.refund')
    expect(source.indexOf('.use(branch({ payment: [\'refund\'] }))')).toBeGreaterThan(source.indexOf('.use(admin('))
  })

  // Without a bot on this server, Telegram's actions are 404 (D112). Where the check stands is the
  // file route's: before the cafe's access check for reports and the Telegram page, after it for
  // marketing (a signed-out caller is refused first anyway, by the `/api/c/*/admin/**` route rule).
  const TELEGRAM_FIRST = ['admin.reports.telegramPreview', 'admin.reports.send', ...['links.create', 'links.get', 'links.cancel', 'links.confirm', 'destinations.disconnect', 'destinations.test', 'setRule', 'deliveries.list', 'deliveries.get', 'deliveries.retry'].map(name => `admin.telegram.${name}`)]
  const TELEGRAM_AFTER = ['admin.promotions.posts.create', 'admin.marketing.channels.disconnect', 'admin.marketing.channels.links.create', 'admin.marketing.channels.links.get', 'admin.marketing.channels.links.cancel', 'admin.marketing.channels.links.confirm', 'admin.marketing.posts.retry']

  it.each(TELEGRAM_FIRST.map(name => [name]))('%s is 404 without Telegram, before the cafe\'s access check', (name) => {
    const source = chain(name)
    expect(source.indexOf('.use(telegram())')).toBeGreaterThan(-1)
    expect(source.indexOf('.use(telegram())')).toBeLessThan(source.indexOf('.use(admin('))
  })

  it.each(TELEGRAM_AFTER.map(name => [name]))('%s checks Telegram after the permission', (name) => {
    const source = chain(name)
    expect(source.indexOf('.use(admin(')).toBeGreaterThan(-1)
    expect(source.indexOf('.use(telegram())')).toBeGreaterThan(source.indexOf('.use(admin('))
  })

  // Studio's procedures (D324): its layouts, furniture looks and saved groups.
  const STUDIO = all.filter(entry => /^admin\.(layout|looks|itemLooks|layoutGroups)\./.test(entry.name)).map(entry => entry.name)

  it('finds Studio\'s procedures, and nothing else is off with it', () => {
    expect(STUDIO).toHaveLength(15)
    expect(implemented.filter(entry => entry.source.includes('.use(studioOn())')).map(entry => entry.name).sort()).toEqual([...STUDIO].sort())
  })

  const MENU_STUDIO = all.filter(entry => entry.name.startsWith('admin.menuDesigns.')).map(entry => entry.name)

  it('finds Menu Studio\'s procedures, and nothing else is off with it', () => {
    expect(MENU_STUDIO).toHaveLength(8)
    expect(implemented.filter(entry => entry.source.includes('.use(menuStudioOn())')).map(entry => entry.name).sort()).toEqual([...MENU_STUDIO].sort())
  })

  // Sample data (D94), the assistant (D107), Studio (D324) and Menu Studio (D346) don't exist where this server turns them off: 404,
  // before the cafe's access check, as `requireSampleData` and `requireAssistant` did.
  it.each([...['get', 'loadMenu', 'loadBranch', 'reset'].map(name => [`admin.sampleData.${name}`, 'sampleDataOn()']), ['admin.assistant.status', 'assistantOn()'], ...STUDIO.map(name => [name, 'studioOn()']), ...MENU_STUDIO.map(name => [name, 'menuStudioOn()'])])('%s is 404 when off here, before the cafe\'s access check', (name, check) => {
    const source = chain(name)
    expect(source.indexOf(`.use(${check})`)).toBeGreaterThan(-1)
    expect(source.indexOf(`.use(${check})`)).toBeLessThan(source.indexOf('.use(admin('))
  })

  it('every procedure that needs Telegram is in one of the lists', () => {
    expect(implemented.filter(entry => entry.source.includes('.use(telegram())')).map(entry => entry.name).sort()).toEqual([...TELEGRAM_FIRST, ...TELEGRAM_AFTER].sort())
  })

  // A promotion's results: another cafe's promotion is 404, like a missing one.
  it('admin.promotions.results reads the promotion in the cafe first', () => {
    const source = chain('admin.promotions.results')
    expect(source.indexOf('getPromotion(')).toBeGreaterThan(-1)
    expect(source.indexOf('getPromotion(')).toBeLessThan(source.indexOf('promotionResults('))
  })

  it('every change to a cafe\'s owners is in the list', () => {
    const owners = all.filter(entry => entry.name.startsWith('platform.tenants.owners.')).map(entry => entry.name)
    expect(owners.length).toBe(3)
    expect(owners.every(name => DANGEROUS.includes(name))).toBe(true)
  })
})

describe('withPath', () => {
  it('keeps a strict body strict, and path parameters win over body fields', () => {
    const schema = withPath({ id: v.string() }, v.strictObject({ version: v.number() }))
    expect(v.safeParse(schema, { id: 'a', version: 1, extra: true }).success).toBe(false)
    expect(v.safeParse(withPath({ id: v.literal('path') }, v.object({ id: v.number() })), { id: 'path' }).success).toBe(true)
  })
})

// A DELETE has no body here (Nitro on Workers drops it): its version comes as the query, which only
// oRPC's detailed input reads for a method other than GET.
describe('delete procedures', () => {
  const deletes = all.filter(entry => entry.method === 'DELETE')

  // A delete that changes what the page shows answers it (200), as its file route did: one value of a
  // set or one add-on of a group (the parent at its new version), and the Bakong token (the KHQR
  // settings). Every other delete answers 204.
  const ANSWERS_PARENT = ['admin.optionSets.values.delete', 'admin.modifierGroups.modifiers.delete', 'admin.khqr.removeToken']

  it.each(deletes.map(entry => [entry.name]))('%s reads the version from the query', (name) => {
    const route = procedureOf(name)['~orpc'].route
    expect(route.inputStructure).toBe('detailed')
    expect(route.successStatus).toBe(ANSWERS_PARENT.includes(name) ? undefined : 204)
    expect(chain(name)).toContain('input.query')
  })

  it('requires a positive whole version and reads query text as a number', () => {
    const schema = deleteAtVersion({ lookId: v.string() })
    const params = { lookId: 'l1' }
    expect(v.parse(schema, { params, query: { version: '003' } })).toEqual({ params, query: { version: 3 } })
    expect(v.parse(schema, { params, query: { version: 3 } })).toEqual({ params, query: { version: 3 } })
    for (const version of [undefined, '', '0', '1.5', '1.0', '9007199254740992']) {
      expect(v.safeParse(schema, { params, query: { version } }).success, String(version)).toBe(false)
    }
  })
})

// Every other write to an existing record sends the version it read (architecture.md → Versions).
// This proves the input requires one, not that the service compares it: its stale-version test does.
describe('update procedures', () => {
  /** Makes a new record: there was nothing to read before it. */
  const CREATES = [
    'cafeRequests.create', 'platform.tenants.create', 'platform.support.open', 'shop.orders.place', 'counter.orders.create', 'counter.tables.create',
    ...['branches', 'tables', 'looks', 'itemLooks', 'layoutGroups', 'categories', 'items', 'optionSets', 'modifierGroups', 'availabilityRules', 'promotions', 'promotions.posts', 'menuDesigns', 'staff', 'telegram.links', 'marketing.channels.links'].map(name => `admin.${name}.create`),
    // Each support grant and sent report is a row of its own; the earlier ones stay.
    'admin.support.allow', 'admin.reports.send',
  ]

  /** Changes something that exists without a version, each with why that is safe in its service. */
  const WITHOUT_VERSION: Record<string, string> = {
    'account.confirm': 'marks the caller\'s own session after its password; a repeat marks it again',
    'account.keepSignedIn': 'sets one flag on the caller\'s own session; a repeat sets it again',
    'account.answerGuestOrders': 'the batch checks the guest\'s session is still live and ends it: a repeat moves nothing',
    'account.deleteAccount': 'asks for the password; the batch checks the account again and empties it once',
    'platform.accounts.signOut': 'deletes the account\'s sessions and changes nothing else; a repeat finds none',
    'platform.support.close': 'closes this session\'s open visits; a repeat finds none',
    'public.checkout.quote': 'calculates prices, writes nothing',
    'shop.orders.telegram.link': 'replaces the order\'s one-time code: the newest works, the old one stops',
    'counter.orders.khqr.create': 'answers the open QR or adds one; its batch checks the order\'s version read in the same request',
    'counter.orders.khqr.check': 'asks Bakong; the payment it records is guarded on the order still waiting',
    'counter.pause.pause': 'sets the pause from now; a later one replaces it on purpose, both audited',
    'counter.soldOut.set': 'sets a state, never toggles: a repeat ends in the state asked for',
    'admin.branches.resume': 'ends the pause running now, guarded on the end it read; not paused changes nothing',
    'admin.reports.telegramPreview': 'builds a message to read, writes nothing',
    'admin.khqr.test': 'asks Bakong whether the token works, writes nothing',
    'admin.khqr.reviews.checkAgain': 'queues unchecked QRs, guarded on each still being unchecked; none while earlier ones wait',
    'admin.telegram.links.cancel': 'moves a one-time code on only from waiting or confirm; a repeat changes nothing',
    'admin.telegram.links.confirm': 'moves a one-time code on only from confirm; a repeat is refused',
    'admin.telegram.destinations.test': 'sends a test message and notes when; no setting changes',
    'admin.telegram.setRule': 'sets one notification of one chat on or off, never toggles; a repeat ends the same',
    'admin.telegram.deliveries.retry': 'sends again only a failed message, guarded on that state or a claim',
    'admin.marketing.channels.links.cancel': 'moves a one-time code on only from waiting or confirm; a repeat changes nothing',
    'admin.marketing.channels.links.confirm': 'moves a one-time code on only from confirm; a repeat is refused',
    'admin.support.end': 'ends one grant, guarded on it still being in force; a repeat is refused',
    'admin.support.endVisit': 'ends one visit, guarded on it still being open; a repeat is refused',
    'admin.sampleData.loadMenu': 'fills an empty menu a step at a time under a lock; test data, off unless the environment turns it on',
    'admin.sampleData.loadBranch': 'replaces the branch\'s hours at the version read in the same request; test data, off unless the environment turns it on',
    'admin.sampleData.reset': 'deletes the whole menu whatever it holds, after a typed RESET; test data, off unless the environment turns it on',
  }

  /** The version under another name or place: one per item of a new order, or the pause's own end. */
  const VERSION_FIELDS: Record<string, string[]> = {
    'admin.categories.reorder': ['items', 'version'],
    'admin.items.reorder': ['items', 'version'],
    'counter.pause.resume': ['expectedUntil'],
  }

  /** Version 0 is "not saved yet": the first save creates the row, and loses to another first save. */
  const FROM_ZERO = ['admin.exchangeRates.set', 'platform.tenants.updateNotes', 'platform.tenants.updatePlan', 'admin.layout.save', 'admin.khqr.save', 'admin.khqr.saveToken', 'admin.stamps.update']

  type Schema = v.GenericSchema & { entries?: Record<string, Schema>, options?: Schema[], item?: Schema }
  const inputOf = (name: string) => (procedureOf(name)['~orpc'] as unknown as { inputSchema?: Schema }).inputSchema

  /** The field in every shape the input can take (each option of a variant); `undefined` where one lacks it. */
  function fieldsAt(schema: Schema | undefined, [key, ...rest]: string[]): (Schema | undefined)[] {
    if (!key || !schema) return [schema]
    if (schema.options) return schema.options.flatMap(option => fieldsAt(option, [key, ...rest]))
    if (schema.item) return fieldsAt(schema.item, [key, ...rest])
    return fieldsAt(schema.entries?.[key], rest)
  }

  const refuses = (schema: Schema, values: unknown[]) => values.every(value => !v.safeParse(schema, value).success)

  function sendsVersion(name: string): boolean {
    const path = VERSION_FIELDS[name] ?? ['version']
    return fieldsAt(inputOf(name), path).every((field) => {
      if (!field) return false
      if (path.at(-1) !== 'version') return refuses(field, [undefined, null, ''])
      return v.safeParse(field, 1).success && v.safeParse(field, 0).success === FROM_ZERO.includes(name) && refuses(field, [undefined, null, -1, 1.5])
    })
  }

  const writes = all.filter(entry => !['GET', 'DELETE'].includes(entry.method)).map(entry => entry.name)
  const unversioned = writes.filter(name => !sendsVersion(name))

  it('require the version read, or say here why not', () => {
    expect(unversioned.filter(name => !CREATES.includes(name) && !Object.hasOwn(WITHOUT_VERSION, name)),
      'No version: add `version: versionSchema` to the input and compare it in the write, or list the procedure here (CREATES, or WITHOUT_VERSION with why its service is safe)').toEqual([])
  })

  it('has no exception for a procedure that is gone or sends a version now', () => {
    expect([...CREATES, ...Object.keys(WITHOUT_VERSION)].filter(name => !unversioned.includes(name)), 'Remove it from CREATES or WITHOUT_VERSION').toEqual([])
    expect([...Object.keys(VERSION_FIELDS), ...FROM_ZERO].filter(name => !writes.includes(name) || !sendsVersion(name)), 'Remove it from VERSION_FIELDS or FROM_ZERO').toEqual([])
  })
})

describe('withPathPipe', () => {
  it('adds the path to a checked body and keeps its checks', () => {
    const schema = withPathPipe({ slug: v.string() }, v.pipe(v.strictObject({ a: v.number() }), v.check(input => input.a > 0, 'positive')))
    expect(v.parse(schema, { slug: 'nuk', a: 1 })).toEqual({ slug: 'nuk', a: 1 })
    expect(v.safeParse(schema, { slug: 'nuk', a: 0 }).success).toBe(false)
    expect(v.safeParse(schema, { slug: 'nuk', a: 1, extra: true }).success).toBe(false)
  })
})

// The body is read before oRPC routes the request (docs/server/security.md → Request protection).
describe('bodyLimitOf', () => {
  it('lets a Menu Studio design be larger than the default, and nothing else of it', () => {
    expect(bodyLimitOf(LARGE_BODIES, 'POST', '/c/nuk/admin/menu-designs', 64)).toBe(DESIGN_MAX_BODY_BYTES)
    expect(bodyLimitOf(LARGE_BODIES, 'PUT', '/c/nuk/admin/menu-designs/d1', 64)).toBe(DESIGN_MAX_BODY_BYTES)
    expect(bodyLimitOf(LARGE_BODIES, 'PUT', '/c/nuk/admin/menu-designs/d1/name', 64)).toBe(64)
    expect(bodyLimitOf(LARGE_BODIES, 'POST', '/c/nuk/admin/menu-designs/d1/copy', 64)).toBe(64)
  })

  it('lets a shop layout\'s save be larger than the default', () => {
    expect(bodyLimitOf(LARGE_BODIES, 'PUT', '/c/nuk/admin/branches/b1/layout', 64)).toBe(LAYOUT_MAX_BODY_BYTES)
    expect(bodyLimitOf(LARGE_BODIES, 'GET', '/c/nuk/admin/branches/b1/layout', 64)).toBe(64)
    expect(bodyLimitOf(LARGE_BODIES, 'PUT', '/c/nuk/admin/branches/b1/layout/history', 64)).toBe(64)
    expect(bodyLimitOf(LARGE_BODIES, 'POST', '/c/nuk/admin/branches/b1/tables', 64)).toBe(64)
    expect(bodyLimitOf(LARGE_BODIES, 'PUT', '/c//admin/branches/b1/layout', 64)).toBe(64)
  })
})

describe('intParam', () => {
  it('takes the query string\'s text and the client\'s numbers alike', () => {
    expect(v.parse(intParam(1, 10), '3')).toBe(3)
    expect(v.parse(intParam(1, 10), 3)).toBe(3)
    expect(v.safeParse(intParam(1, 10), 2.5).success).toBe(false)
  })
})

describe('Staff list query validation', () => {
  it('keeps blank and omitted roles absent, applies defaults, and reads digits on the wire', () => {
    expect(v.parse(staffListQuerySchema, {})).toEqual({ page: 1, pageSize: 20 })
    expect(v.parse(staffListQuerySchema, { role: '' }).role).toBeUndefined()
    for (const role of STAFF_ROLE_FILTERS) {
      expect(v.parse(staffListQuerySchema, { role, page: '002', pageSize: '100' })).toEqual({ role, page: 2, pageSize: 100 })
    }
  })

  it.each([{ role: 'owner' }, { role: ' ' }, { page: '0' }, { page: '100001' }, { pageSize: '' }, { pageSize: '101' }, { pageSize: '2.5' }, { pageSize: '2.0' }])('rejects %j', (query) => {
    expect(v.safeParse(staffListQuerySchema, query).success).toBe(false)
  })
})

describe('pathParams', () => {
  it('reads only the path\'s own segments', () => {
    expect(pathParams('/c/{slug}/admin/cafe', '/c/nuk/admin/cafe')).toEqual({ slug: 'nuk' })
    expect(pathParams('/c/{slug}/admin/items/{itemId}', '/c/my%20cafe/admin/items/abc')).toEqual({ slug: 'my cafe', itemId: 'abc' })
    expect(pathParams('/platform/overview', '/platform/overview')).toEqual({})
  })

  it('keeps a segment with a broken % code as it was sent: it names nothing', () => {
    expect(pathParams('/c/{slug}/admin/items/{itemId}', '/c/nuk%zz/admin/items/%E0%A4%A')).toEqual({ slug: 'nuk%zz', itemId: '%E0%A4%A' })
  })
})

describe('toApiError', () => {
  it('keeps our own errors as they are', () => {
    const error = createError({ statusCode: 409, data: { code: 'VERSION_CONFLICT', message: 'x' } })
    expect(toApiError(error)).toBe(error)
  })

  it('turns a refused input into VALIDATION_FAILED with messages per field path, like readValidBody', () => {
    const cause = new ValidationError({ message: 'Input validation failed', issues: [
      { message: 'Required', path: [{ key: 'name' }] },
      { message: 'Max 80 characters', path: ['variations', 0, 'name'] },
    ] })
    const error = toApiError(new ORPCError('BAD_REQUEST', { cause })) as { statusCode: number, data: unknown }
    expect(error.statusCode).toBe(400)
    expect(error.data).toEqual({ code: 'VALIDATION_FAILED', message: 'Some of the submitted data is invalid.', fieldErrors: { 'name': ['Required'], 'variations.0.name': ['Max 80 characters'] } })
  })

  it.each(['constructor', 'toString', '__proto__'])('answers 400 for a field named %s, naming it', (name) => {
    const cause = new ValidationError({ message: 'Input validation failed', issues: [{ message: 'Unknown', path: [name] }] })
    const error = toApiError(new ORPCError('BAD_REQUEST', { cause })) as { statusCode: number, data: { fieldErrors: object } }
    expect(error.statusCode).toBe(400)
    expect(Object.entries(error.data.fieldErrors)).toEqual([[name, ['Unknown']]])
  })

  it('leaves a broken output or a bug to answer 500', () => {
    const bug = new ORPCError('INTERNAL_SERVER_ERROR')
    expect(toApiError(bug)).toBe(bug)
  })
})

describe('the OpenAPI document', () => {
  it('describes every procedure, at its method and path', async () => {
    const { apiDocument } = await import('#server/orpc/openapi')
    const document = await apiDocument('http://localhost')
    const operations = Object.entries(document.paths ?? {}).flatMap(([path, item]) =>
      Object.keys(item as object).filter(key => ['get', 'post', 'put', 'patch', 'delete'].includes(key)).map(method => `${method.toUpperCase()} ${path}`))
    expect(operations.sort()).toEqual(all.map(entry => `${entry.method} ${entry.path}`).sort())
  })

  /** Every `$ref` in a document that names nothing in it. */
  function brokenReferences(document: unknown): string[] {
    const found: string[] = []
    const visit = (node: unknown) => {
      if (typeof node !== 'object' || node === null) return
      const reference = (node as { $ref?: unknown }).$ref
      if (typeof reference === 'string') {
        const target = reference.startsWith('#/')
          ? reference.slice(2).split('/').reduce<unknown>((at, key) => (at as Record<string, unknown> | undefined)?.[decodeURIComponent(key).replaceAll('~1', '/').replaceAll('~0', '~')], document)
          : undefined
        if (target === undefined) found.push(reference)
      }
      Object.values(node).forEach(visit)
    }
    visit(document)
    return found
  }

  it('has no reference that leads nowhere, also in the menu\'s categories inside categories', async () => {
    const { apiDocument } = await import('#server/orpc/openapi')
    const document = await apiDocument('http://localhost')
    expect(brokenReferences(document)).toEqual([])
    expect(JSON.stringify(document)).not.toContain('$defs')
    const menu = document.paths?.['/c/{slug}/public/menu']?.get?.responses?.['200']
    const nested = 'content.application/json.schema.properties.categories.items.properties.categories.items.$ref'
    const reference = nested.split('.').reduce<unknown>((at, key) => (at as Record<string, unknown>)[key], menu) as string
    expect(reference).toMatch(/^#\/components\/schemas\/Recursive\d+$/)
    expect(document.components?.schemas?.[reference.split('/').at(-1)!]).toMatchObject({ properties: { categories: { items: { $ref: reference } } } })
    // The menu's definition is added, the shared error body stays.
    expect(document.components?.schemas?.ApiError).toBeDefined()
  })

  it('keeps several recursive schemas apart, each converted on its own', async () => {
    const { shareDefinitions } = await import('#server/orpc/openapi')
    const recursive = (name: string) => ({ type: 'array', items: { $ref: '#/$defs/0' }, $defs: { 0: { title: name, items: { $ref: '#/$defs/1' } }, 1: { title: `${name} part`, items: { $ref: '#/$defs/0' } } } })
    const schemas = {}
    const document = { first: shareDefinitions(recursive('first'), schemas), second: shareDefinitions(recursive('second'), schemas), components: { schemas } }
    expect(brokenReferences(document)).toEqual([])
    expect(document.second).toEqual({ type: 'array', items: { $ref: '#/components/schemas/Recursive3' } })
    expect(schemas).toMatchObject({ Recursive1: { title: 'first' }, Recursive2: { items: { $ref: '#/components/schemas/Recursive1' } }, Recursive3: { title: 'second' }, Recursive4: { items: { $ref: '#/components/schemas/Recursive3' } } })
    expect(brokenReferences({ ...document, components: {} })).not.toEqual([])
  })

  it('documents Staff list choices, empty role behavior, and integer pagination bounds and defaults', async () => {
    const { apiDocument } = await import('#server/orpc/openapi')
    const { paths } = await apiDocument('http://localhost')
    const parameters = paths?.['/c/{slug}/admin/staff']?.get?.parameters
    expect(parameters).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'role', in: 'query', required: undefined, allowEmptyValue: true, schema: expect.objectContaining({ type: 'string', enum: ['', ...STAFF_ROLE_FILTERS] }) }),
      expect.objectContaining({ name: 'page', in: 'query', required: undefined, allowEmptyValue: false, schema: expect.objectContaining({ type: 'integer', minimum: 1, maximum: 100_000, default: 1, anyOf: undefined }) }),
      expect.objectContaining({ name: 'pageSize', in: 'query', required: undefined, allowEmptyValue: false, schema: expect.objectContaining({ type: 'integer', minimum: 1, maximum: 100, default: 20, anyOf: undefined }) }),
    ]))
  })

  it('applies the same documentation to shared filters and pagination on another list', async () => {
    const { apiDocument } = await import('#server/orpc/openapi')
    const { paths } = await apiDocument('http://localhost')
    expect(paths?.['/platform/accounts']?.get?.parameters).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'kind', in: 'query', required: false, allowEmptyValue: true, schema: expect.objectContaining({ type: 'string', enum: ['', ...ACCOUNT_KINDS] }) }),
      expect.objectContaining({ name: 'pageSize', in: 'query', required: false, allowEmptyValue: false, schema: expect.objectContaining({ type: 'integer', minimum: 1, maximum: 100, default: 20 }) }),
    ]))
  })

  it('documents a required positive integer version on every DELETE query', async () => {
    const { apiDocument } = await import('#server/orpc/openapi')
    const { paths } = await apiDocument('http://localhost')
    for (const { path } of all.filter(entry => entry.method === 'DELETE')) {
      const parameters = paths?.[path]?.delete?.parameters
      expect(parameters, path).toEqual(expect.arrayContaining([expect.objectContaining({
        name: 'version', in: 'query', required: true, allowEmptyValue: false,
        schema: expect.objectContaining({ type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER, anyOf: undefined }),
      })]))
    }
  })

  it('describes the error envelope and applies session authentication only to protected surfaces', async () => {
    const { apiDocument } = await import('#server/orpc/openapi')
    const document = await apiDocument('http://localhost')
    expect(document.components?.securitySchemes).toMatchObject({
      session: { type: 'apiKey', in: 'cookie', name: 'better-auth.session_token' },
      secureSession: { type: 'apiKey', in: 'cookie', name: '__Secure-better-auth.session_token' },
    })
    for (const [path, item] of Object.entries(document.paths ?? {})) {
      const protectedRoute = /^\/(?:c\/\{slug\}\/(?:admin|counter|shop)|platform|me)\//.test(path)
      for (const operation of [item?.get, item?.post, item?.patch, item?.put, item?.delete]) {
        if (!operation) continue
        expect(operation.responses.default).toMatchObject({
          content: { 'application/json': { schema: { $ref: '#/components/schemas/ApiError' } } },
        })
        expect(operation.security).toEqual(protectedRoute ? [{ session: [] }, { secureSession: [] }] : undefined)
        expect(Boolean(operation.responses['401'])).toBe(protectedRoute)
      }
    }
    expect(document.paths?.['/c/{slug}/admin/cafe']?.patch?.responses['409']).toBeDefined()
  })

  it('describes order creation and replay with the same response body', async () => {
    const { apiDocument } = await import('#server/orpc/openapi')
    const document = await apiDocument('http://localhost')
    const responses = document.paths?.['/c/{slug}/shop/orders']?.post?.responses
    expect(responses?.['200']).toMatchObject({ description: expect.stringContaining('replayed') })
    expect(responses?.['201']).toMatchObject({ content: { 'application/json': { schema: { type: 'object' } } } })
    expect(responses?.['200']).toMatchObject({ content: (responses?.['201'] as { content: unknown }).content })
    expect(responses?.['409']).toBeDefined()
  })

  it('documents checkout, counter payment and refund errors with examples in our HTTP envelope', async () => {
    const { apiDocument } = await import('#server/orpc/openapi')
    const { paths } = await apiDocument('http://localhost')
    const cases = {
      '/c/{slug}/shop/orders': { 400: ['VALIDATION_FAILED'], 409: ['PRICES_CHANGED'], 422: ['IDEMPOTENCY_MISMATCH'] },
      '/c/{slug}/counter/{branchId}/orders/{orderId}/pay': { 400: ['VALIDATION_FAILED'], 403: ['OWN_ORDER_PAYMENT'], 409: ['ORDER_CHANGED', 'PAYMENT_EXPIRED', 'NO_EXCHANGE_RATE', 'EXCHANGE_RATE_CHANGED', 'KHQR_CHARGE_INVALID'], 422: ['IDEMPOTENCY_MISMATCH'] },
      '/c/{slug}/admin/branches/{branchId}/orders/{orderId}/refund': { 400: ['VALIDATION_FAILED'], 409: ['ORDER_CHANGED', 'ORDER_NOT_REFUNDABLE', 'REFUND_TOO_LATE'], 422: ['IDEMPOTENCY_MISMATCH'] },
    }

    for (const [path, statuses] of Object.entries(cases)) {
      const responses = paths?.[path]?.post?.responses
      expect(responses?.default).toMatchObject({ content: { 'application/json': { schema: { $ref: '#/components/schemas/ApiError' } } } })
      for (const [status, codes] of Object.entries(statuses)) {
        const statusCode = Number(status)
        const response = responses?.[status]
        const schema = response && 'content' in response ? response.content?.['application/json']?.schema : undefined
        expect(schema, `${path} ${status}`).toMatchObject({
          required: ['statusCode', 'message', 'data'],
          properties: {
            statusCode: { type: 'integer', const: statusCode },
            message: { type: 'string' },
            data: { required: ['code', 'message'], properties: { code: { type: 'string' }, message: { type: 'string' }, fieldErrors: { type: 'object' }, requestId: { type: 'string' } } },
          },
          examples: expect.arrayContaining(codes.map(code => expect.objectContaining({
            statusCode, message: expect.any(String), data: { code, message: expect.any(String) },
          }))),
        })
        expect(schema).not.toHaveProperty('properties.data.properties.code.enum')
        expect(schema).not.toHaveProperty('properties.data.properties.code.const')
      }
    }
    expect(paths?.['/c/{slug}/shop/orders']?.post?.responses['409']).not.toHaveProperty(['content', 'application/json', 'schema', 'examples'],
      expect.arrayContaining([expect.objectContaining({ data: expect.objectContaining({ code: 'IDEMPOTENCY_MISMATCH' }) })]))
  })

  it('documents checkout limits by operation, including Retry-After', async () => {
    const { apiDocument } = await import('#server/orpc/openapi')
    const { paths } = await apiDocument('http://localhost')
    const placement = paths?.['/c/{slug}/shop/orders']
    const quote = paths?.['/c/{slug}/public/checkout/quote']?.post
    for (const operation of [placement?.post, quote]) {
      expect(operation?.responses['429']).toMatchObject({
        headers: { 'Retry-After': { schema: { type: 'integer' } } },
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ApiError' } } },
      })
    }
    expect(placement?.post?.responses['422']).toBeDefined()
    expect(placement?.get?.responses['429']).toBeUndefined()
    expect(paths?.['/c/{slug}/shop/orders/{orderId}']?.get?.responses['429']).toBeUndefined()
  })

  it('describes stored layout responses while leaving older drawings unchanged', async () => {
    const { apiDocument } = await import('#server/orpc/openapi')
    const document = await apiDocument('http://localhost')
    for (const [path, methods] of Object.entries({
      '/c/{slug}/public/explore/branches/{branchId}': ['get'],
      '/c/{slug}/admin/branches/{branchId}/layout': ['get', 'put'],
      '/c/{slug}/admin/branches/{branchId}/layout/history/{version}': ['get'],
      '/c/{slug}/admin/furniture-looks': ['get', 'post'],
      '/c/{slug}/admin/furniture-looks/{lookId}': ['patch'],
      '/c/{slug}/admin/item-looks': ['get', 'post'],
      '/c/{slug}/admin/item-looks/{lookId}': ['patch'],
      '/c/{slug}/admin/layout-groups': ['get', 'post'],
    } as const)) {
      for (const method of methods) {
        expect(document.paths?.[path]?.[method]?.responses['200'], `${method} ${path}`).toMatchObject({
          content: { 'application/json': { schema: { type: expect.stringMatching(/^(array|object)$/) } } },
        })
      }
    }
    const olderDrawing = { floors: [{ id: 'legacy', name: 'Older floor', height: 500 }], placements: [] }
    expect(await publicExploreLayoutOutput['~standard'].validate(olderDrawing)).toEqual({ value: olderDrawing })
  })
})

// The counter (D101, D198): a branch's procedures check the caller's role at the path's branch,
// never a cafe-wide permission (which members don't have, and which would ignore the branch), and
// read the session only through that check (a day from sign-in, D243).
describe('counter procedures', () => {
  const counter = all.filter(entry => entry.name.startsWith('counter.') && entry.name !== 'counter.session.get')

  it.each(counter.map(entry => [entry.name]))('%s checks the role at the path\'s branch', (name) => {
    const source = chain(name)
    expect(source).toContain('.use(branch(')
    expect(source).not.toMatch(/requirePermission\(|\badmin\(|getUserSession\(/)
    expect(all.find(entry => entry.name === name)!.path).toMatch(/^\/c\/\{slug\}\/counter\/\{branchId\}\//)
  })

  it('give managers their tools with their own permissions, and the branch from the path (D198)', () => {
    const tools = counter.filter(entry => /^counter\.(tables|reports)\./.test(entry.name))
    expect(tools.map(entry => entry.name).sort()).toEqual([
      'counter.reports.branches', 'counter.reports.items', 'counter.reports.orders.get', 'counter.reports.orders.list', 'counter.reports.summary',
      'counter.tables.archive', 'counter.tables.create', 'counter.tables.list', 'counter.tables.restore', 'counter.tables.rotateQr', 'counter.tables.update',
    ])
    for (const { name } of tools) {
      const source = chain(name)
      const reports = name.startsWith('counter.reports.')
      expect(source).toContain(reports ? 'branch({ report: [\'read\'] })' : 'branch({ table: [')
      // A report's branch is the checked one, whatever the query says; a detail is scoped to it.
      if (reports && name !== 'counter.reports.branches') expect(source).toContain('branchId: context.actor.branchId')
    }
  })

  // "Last active here" (D248): the counter's session check records the visit after letting the person in.
  it('counter.session.get records the visit after the session check', () => {
    const source = chain('counter.session.get')
    expect(source.indexOf('workspaceSession(')).toBeGreaterThan(-1)
    expect(source.indexOf('recordWorkspaceVisit(')).toBeGreaterThan(source.indexOf('workspaceSession('))
  })
})

// The customer site's signed-in surface (D99, D156): a customer or a guest, their own orders only.
describe('shop procedures', () => {
  it.each(all.filter(entry => entry.name.startsWith('shop.')).map(entry => [entry.name]))('%s checks who is signed in', (name) => {
    expect(chain(name)).toMatch(/\.use\((signedIn|customer)\(\)\)/)
  })
})

// Actions that must never apply twice (architecture.md → Idempotency): the contract documents the
// header exactly where the server requires it, after the access check.
describe('idempotent procedures', () => {
  const requiringKey = implemented.filter(entry => entry.source.includes('.use(idempotencyKey())')).map(entry => entry.name).sort()

  it('requires a key in the client and OpenAPI exactly where the server reads it', async () => {
    const { apiDocument } = await import('#server/orpc/openapi')
    const document = await apiDocument('http://localhost')
    const documented = Object.values(document.paths ?? {}).flatMap(item =>
      [item?.get, item?.post, item?.patch, item?.put, item?.delete]
        .filter(operation => operation?.parameters?.some(parameter => 'name' in parameter && parameter.name === 'Idempotency-Key' && parameter.in === 'header' && parameter.required))
        .map(operation => operation?.operationId),
    ).sort()
    expect(all.filter(entry => entry.requiresIdempotencyKey).map(entry => entry.name).sort()).toEqual(requiringKey)
    expect(documented).toEqual(requiringKey)
    expect(requiringKey).toEqual(['admin.branches.create', 'admin.items.create', 'admin.khqr.reviews.recordReturn', 'admin.menuDesigns.copy', 'admin.menuDesigns.create', 'admin.promotions.create', 'admin.promotions.posts.create', 'admin.reports.orders.refund', 'admin.reports.send', 'admin.staff.create', 'admin.tables.create', 'cafeRequests.create', 'counter.orders.cancel', 'counter.orders.complete', 'counter.orders.create', 'counter.orders.pay', 'counter.orders.ready', 'counter.tables.create', 'platform.tenants.create', 'platform.tenants.owners.add', 'platform.tenants.owners.transfer', 'shop.orders.cancel', 'shop.orders.place'])
  })

  it.each(requiringKey.map(name => [name]))('%s reads the key after the access check', (name) => {
    const source = chain(name)
    expect(source.indexOf('.use(idempotencyKey())')).toBeGreaterThan(Math.max(source.indexOf('.use(branch('), source.indexOf('.use(customer())'), source.indexOf('.use(admin('), source.indexOf('.use(platform(')))
  })
})

// A report's CSV (D111): the file as the browser saves it, with the headers the file routes sent.
describe('textFileDownload', () => {
  const contract = {
    csv: oc.route({ method: 'GET', path: '/report.csv', outputStructure: 'detailed' }).output(textFileDownload('text/csv; charset=utf-8')),
  }
  const os = implement(contract)
  const router = os.router({
    csv: os.csv.handler(() => ({
      headers: { 'content-disposition': 'attachment; filename="riverside-2026-11-30-summary.csv"', 'cache-control': 'no-store' },
      body: new File(['\uFEFFSection,Measure\r\n'], 'riverside-2026-11-30-summary.csv', { type: 'text/csv; charset=utf-8' }),
    })),
  })

  it('answers the file\'s bytes with its type, as an attachment, never cached', async () => {
    const { response } = await new OpenAPIHandler(router).handle(new Request('http://localhost/report.csv'))
    expect(response!.status).toBe(200)
    expect(response!.headers.get('content-type')).toBe('text/csv; charset=utf-8')
    expect(response!.headers.get('content-disposition')).toBe('attachment; filename="riverside-2026-11-30-summary.csv"')
    expect(response!.headers.get('cache-control')).toBe('no-store')
    const bytes = new Uint8Array(await response!.arrayBuffer())
    expect([...bytes.subarray(0, 3)]).toEqual([0xEF, 0xBB, 0xBF])
  })

  it('answers a file named in Khmer', async () => {
    const filename = 'ភ្នំពេញ-2026-11-30-summary.csv'
    const khmer = os.router({
      csv: os.csv.handler(() => csvDownload({ filename, csv: 'Section' })),
    })
    const { response } = await new OpenAPIHandler(khmer).handle(new Request('http://localhost/report.csv'))
    expect(response!.status).toBe(200)
    expect(decodeURIComponent(response!.headers.get('content-disposition')!.split('filename*=UTF-8\'\'')[1]!)).toBe(filename)
  })

  it('is documented as the file\'s media type', async () => {
    const { apiDocument } = await import('#server/orpc/openapi')
    const document = await apiDocument('http://localhost')
    const content = (document.paths?.['/c/{slug}/admin/reports/summary.csv'] as { get: { responses: Record<string, { content: Record<string, unknown>, headers?: Record<string, unknown> }> } }).get.responses['200']!
    expect(Object.keys(content.content)).toEqual(['text/csv; charset=utf-8'])
    expect(Object.keys(content.headers ?? {})).toEqual(expect.arrayContaining(['content-disposition', 'cache-control']))
  })
})
