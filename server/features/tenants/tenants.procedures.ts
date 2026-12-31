import { isError } from 'h3'
import { admin, api, confirmed, idempotencyKey, platform } from '#server/orpc/base'
import { addOwner, approveCafeRequest, changeTenantSlug, checkRequestSlug, checkSlug, countCafeRequests, countTenants, createCafeRequest, createTenant, currentSlugFor, getCafePlan, getCafeProfile, getCafeRequest, getCafeSettings, getOwnerAccount, getPlatformHealth, getPlatformOverview, getTenant, listAccountCafes, listCafeRequests, listMyCafeRequests, listPlatformActivity, listTenants, previewTenantPlan, rejectCafeRequest, removeOwner, resumeTenant, searchOwnerAccounts, suspendTenant, transferOwner, updateCafeRequest, updateCafeSettings, updateTenantNotes, updateTenantPlan, withdrawCafeRequest } from '#server/features/tenants'

const sessionUser = async (event: Parameters<typeof accountSession>[0]) => (await accountSession(event)).user
const requestIdOf = (event: { context: Record<string, unknown> }) => ({ requestId: event.context.requestId as string | undefined })
const tenantId = (event: Parameters<typeof readIdParam>[0]) => readIdParam(event, 'tenantId', 'The cafe')
const requestId = (event: Parameters<typeof readIdParam>[0]) => readIdParam(event, 'requestId', 'The request')

/** The owner's settings page (D143): the cafe's name and logo; its address is the platform team's. */
export const cafeProcedures = api.admin.cafe.router({
  get: api.admin.cafe.get
    .use(admin({ settings: ['manage'] }))
    .handler(({ context }) => getCafeSettings(useDb(), context.actor.tenantId)),

  update: api.admin.cafe.update
    .use(admin({ settings: ['manage'] }))
    .handler(({ context, input: { slug: _slug, ...changes } }) => updateCafeSettings(useDb(), context.actor, changes)),
})

/** The owner's plan page (D328). Reading only: the platform team changes a plan. */
export const cafePlanProcedures = api.admin.plan.router({
  get: api.admin.plan.get
    .use(admin({ plan: ['read'] }))
    .handler(({ context }) => getCafePlan(useDb(), context.actor.tenantId)),
})

/**
 * A cafe's profile by its address (D143), public and outside the cafe's own API, so the account
 * pages and a paused cafe's page can read it; and the cafes the signed-in account works in (D144).
 */
export const cafesProcedures = api.cafes.router({
  /** A former address is forwarded to the current one, as `requireTenant` does for the cafe's API (D319). */
  profile: api.cafes.profile.handler(async ({ context, input }) => {
    try {
      return await getCafeProfile(useDb(), input.cafeSlug)
    }
    catch (error) {
      if (isError(error) && error.statusCode === 404) context.event.context.movedTo = await currentSlugFor(useDb(), input.cafeSlug)
      throw error
    }
  }),

  /** Not signed in: 401. */
  mine: api.cafes.mine.handler(async ({ context }) => listAccountCafes(useDb(), await sessionUser(context.event))),
})

/** The applicant's own cafe requests (D288): the account is the session's, never the body's. */
export const cafeRequestsProcedures = api.cafeRequests.router({
  mine: api.cafeRequests.mine.handler(async ({ context }) => listMyCafeRequests(useDb(), await sessionUser(context.event))),

  /** A verified email, not a guest or a super admin; rate limited per address (`RATE_LIMIT_ACCOUNT`). */
  create: api.cafeRequests.create
    .use(idempotencyKey())
    .handler(async ({ context, input }) =>
      createCafeRequest(useDb(), await sessionUser(context.event), input, context.idempotencyKey, requestIdOf(context.event))),

  /** Another account's request is 404. */
  withdraw: api.cafeRequests.withdraw.handler(async ({ context, input: { requestId: _id, ...input } }) =>
    withdrawCafeRequest(useDb(), await sessionUser(context.event), requestId(context.event), input, requestIdOf(context.event))),

  /** Advisory, approval decides. Addresses are public. */
  slugAvailability: api.cafeRequests.slugAvailability.handler(async ({ context, input }) =>
    checkRequestSlug(useDb(), await sessionUser(context.event), input.slug)),
})

/** The console's Cafes (D142, D185, D189). A super admin never sees a cafe's menu, orders or customers. */
export const platformTenantsProcedures = api.platform.tenants.router({
  list: api.platform.tenants.list
    .use(platform({ tenant: ['read'] }))
    .handler(({ input }) => listTenants(useDb(), input)),

  counts: api.platform.tenants.counts
    .use(platform({ tenant: ['read'] }))
    .handler(() => countTenants(useDb())),

  get: api.platform.tenants.get
    .use(platform({ tenant: ['read'] }))
    .handler(({ context }) => getTenant(useDb(), tenantId(context.event))),

  /** 201 with the first owner's temporary password, shown once (null for an existing account). */
  create: api.platform.tenants.create
    .use(platform({ tenant: ['create'] }))
    .use(idempotencyKey())
    .handler(({ context, input }) => createTenant(useDb(), context.actor, input, context.idempotencyKey)),

  suspend: api.platform.tenants.suspend
    .use(platform({ tenant: ['suspend'] }))
    .handler(({ context, input: { tenantId: _id, ...input } }) => suspendTenant(useDb(), context.actor, tenantId(context.event), input)),

  resume: api.platform.tenants.resume
    .use(platform({ tenant: ['suspend'] }))
    .handler(({ context, input: { tenantId: _id, ...input } }) => resumeTenant(useDb(), context.actor, tenantId(context.event), input)),

  changeSlug: api.platform.tenants.changeSlug
    .use(platform({ tenant: ['update'] }))
    .handler(({ context, input: { tenantId: _id, ...input } }) => changeTenantSlug(useDb(), context.actor, tenantId(context.event), input)),

  updateNotes: api.platform.tenants.updateNotes
    .use(platform({ notes: ['update'] }))
    .handler(({ context, input: { tenantId: _id, ...input } }) => updateTenantNotes(useDb(), context.actor, tenantId(context.event), input)),

  /** What a plan would lock, before it is saved (D328): for whoever may save it. */
  previewPlan: api.platform.tenants.previewPlan
    .use(platform({ plan: ['update'] }))
    .handler(({ context, input: { plan, paidUntil = null, extraBranches } }) => previewTenantPlan(useDb(), tenantId(context.event), { plan, paidUntil, extraBranches })),

  /** The cafe's plan (D328): only the platform team changes it, never a cafe's own route. The password first (D246). */
  updatePlan: api.platform.tenants.updatePlan
    .use(platform({ plan: ['update'] }))
    .use(confirmed())
    .handler(({ context, input: { tenantId: _id, ...input } }) => updateTenantPlan(useDb(), context.actor, tenantId(context.event), input)),

  // Who owns a cafe: each change confirms the super admin's password first (D246).
  owners: {
    add: api.platform.tenants.owners.add
      .use(platform({ owner: ['add'] }))
      .use(confirmed())
      .use(idempotencyKey())
      .handler(({ context, input: { tenantId: _id, ...input } }) => addOwner(useDb(), context.actor, tenantId(context.event), input, context.idempotencyKey)),

    remove: api.platform.tenants.owners.remove
      .use(platform({ owner: ['remove'] }))
      .use(confirmed())
      .handler(({ context, input: { tenantId: _t, userId: _u, ...input } }) =>
        removeOwner(useDb(), context.actor, tenantId(context.event), readIdParam(context.event, 'userId', 'This owner'), input)),

    transfer: api.platform.tenants.owners.transfer
      .use(platform({ owner: ['transfer'] }))
      .use(confirmed())
      .use(idempotencyKey())
      .handler(({ context, input: { tenantId: _t, userId: _u, ...input } }) =>
        transferOwner(useDb(), context.actor, tenantId(context.event), readIdParam(context.event, 'userId', 'This owner'), input, context.idempotencyKey)),
  },

  /** Free now and in the address history: advisory, creating decides (D185). */
  slugAvailability: api.platform.tenants.slugAvailability
    .use(platform({ tenant: ['create'] }))
    .handler(({ input }) => checkSlug(useDb(), input.slug)),

  /** New cafe's "Use existing account" (D185). */
  ownerCandidates: {
    search: api.platform.tenants.ownerCandidates.search
      .use(platform({ tenant: ['create'] }))
      .handler(({ input }) => searchOwnerAccounts(useDb(), input)),

    /** 404 when the account can't be given a cafe. */
    get: api.platform.tenants.ownerCandidates.get
      .use(platform({ tenant: ['create'] }))
      .handler(({ context }) => getOwnerAccount(useDb(), readIdParam(context.event, 'userId', 'The account'))),
  },
})

/** The console's Requests (D288). Approval needs both grants: creating cafes and reviewing requests. */
export const platformCafeRequestsProcedures = api.platform.cafeRequests.router({
  list: api.platform.cafeRequests.list
    .use(platform({ cafeRequest: ['read'] }))
    .handler(({ input }) => listCafeRequests(useDb(), input)),

  counts: api.platform.cafeRequests.counts
    .use(platform({ cafeRequest: ['read'] }))
    .handler(() => countCafeRequests(useDb())),

  get: api.platform.cafeRequests.get
    .use(platform({ cafeRequest: ['read'] }))
    .handler(({ context }) => getCafeRequest(useDb(), requestId(context.event))),

  update: api.platform.cafeRequests.update
    .use(platform({ cafeRequest: ['review'] }))
    .handler(({ context, input: { requestId: _id, ...input } }) => updateCafeRequest(useDb(), context.actor, requestId(context.event), input)),

  /** The cafe is created as New cafe does, in the same batch as the decision. Never one's own request. */
  approve: api.platform.cafeRequests.approve
    .use(platform({ cafeRequest: ['review'], tenant: ['create'] }))
    .handler(({ context, input: { requestId: _id, ...input } }) => approveCafeRequest(useDb(), context.actor, requestId(context.event), input)),

  reject: api.platform.cafeRequests.reject
    .use(platform({ cafeRequest: ['review'] }))
    .handler(({ context, input: { requestId: _id, ...input } }) => rejectCafeRequest(useDb(), context.actor, requestId(context.event), input)),
})

/** Counts only (D186: never a cafe's contents). */
export const platformOverviewProcedures = api.platform.overview.router({
  get: api.platform.overview.get
    .use(platform({ tenant: ['read'], account: ['read'] }))
    .handler(({ context }) => getPlatformOverview(useDb(), useRuntimeConfig(context.event).public.cafeTimeZone)),
})

/** What the platform team did (D191). */
export const platformActivityProcedures = api.platform.activity.router({
  list: api.platform.activity.list
    .use(platform({ activity: ['read'] }))
    .handler(({ context, input }) => listPlatformActivity(useDb(), input, useRuntimeConfig(context.event).public.cafeTimeZone)),
})

/** System health (D192): counts and dates, never a secret. */
export const platformHealthProcedures = api.platform.health.router({
  get: api.platform.health.get
    .use(platform({ health: ['read'] }))
    .handler(() => getPlatformHealth(useDb())),
})
