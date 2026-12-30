import type { H3Event } from 'h3'
import { clientAddress } from '#server/utils/client-address'
import { fileRouteCostGroup } from '#server/utils/cost-groups'
import type { CostGroup } from '#server/utils/cost-groups'
import { apiError, ErrorCodes } from '#server/utils/errors'
import { log } from '#server/utils/log'

/**
 * Rate limits per client address: every page the Worker renders (D321, D327), photos (`/media/**`),
 * who is signed in (`/api/auth/get-session`), making a guest, the public API and placing orders (a cafe's `/api/c/<slug>/public/**`, the global table scan
 * `/api/tables/**`, a cafe's profile `/api/cafes/**`, browser reports `/api/client-errors` and
 * leaked-password ranges `/api/password-ranges/**`, D121, D140, D143, D149, D210), counted with
 * Cloudflare's Workers rate-limit bindings. The first rule whose prefix matches applies. Limits are
 * generous on purpose: customers in the cafe share its Wi-Fi, so one address can be many people.
 * A rule's numbers live in the Worker's configuration (nuxt.config.ts → `ratelimits`).
 *
 * Where no binding exists (the dev server, tests, the e2e build), nothing is limited; a deployed
 * Worker without one says so in its log. Cloudflare
 * counts per location and lets a few requests past a limit: this bounds abuse, it isn't a quota.
 */
// `/api/health` stays outside on purpose (D244): the watchdog Worker calls it from outside the zone,
// and Cloudflare gives every such Worker request one shared address (`2a06:98c0:3600::103`), so a
// limit keyed on it would let anyone's Worker make the watchdog report production down.
export const RATE_LIMIT_RULES = [
  { prefix: '/media/', binding: 'RATE_LIMIT_MEDIA' },
  // Read on every page load (D327), so generous: the browser treats a refusal as "try again", never as signed out.
  { prefix: '/api/auth/get-session', exact: true, binding: 'RATE_LIMIT_SESSION' },
  // Place order without an account makes a guest (D156): never tighter than placing the order.
  { prefix: '/api/auth/sign-in/anonymous', exact: true, method: 'POST', binding: 'RATE_LIMIT_GUESTS' },
  // Deleting an account (D237): each try checks a password, so few a minute.
  { prefix: '/api/me/delete-account', exact: true, method: 'POST', binding: 'RATE_LIMIT_ACCOUNT' },
  // Confirming it's you before a dangerous change (D246): a password check too.
  { prefix: '/api/me/confirm', exact: true, method: 'POST', binding: 'RATE_LIMIT_ACCOUNT' },
  // Asking for a cafe (D288): emails the platform team, so few a minute.
  { prefix: '/api/me/cafe-requests', exact: true, method: 'POST', binding: 'RATE_LIMIT_ACCOUNT' },
  // Its address check, typed as the person types: public numbers like the menu's.
  { prefix: '/api/me/cafe-requests/slug-availability', exact: true, binding: 'RATE_LIMIT_PUBLIC' },
  // Placing an order, now that a guest can (D156): only the POST, never the order page's polling.
  { prefix: '/api/shop/orders', exact: true, method: 'POST', binding: 'RATE_LIMIT_ORDERS' },
  // Prices the whole order from the catalog: the costliest public call.
  { prefix: '/api/public/checkout/quote', binding: 'RATE_LIMIT_QUOTE' },
  { prefix: '/api/public/', binding: 'RATE_LIMIT_PUBLIC' },
  { prefix: '/api/tables/', binding: 'RATE_LIMIT_PUBLIC' },
  // A cafe's name and logo (D143): public like the menu.
  { prefix: '/api/cafes/', binding: 'RATE_LIMIT_PUBLIC' },
  // Browser error reports (D149): their traffic cannot spend the public menu budget.
  { prefix: '/api/client-errors', exact: true, method: 'POST', binding: 'RATE_LIMIT_CLIENT_ERRORS' },
  // The new-password checklist's leaked-password ranges (D210): public, and each one calls Have I Been Pwned.
  { prefix: '/api/password-ranges/', binding: 'RATE_LIMIT_PUBLIC' },
  { prefix: '/api/account/providers', exact: true, binding: 'RATE_LIMIT_PUBLIC' },
] as const satisfies readonly { prefix: string, exact?: boolean, method?: string, binding: string }[]

/**
 * Everything outside `/api/` that no rule names (D327): a page, also an unknown address, which renders
 * one. Built files (`/_nuxt/**`) are served before the Worker and never get here.
 */
const PAGE_RULE = { binding: 'RATE_LIMIT_PAGES' } as const

/** The rule for a request: the first whose prefix (and method, when it names one) matches, else the pages'. */
export function rateLimitRule(path: string, method: string) {
  const named = rateLimitPath(path)
  return RATE_LIMIT_RULES.find(rule => ('exact' in rule && rule.exact ? named === rule.prefix : named.startsWith(rule.prefix)) && (!('method' in rule) || rule.method === method))
    ?? (/^\/api(?:\/|$)/.test(named) ? undefined : PAGE_RULE)
}

/**
 * A path as the rules name it: a cafe's prefix dropped (`/api/c/nuk/public/menu` → `/api/public/menu`),
 * so every cafe shares one set of rules and each address's count covers them all.
 */
export function rateLimitPath(path: string): string {
  return path.split(/[?#]/, 1)[0]!.replace(/\/+$/, '').replace(/^\/api\/c\/[^/]+(?=\/)/, '/api')
}

/**
 * The signed-in reads with a limit of their own (D321), counted per account: a cafe's staff share one
 * address. Our access checks (`server/utils/access.ts`) apply them once they know who is asking. Well
 * above normal use: one counter screen asks about 10 times a minute, and one account may run many.
 */
export const ACCOUNT_RATE_LIMIT_RULES = [
  { path: /^\/api\/shop\/orders$/, binding: 'RATE_LIMIT_MY_ORDERS' },
  { path: /^\/api\/counter\/[^/]+\/(?:orders|orders\/finished|sold-out)$/, binding: 'RATE_LIMIT_COUNTER' },
  // Overview (`reports/today`), the reports and their CSV files, on the admin and the counter.
  { path: /^\/api\/(?:admin|counter\/[^/]+)\/reports\//, binding: 'RATE_LIMIT_REPORTS' },
  { path: /^\/api\/platform\/(?:overview|activity|health)$/, binding: 'RATE_LIMIT_CONSOLE' },
] as const satisfies readonly { path: RegExp, binding: string }[]

/** Every other signed-in request, by its cost group (D325): one count for all ordinary work. */
const GROUP_LIMITS = {
  ordinary: 'RATE_LIMIT_ACCOUNT_REQUESTS',
  heavyRead: 'RATE_LIMIT_ACCOUNT_REQUESTS',
  save: 'RATE_LIMIT_ACCOUNT_REQUESTS',
  order: 'RATE_LIMIT_ACCOUNT_REQUESTS',
  upload: 'RATE_LIMIT_UPLOADS',
  message: 'RATE_LIMIT_MESSAGES',
} as const satisfies Record<Exclude<CostGroup, 'counter'>, string>

/**
 * The limit a signed-in request counts in: a read's own rule first, then its group's. A `counter`
 * write counts in none, so no limit can stop a payment, a refund or a return (D325); a `counter`
 * read shares the counter lists' limit, never the one the same account's admin work uses.
 */
export function accountRateLimit(group: CostGroup | undefined, path: string, method: string) {
  const read = method === 'GET' || method === 'HEAD'
  const named = rateLimitPath(path)
  const own = read ? ACCOUNT_RATE_LIMIT_RULES.find(rule => rule.path.test(named)) : undefined
  if (own) return own.binding
  if (group === 'counter') return read ? 'RATE_LIMIT_COUNTER' : undefined
  return group && GROUP_LIMITS[group]
}

export type RateLimitBinding = (typeof RATE_LIMIT_RULES)[number]['binding'] | typeof PAGE_RULE['binding'] | (typeof ACCOUNT_RATE_LIMIT_RULES)[number]['binding'] | (typeof GROUP_LIMITS)[keyof typeof GROUP_LIMITS]

/** Cloudflare's binding (`env.X.limit({ key })`); a stand-in in tests. */
export interface RateLimiter {
  limit: (options: { key: string }) => Promise<{ success: boolean }>
}

export interface RateLimitRequest {
  path: string
  method?: string
  /** `cf-connecting-ip`: set by Cloudflare, a client can't forge it. */
  address: string | undefined
  limiters: RateLimiters
}

type RateLimiters = Partial<Record<RateLimitBinding, RateLimiter>>
type RateLimitOutcome = { checked: boolean, limited: RateLimitBinding | null }

/** `limited` names the binding that refused; `checked` false when no rule, binding or address applied. */
export async function checkRateLimit(request: RateLimitRequest): Promise<RateLimitOutcome> {
  return count(request.limiters, rateLimitRule(request.path, request.method ?? 'GET')?.binding, clientAddress(request.address))
}

/** The same for a signed-in request, counted by the account. */
export async function checkAccountRateLimit(request: { group: CostGroup | undefined, path: string, method: string, userId: string, limiters: RateLimiters }): Promise<RateLimitOutcome> {
  return count(request.limiters, accountRateLimit(request.group, request.path, request.method), request.userId)
}

/** No key means nobody to count: those requests must never share one count. */
async function count(limiters: RateLimiters, binding: RateLimitBinding | undefined, key: string | undefined): Promise<RateLimitOutcome> {
  const limiter = binding ? limiters[binding] : undefined
  if (!binding || !limiter || !key) return { checked: false, limited: null }
  const { success } = await limiter.limit({ key })
  return { checked: true, limited: success ? null : binding }
}

export const rateLimited = (who: 'connection' | 'account' = 'connection') =>
  apiError(429, ErrorCodes.RATE_LIMITED, `Too many requests from your ${who}. Wait a minute and try again.`)

const limitersOf = (event: H3Event) => (event.context.cloudflare as { env?: RateLimiters } | undefined)?.env

/** The middleware's work: refuses with 429 when over the limit; a broken limiter lets the request through. */
export async function enforceRateLimit(event: H3Event) {
  const limiters = limitersOf(event)
  if (!limiters) return
  const address = getHeader(event, 'cf-connecting-ip')
  // Cloudflare always sends one, so the log should never have this line.
  if (!clientAddress(address)) log('warn', 'No client address; request not rate limited', {}, event)
  warnWhenMissing(event, limiters, rateLimitRule(event.path, event.method)?.binding)
  await refuseWhenLimited(event, 'connection', () => checkRateLimit({ path: event.path, method: event.method, address, limiters }))
}

/**
 * Counts a signed-in request once, whichever access checks it passes. The API's handler puts a
 * procedure's group in the context; a file route's comes from its address.
 */
export async function enforceAccountRateLimit(event: H3Event, userId: string) {
  const limiters = limitersOf(event)
  if (!limiters || event.context.accountCounted) return
  event.context.accountCounted = true
  const group = (event.context.costGroup as CostGroup | undefined) ?? fileRouteCostGroup(event.method, event.path)
  warnWhenMissing(event, limiters, accountRateLimit(group, event.path, event.method))
  await refuseWhenLimited(event, 'account', () => checkAccountRateLimit({ group, path: event.path, method: event.method, userId, limiters }))
}

const missingLimits = new Set<RateLimitBinding>()

/**
 * A limit the deployed Worker has no binding for: its requests pass, so say it once per limit and
 * Worker instance (D327). `scripts/check-release.mjs` stops such a build before it is deployed.
 */
function warnWhenMissing(event: H3Event, limiters: RateLimiters, binding: RateLimitBinding | undefined) {
  if (import.meta.dev || !binding || limiters[binding] || missingLimits.has(binding)) return
  missingLimits.add(binding)
  log('warn', 'Rate limit missing; requests not limited', { binding }, event)
}

async function refuseWhenLimited(event: H3Event, who: 'connection' | 'account', check: () => Promise<RateLimitOutcome>) {
  let outcome: RateLimitOutcome
  try {
    outcome = await check()
  }
  catch (error) {
    log('warn', 'Rate limiter unavailable; request allowed', { error: String(error) }, event)
    return
  }
  if (outcome.limited) {
    log('info', 'Rate limited', { binding: outcome.limited }, event)
    setResponseHeader(event, 'Retry-After', 60)
    throw rateLimited(who)
  }
}
