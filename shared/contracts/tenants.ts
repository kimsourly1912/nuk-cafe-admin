import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { idempotent, nameSchema, nullableString, optionalEnumParam, optionalParam, optionalTextSchema, pageQuerySchema, pageSchema, pathIdParam, versionSchema, withPath, withPathPipe } from './common'
import { phoneSchema } from './phone'
import { PLAN_FILTERS, planLocksSchema, planPreviewQuerySchema, tenantPlanSchema, updateTenantPlanSchema } from './plans'
import { tenantSupportSchema } from './support'

/**
 * The platform console (`/api/platform/tenants`, step T2a, D142): super admins create cafes
 * (tenants, D134) with their first branch and owner, pause and resume them, and change their web
 * address. A super admin sees a cafe's usage numbers, never its menu, orders or customers.
 */

export const SLUG_MIN = 3
export const SLUG_MAX = 40

/**
 * Addresses no cafe may take: the platform's own paths, and names a later move to subdomains
 * (`<slug>.example.com`) would need (multi-tenant plan → Address scheme).
 */
export const RESERVED_SLUGS = new Set([
  'about', 'account', 'admin', 'api', 'app', 'assets', 'auth', 'billing', 'blog', 'c', 'cafe', 'cafes',
  'counter', 'dashboard', 'docs', 'help', 'login', 'mail', 'new', 'platform', 'root', 'sign-in',
  'sign-up', 'signin', 'signup', 'static', 'status', 'support', 'system', 'table', 'www',
])

/** A cafe's web address, `/c/<slug>`: lowercase letters, digits and single dashes. */
export const slugSchema = v.pipe(
  v.string(),
  v.trim(),
  v.toLowerCase(),
  v.minLength(SLUG_MIN, `At least ${SLUG_MIN} characters`),
  v.maxLength(SLUG_MAX, `At most ${SLUG_MAX} characters`),
  v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and single dashes, starting and ending with a letter or number'),
  v.check(slug => !RESERVED_SLUGS.has(slug), 'This address is reserved'),
)

/** A suggested address from a cafe's name: "Brown Bean Café" → "brown-bean-cafe". */
export function slugFromName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/, '')
}

export const TENANT_STATUSES = ['active', 'suspended'] as const
export type TenantStatus = typeof TENANT_STATUSES[number]

const emailSchema = v.pipe(v.string(), v.trim(), v.toLowerCase(), v.minLength(1, 'Email is required'), v.email('Must be a valid email address'), v.maxLength(254))

export const OWNER_KINDS = ['existing', 'new'] as const
export type OwnerKind = typeof OWNER_KINDS[number]

/** An account's id as a page address or a lookup carries it: never a password or another secret. */
export const accountIdSchema = v.pipe(v.string(), v.trim(), v.uuid())

/**
 * The first owner (D146, D185): an existing account (a registered customer, branch staff or an
 * owner of other cafes; it keeps its password, profile and other access) or a new person, who gets
 * a new account with a temporary password. Only the id of an existing account is taken: its name
 * and email come from the account itself.
 */
export const newCafeOwnerSchema = v.variant('kind', [
  v.object({
    kind: v.literal('existing'),
    userId: v.pipe(v.string('Choose an account'), v.trim(), v.minLength(1, 'Choose an account'), v.maxLength(64)),
  }),
  v.object({
    kind: v.literal('new'),
    name: nameSchema(100, 'Name'),
    email: emailSchema,
  }),
])
export type NewCafeOwner = v.InferOutput<typeof newCafeOwnerSchema>

/** `POST /api/platform/tenants`: the cafe, its first branch and its first owner, in one save. */
export const createTenantSchema = v.object({
  name: nameSchema(80, 'Cafe name'),
  slug: slugSchema,
  branchName: nameSchema(100, 'Branch name'),
  /** An IANA zone (`Asia/Phnom_Penh`); the server checks it's known. */
  timezone: v.pipe(v.string(), v.trim(), v.minLength(1, 'Time zone is required'), v.maxLength(64)),
  owner: newCafeOwnerSchema,
})
export type CreateTenantInput = v.InferOutput<typeof createTenantSchema>

export const OWNER_SEARCH_MIN = 2

/** `GET /api/platform/owner-candidates?search=`: a name or email, at least two characters. */
export const ownerSearchQuerySchema = v.object({
  search: v.pipe(v.string(), v.trim(), v.minLength(OWNER_SEARCH_MIN, `Type at least ${OWNER_SEARCH_MIN} characters`), v.maxLength(100)),
})
export type OwnerSearchQuery = v.InferOutput<typeof ownerSearchQuerySchema>

/** `GET /api/platform/slug-availability?slug=`: an address that already passes the address rules. */
export const slugAvailabilityQuerySchema = v.object({ slug: slugSchema })

/** Whether no cafe has or had the address. Advisory: creating the cafe decides. */
export const slugAvailabilitySchema = v.object({
  slug: v.string(),
  available: v.boolean(),
})
export type SlugAvailability = v.InferOutput<typeof slugAvailabilitySchema>

/** The Cafes list's owner filter: `none` = cafes with no owner who can sign in (P2, D189). */
export const OWNER_FILTERS = ['none'] as const

export const tenantListQuerySchema = v.object({
  ...pageQuerySchema,
  search: optionalParam(v.pipe(v.string(), v.trim(), v.maxLength(100))),
  status: optionalEnumParam(TENANT_STATUSES),
  owner: optionalEnumParam(OWNER_FILTERS),
  /** Cafes whose plan needs a look (D328). */
  plan: optionalEnumParam(PLAN_FILTERS),
})
export type TenantListQuery = v.InferOutput<typeof tenantListQuerySchema>

/** `GET /platform/tenants/counts`: how many cafes each status holds, for the list's tabs. */
export const tenantCountsSchema = v.object({ active: v.number(), suspended: v.number() })
export type TenantCounts = v.InferOutput<typeof tenantCountsSchema>

export const SUSPEND_REASON_MAX = 200

/** `POST …/{id}/suspend`: why, shown to the platform team (customers see "Ordering is paused"). */
export const suspendTenantSchema = v.object({
  version: versionSchema,
  reason: nameSchema(SUSPEND_REASON_MAX, 'Reason'),
})
export type SuspendTenantInput = v.InferOutput<typeof suspendTenantSchema>

export const resumeTenantSchema = v.object({ version: versionSchema })
export type ResumeTenantInput = v.InferOutput<typeof resumeTenantSchema>

/** `POST …/{id}/slug`: the new address; the old one keeps redirecting to it. */
export const changeTenantSlugSchema = v.object({ version: versionSchema, slug: slugSchema })
export type ChangeTenantSlugInput = v.InferOutput<typeof changeTenantSlugSchema>

// --- Ownership (step P2, D189) ---

export const OWNERSHIP_REASON_MAX = 500

/** Why a super admin changed a cafe's owners: kept in the audit row, never shown to the cafe. */
const ownershipReasonSchema = nameSchema(OWNERSHIP_REASON_MAX, 'Reason')

/** `POST …/{id}/owners`: an existing account (by id) or a new person, made an owner. */
export const addOwnerSchema = v.object({
  version: versionSchema,
  reason: ownershipReasonSchema,
  owner: newCafeOwnerSchema,
})
export type AddOwnerInput = v.InferOutput<typeof addOwnerSchema>

/** `POST …/{id}/owners/{userId}/remove`. */
export const removeOwnerSchema = v.object({ version: versionSchema, reason: ownershipReasonSchema })
export type RemoveOwnerInput = v.InferOutput<typeof removeOwnerSchema>

/** `POST …/{id}/owners/{userId}/transfer`: the new owner is added and this one removed, in one save. */
export const transferOwnerSchema = addOwnerSchema
export type TransferOwnerInput = AddOwnerInput

/** The cafe after an ownership change, and a new account's temporary password (shown once). */
// `OwnerChange`, the cafe after an ownership change, is defined after `TenantDetail` below.

// --- Internal notes (step P2, D189): the platform team's own, never shown to the cafe ---

export const NOTES_CONTACT_MAX = 100
export const NOTES_TEXT_MAX = 2000

/**
 * `PUT …/{id}/notes`: replaces the notes. `version` is the notes' own (0 before they were ever
 * saved), not the cafe's: a pause meanwhile doesn't conflict with them.
 */
export const updateTenantNotesSchema = v.object({
  version: v.pipe(v.number(), v.integer(), v.minValue(0)),
  contactName: optionalTextSchema(NOTES_CONTACT_MAX),
  contactPhone: phoneSchema,
  notes: optionalTextSchema(NOTES_TEXT_MAX),
})
export type UpdateTenantNotesInput = v.InferOutput<typeof updateTenantNotesSchema>

export const tenantNotesSchema = v.object({
  contactName: nullableString,
  /** E.164. */
  contactPhone: nullableString,
  notes: nullableString,
  /** Send it back with the next change; 0 before the notes were ever saved. */
  version: v.number(),
  updatedAt: nullableString,
})
export type TenantNotes = v.InferOutput<typeof tenantNotesSchema>

/** What a super admin sees of a cafe: no menu, orders or customers (D134). */
export const tenantUsageSchema = v.object({
  /** Active branches. */
  branches: v.number(),
  /** People with access: owners and branch staff. */
  staff: v.number(),
  /** Orders placed in the last 30 days, at every branch. */
  ordersLast30Days: v.number(),
  lastOrderAt: nullableString,
  /** Orders paid this calendar month in Phnom Penh, refunded ones too (D328). */
  paidOrdersThisMonth: v.number(),
})
export type TenantUsage = v.InferOutput<typeof tenantUsageSchema>

export const tenantSummarySchema = v.object({
  id: v.string(),
  name: v.string(),
  slug: v.string(),
  status: v.picklist(TENANT_STATUSES),
  suspendedReason: nullableString,
  createdAt: v.string(),
  /** Send it back with every change (409 when someone changed the cafe meanwhile). */
  version: v.number(),
  usage: tenantUsageSchema,
  /** The cafe's plan now (D328). */
  plan: tenantPlanSchema,
  /** Owners who can sign in (not banned); 0 = "No active owner" (D186, D189). */
  activeOwners: v.number(),
})
export type TenantSummary = v.InferOutput<typeof tenantSummarySchema>

export const tenantOwnerSchema = v.object({
  id: v.string(),
  name: v.string(),
  email: v.string(),
  /** Can't sign in: the cafe keeps running (D186), but this owner doesn't count as active. */
  banned: v.boolean(),
  /** Also works at one of the cafe's branches: removing the ownership keeps that. */
  staffAccess: v.boolean(),
})
export type TenantOwner = v.InferOutput<typeof tenantOwnerSchema>

export const tenantDetailSchema = v.object({
  ...tenantSummarySchema.entries,
  owners: v.array(tenantOwnerSchema),
  /** Addresses the cafe had before; each still redirects to the current one. */
  formerSlugs: v.array(v.string()),
  /** The platform team's notes about the cafe (P2, D189). */
  notes: tenantNotesSchema,
  /** The owner allows platform support until then (P5, D193); `null` when not. */
  support: v.nullable(tenantSupportSchema),
})
export type TenantDetail = v.InferOutput<typeof tenantDetailSchema>

/** The cafe after an ownership change, and a new account's temporary password (shown once). */
export const ownerChangeSchema = v.object({
  tenant: tenantDetailSchema,
  /** `null` when the owner already had an account. */
  temporaryPassword: nullableString,
})
export type OwnerChange = v.InferOutput<typeof ownerChangeSchema>

/** The cafe after an owner was added, or an ownership transferred to them. */
export const addedOwnerSchema = v.object({
  ...ownerChangeSchema.entries,
  /**
   * A retry with the same `Idempotency-Key` found the change already made with a new account: the
   * answer with the password never arrived, and it can't be read again. The account's page gives a
   * new one.
   */
  passwordLost: v.boolean(),
  /** The new owner's account. */
  ownerId: v.string(),
})
export type AddedOwner = v.InferOutput<typeof addedOwnerSchema>

/** A cafe as the console names it in a list (an owner's cafes). */
export const cafeRefSchema = v.object({
  id: v.string(),
  name: v.string(),
  slug: v.string(),
})
export type CafeRef = v.InferOutput<typeof cafeRefSchema>

/**
 * An account that can own a cafe, with the cafes it owns already (`GET /api/platform/owner-candidates`,
 * D185): New cafe's "Use existing account". Guests and disabled accounts never are.
 */
export const platformOwnerSchema = v.object({
  id: v.string(),
  name: v.string(),
  email: v.string(),
  cafes: v.array(cafeRefSchema),
})
export type PlatformOwner = v.InferOutput<typeof platformOwnerSchema>

export const createdTenantSchema = v.object({
  tenant: tenantDetailSchema,
  /**
   * The first owner's temporary password, shown once; `null` when the owner already had an
   * account (they sign in with their own password).
   */
  temporaryPassword: nullableString,
  /**
   * A retry with the same `Idempotency-Key` found the cafe already made with a new owner: the answer
   * with the password never arrived, and it can't be read again. The account's page gives a new one.
   */
  passwordLost: v.boolean(),
  /** The first owner with every cafe they own now, the new one included (D146). */
  owner: platformOwnerSchema,
})
export type CreatedTenant = v.InferOutput<typeof createdTenantSchema>

/** `GET /api/platform/me`: the signed-in super admin, for the platform console. */
export const platformSessionSchema = v.object({
  userId: v.string(),
  email: v.string(),
  name: v.string(),
  mustChangePassword: v.boolean(),
  /**
   * Two-step sign-in is set up (P1b, D188). Until it is, every other platform route answers 403
   * `TWO_FACTOR_REQUIRED` and the console asks for it first.
   */
  twoFactorEnabled: v.boolean(),
})
export type PlatformSession = v.InferOutput<typeof platformSessionSchema>

const tenantPath = { tenantId: pathIdParam }
const TENANTS = ['Platform: cafes']

/** The platform console's Cafes (`/api/platform/tenants`, D142, D185, D189). */
export const platformTenantsContract = {
  list: oc
    .route({ method: 'GET', path: '/platform/tenants', tags: TENANTS, summary: 'Cafes' })
    .input(tenantListQuerySchema)
    .output(pageSchema(tenantSummarySchema)),
  counts: oc
    .route({ method: 'GET', path: '/platform/tenants/counts', tags: TENANTS, summary: 'How many cafes each status holds' })
    .output(tenantCountsSchema),
  get: oc
    .route({ method: 'GET', path: '/platform/tenants/{tenantId}', tags: TENANTS, summary: 'One cafe' })
    .input(v.object(tenantPath))
    .output(tenantDetailSchema),
  create: idempotent({ method: 'POST', path: '/platform/tenants', tags: TENANTS, summary: 'Create a cafe with its first branch and owner', description: 'The first owner\'s temporary password is shown once: a retry never repeats it (`passwordLost`).', successStatus: 201 })
    .input(createTenantSchema)
    .output(createdTenantSchema),
  suspend: oc
    .route({ method: 'POST', path: '/platform/tenants/{tenantId}/suspend', tags: TENANTS, summary: 'Pause a cafe' })
    .input(withPath(tenantPath, suspendTenantSchema))
    .output(tenantDetailSchema),
  resume: oc
    .route({ method: 'POST', path: '/platform/tenants/{tenantId}/resume', tags: TENANTS, summary: 'Resume a paused cafe' })
    .input(withPath(tenantPath, resumeTenantSchema))
    .output(tenantDetailSchema),
  changeSlug: oc
    .route({ method: 'POST', path: '/platform/tenants/{tenantId}/slug', tags: TENANTS, summary: 'Change a cafe\'s address (the old one redirects)' })
    .input(withPath(tenantPath, changeTenantSlugSchema))
    .output(tenantDetailSchema),
  updateNotes: oc
    .route({ method: 'PUT', path: '/platform/tenants/{tenantId}/notes', tags: TENANTS, summary: 'Replace the platform team\'s notes' })
    .input(withPath(tenantPath, updateTenantNotesSchema))
    .output(tenantDetailSchema),
  updatePlan: oc
    .route({ method: 'PUT', path: '/platform/tenants/{tenantId}/plan', tags: TENANTS, summary: 'Change a cafe\'s plan', description: 'Stores the plan and its history. Its features and limits apply at once: branches and staff over the limits are locked, nothing is deleted (D328). Needs a fresh password confirmation (D246).' })
    .input(withPathPipe(tenantPath, updateTenantPlanSchema))
    .output(tenantDetailSchema),
  previewPlan: oc
    .route({ method: 'GET', path: '/platform/tenants/{tenantId}/plan/preview', tags: TENANTS, summary: 'What a plan would lock', description: 'The branches and staff that would be over the limits if this plan were saved now (D328). Saves nothing.' })
    .input(withPath(tenantPath, planPreviewQuerySchema))
    .output(planLocksSchema),
  owners: {
    add: idempotent({ method: 'POST', path: '/platform/tenants/{tenantId}/owners', tags: TENANTS, summary: 'Add an owner', description: 'Needs a fresh password confirmation (D246). A retry never repeats a new account\'s password (`passwordLost`).' })
      .input(withPath(tenantPath, addOwnerSchema))
      .output(addedOwnerSchema),
    remove: oc
      .route({ method: 'POST', path: '/platform/tenants/{tenantId}/owners/{userId}/remove', tags: TENANTS, summary: 'Remove an owner', description: 'Needs a fresh password confirmation (D246).' })
      .input(withPath({ ...tenantPath, userId: pathIdParam }, removeOwnerSchema))
      .output(ownerChangeSchema),
    transfer: idempotent({ method: 'POST', path: '/platform/tenants/{tenantId}/owners/{userId}/transfer', tags: TENANTS, summary: 'Give an owner\'s place to someone else', description: 'Needs a fresh password confirmation (D246). A retry never repeats a new account\'s password (`passwordLost`).' })
      .input(withPath({ ...tenantPath, userId: pathIdParam }, transferOwnerSchema))
      .output(addedOwnerSchema),
  },
  slugAvailability: oc
    .route({ method: 'GET', path: '/platform/slug-availability', tags: TENANTS, summary: 'Whether a new cafe\'s address is free (advisory)' })
    .input(slugAvailabilityQuerySchema)
    .output(slugAvailabilitySchema),
  ownerCandidates: {
    search: oc
      .route({ method: 'GET', path: '/platform/owner-candidates', tags: TENANTS, summary: 'Accounts a new cafe can be given to' })
      .input(ownerSearchQuerySchema)
      .output(v.array(platformOwnerSchema)),
    get: oc
      .route({ method: 'GET', path: '/platform/owner-candidates/{userId}', tags: TENANTS, summary: 'One account a new cafe can be given to' })
      .input(v.object({ userId: pathIdParam }))
      .output(platformOwnerSchema),
  },
}

/** The console's own session check (`GET /api/platform/me`, D142). */
export const platformSessionContract = {
  get: oc
    .route({ method: 'GET', path: '/platform/me', tags: ['Platform: session'], summary: 'The signed-in super admin' })
    .output(platformSessionSchema),
}
