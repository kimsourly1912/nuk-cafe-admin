import { refDebounced } from '@vueuse/core'
import type { AddOwnerInput, ChangeTenantSlugInput, CreateTenantInput, PlatformOwner, RemoveOwnerInput, SuspendTenantInput, TenantDetail, TenantListQuery, TenantOwner, TransferOwnerInput, UpdateTenantNotesInput } from '#shared/contracts/tenants'
import { OWNER_SEARCH_MIN } from '#shared/contracts/tenants'
import type { PlanValues, UpdateTenantPlanInput } from '#shared/contracts/plans'
import type { OpenSupportInput } from '#shared/contracts/support'
import type { CreateAttempt, CreateOnceRequest } from '~/utils/create-once'
import type { CafeForm } from '../schemas/cafe-form'
import { planText, samePlan } from '../schemas/plan'
import { isScreenStale, sendAndReadBack } from '../utils/read-back'

/** Pausing, resuming, moving one cafe and changing its owners must never overlap: all take this record lock. */
const lockOf = (id: string) => `cafe:${id}`

/** The New cafe page (`/platform/cafes/new`); `ownerId` opens it with that account chosen as the owner. */
export const NEW_CAFE_PATH = '/platform/cafes/new'
/** One cafe's page in the console. */
export const cafePath = (id: string) => `/platform/cafes/${id}`
export const newCafePath = (ownerId?: string) => ownerId ? `${NEW_CAFE_PATH}?owner=${encodeURIComponent(ownerId)}` : NEW_CAFE_PATH

/** How long typing settles before a lookup asks the server. */
const LOOKUP_DELAY_MS = 300

/** The cafes, a page at a time. Refetches whenever `query` changes. */
export function useCafeList(query: MaybeRefOrGetter<Partial<TenantListQuery>>) {
  return useApiQuery('platform:cafes', request => apiClient.platform.tenants.list(toValue(query), request), {
    watch: [() => ({ ...toValue(query) })],
  })
}

/** One cafe: its usage, owners and former addresses. */
export function useCafe(id: MaybeRefOrGetter<string>) {
  return useApiQuery(`platform:cafe:${toValue(id)}`, request => apiClient.platform.tenants.get({ tenantId: toValue(id) }, request))
}

/**
 * The accounts a new cafe can be given to, found by name or email (New cafe's "Use existing
 * account", D185). A bounded server search, asked once typing settles; an answer is used only while
 * it is for the search on screen, so a slow older answer never shows.
 */
export function useOwnerAccountSearch(term: MaybeRefOrGetter<string>) {
  const typed = computed(() => toValue(term).trim())
  const settled = refDebounced(typed, LOOKUP_DELAY_MS)
  const query = useApiQuery('platform:owner-search', async (request) => {
    const search = settled.value
    if (search.length < OWNER_SEARCH_MIN) return { search, items: [] as PlatformOwner[] }
    return { search, items: await apiClient.platform.tenants.ownerCandidates.search({ search }, request) }
  }, { watch: [settled] })

  const current = computed(() => query.data.value?.search === typed.value)
  return {
    items: computed(() => (current.value ? query.data.value?.items ?? [] : [])),
    /** A search is long enough and its answer isn't here yet. */
    searching: computed(() => typed.value.length >= OWNER_SEARCH_MIN && !current.value && !query.error.value),
    error: query.error,
  }
}

/** One account the page opens with chosen (`?owner=<id>`); `null` without one, a 404 when it can't be chosen. */
export function useOwnerAccount(id: string | undefined) {
  return useApiQuery(`platform:owner-account:${id ?? 'none'}`, async request => (id ? apiClient.platform.tenants.ownerCandidates.get({ userId: id }, request) : null))
}

/** Whether New cafe's address is free (D185): the console's own check. */
export function useNewCafeSlugAvailability(slug: MaybeRefOrGetter<string>) {
  return useSlugAvailability(slug, { key: 'platform:slug-availability', check: (address, request) => apiClient.platform.tenants.slugAvailability({ slug: address }, request) })
}

/**
 * A form whose save failed after its page was left, handed to "Reopen" (an error toast's action).
 * Held in memory only, for the one click: the toast that carries it goes with a session change, and
 * the page takes it as it opens. It holds no password (the form has none). `attempt`: its own
 * create, so a try whose answer was lost is found instead of made again.
 */
interface ReopenedCafeForm {
  form: CafeForm
  attempt: CreateAttempt<CreateTenantInput>
}
let reopened: ReopenedCafeForm | null = null

export function reopenCafeForm(draft: ReopenedCafeForm) {
  reopened = draft
  return navigateTo(NEW_CAFE_PATH)
}

export function takeReopenedCafeForm(): ReopenedCafeForm | null {
  const draft = reopened
  reopened = null
  return draft
}

/**
 * The console's changes. State is shared app-wide by mutation id, so a page knows a cafe is being
 * changed even after the page that started it closed.
 */
export function useCafeMutations() {
  const nuxtApp = useNuxtApp()
  /** Unanswered twice: the change may be there, so what's on screen is read again. */
  function refreshUnanswered(error: ApiError) {
    if (error.retryable) void nuxtApp.runWithContext(() => invalidate('platform'))
  }

  /** The answer was lost or refused as out of date: what's on screen is read again. */
  function refreshStale(error: ApiError) {
    if (isScreenStale(error)) void nuxtApp.runWithContext(() => invalidate('platform'))
  }
  /** One change: after a lost or conflicting answer the cafe says what happened (`sendAndReadBack`). */
  function change<TResult>(cafe: TenantDetail, options: { send: () => Promise<TResult>, isDone: (latest: TenantDetail) => boolean, toResult: (latest: TenantDetail) => TResult, states: { done: string, notDone: string } }) {
    return sendAndReadBack({ ...options, read: () => apiClient.platform.tenants.get({ tenantId: cafe.id }) })
  }

  const create = useMutation(
    (request: CreateOnceRequest<CreateTenantInput>) =>
      createOnceAndCheck(request, (body, idempotencyKey) => apiClient.platform.tenants.create(body, { idempotencyKey })),
    {
      id: 'platform:create-cafe',
      onError: refreshUnanswered,
      // The address identifies the submission: a double submit is skipped.
      key: ({ body }) => body.slug,
      successMessage: ({ record }) => `${record.tenant.name} created`,
      errorMessage: ({ body }) => `Could not create ${body.name}`,
      invalidate: ['platform'],
    },
  )

  const suspend = useMutation(
    ({ cafe, body }: { cafe: TenantDetail, body: SuspendTenantInput }) =>
      change(cafe, {
        send: () => apiClient.platform.tenants.suspend({ tenantId: cafe.id, ...body }),
        isDone: latest => latest.status === 'suspended',
        toResult: latest => latest,
        states: { done: `${cafe.name} is paused`, notDone: `${cafe.name} isn't paused` },
      }),
    {
      id: 'platform:suspend-cafe',
      onError: refreshStale,
      key: ({ cafe }) => cafe.id,
      lock: ({ cafe }) => lockOf(cafe.id),
      successMessage: (_, { cafe }) => `${cafe.name} is paused`,
      errorMessage: ({ cafe }) => `Could not pause ${cafe.name}`,
      invalidate: ['platform'],
    },
  )

  const resume = useMutation(
    (cafe: TenantDetail) => change(cafe, {
      send: () => apiClient.platform.tenants.resume({ tenantId: cafe.id, version: cafe.version }),
      isDone: latest => latest.status === 'active',
      toResult: latest => latest,
      states: { done: `${cafe.name} is open`, notDone: `${cafe.name} is still paused` },
    }),
    {
      id: 'platform:resume-cafe',
      onError: refreshStale,
      key: cafe => cafe.id,
      lock: cafe => lockOf(cafe.id),
      confirm: cafe => ({
        title: `Resume ${cafe.name}?`,
        description: 'Customers can order again, and the cafe\'s staff can use the admin and the counter.',
        confirmLabel: 'Resume',
      }),
      successMessage: (_, cafe) => `${cafe.name} is open again`,
      errorMessage: cafe => `Could not resume ${cafe.name}`,
      invalidate: ['platform'],
    },
  )

  const changeSlug = useMutation(
    ({ cafe, body }: { cafe: TenantDetail, body: ChangeTenantSlugInput }) =>
      change(cafe, {
        send: () => apiClient.platform.tenants.changeSlug({ tenantId: cafe.id, ...body }),
        isDone: latest => latest.slug === body.slug,
        toResult: latest => latest,
        states: { done: `${cafe.name} is at /c/${body.slug}`, notDone: `${cafe.name} isn't at /c/${body.slug}` },
      }),
    {
      id: 'platform:change-cafe-address',
      onError: refreshStale,
      key: ({ cafe }) => cafe.id,
      lock: ({ cafe }) => lockOf(cafe.id),
      successMessage: (updated, { cafe }) => `${cafe.name} moved to /c/${updated.slug}`,
      errorMessage: ({ cafe }) => `Could not change ${cafe.name}'s address`,
      invalidate: ['platform'],
    },
  )

  // --- Owners (step P2, D189): the dialogs show a new account's password, so no toast repeats it.
  // Adding and transferring find their own earlier try after a lost answer (D318) ---

  const addOwner = useMutation(
    ({ cafe, request }: { cafe: TenantDetail, request: CreateOnceRequest<AddOwnerInput> }) =>
      createOnceAndCheck(request, (body, idempotencyKey) => apiClient.platform.tenants.owners.add({ tenantId: cafe.id, ...body }, { idempotencyKey })),
    {
      id: 'platform:add-cafe-owner',
      onError: refreshUnanswered,
      key: ({ cafe }) => cafe.id,
      lock: ({ cafe }) => lockOf(cafe.id),
      successMessage: (_, { cafe }) => `Owner added to ${cafe.name}`,
      errorMessage: ({ cafe }) => `Could not add an owner to ${cafe.name}`,
      invalidate: ['platform'],
    },
  )

  const removeOwner = useMutation(
    ({ cafe, owner, body }: { cafe: TenantDetail, owner: TenantOwner, body: RemoveOwnerInput }) =>
      change(cafe, {
        send: () => apiClient.platform.tenants.owners.remove({ tenantId: cafe.id, userId: owner.id, ...body }),
        isDone: latest => !latest.owners.some(({ id }) => id === owner.id),
        toResult: tenant => ({ tenant, temporaryPassword: null }),
        states: { done: `${owner.name} no longer owns ${cafe.name}`, notDone: `${owner.name} still owns ${cafe.name}` },
      }),
    {
      id: 'platform:remove-cafe-owner',
      onError: refreshStale,
      key: ({ cafe }) => cafe.id,
      lock: ({ cafe }) => lockOf(cafe.id),
      successMessage: (_, { cafe, owner }) => `${owner.name} no longer owns ${cafe.name}`,
      errorMessage: ({ owner }) => `Could not remove ${owner.name}`,
      invalidate: ['platform'],
    },
  )

  const transferOwner = useMutation(
    ({ cafe, owner, request }: { cafe: TenantDetail, owner: TenantOwner, request: CreateOnceRequest<TransferOwnerInput> }) =>
      createOnceAndCheck(request, (body, idempotencyKey) => apiClient.platform.tenants.owners.transfer({ tenantId: cafe.id, userId: owner.id, ...body }, { idempotencyKey })),
    {
      id: 'platform:transfer-cafe-owner',
      onError: refreshUnanswered,
      key: ({ cafe }) => cafe.id,
      lock: ({ cafe }) => lockOf(cafe.id),
      successMessage: (_, { cafe, owner }) => `${owner.name}'s ownership of ${cafe.name} transferred`,
      errorMessage: ({ owner }) => `Could not transfer ${owner.name}'s ownership`,
      invalidate: ['platform'],
    },
  )

  // Notes have their own version: they don't wait for the cafe's other changes.
  const updateNotes = useMutation(
    ({ cafe, body }: { cafe: TenantDetail, body: UpdateTenantNotesInput }) =>
      apiClient.platform.tenants.updateNotes({ tenantId: cafe.id, ...body }),
    {
      id: 'platform:cafe-notes',
      key: ({ cafe }) => cafe.id,
      successMessage: (_, { cafe }) => `Notes about ${cafe.name} saved`,
      errorMessage: ({ cafe }) => `Could not save the notes about ${cafe.name}`,
      invalidate: ['platform'],
    },
  )

  // The plan has its own version too (D328). The database holds two at once apart, not this lock.
  const updatePlan = useMutation(
    ({ cafe, body }: { cafe: TenantDetail, body: UpdateTenantPlanInput }) =>
      change(cafe, {
        send: () => apiClient.platform.tenants.updatePlan({ tenantId: cafe.id, ...body }),
        isDone: latest => latest.plan.version > 0 && samePlan(latest.plan, body),
        toResult: latest => latest,
        states: { done: `${cafe.name} is on ${planText(body)}`, notDone: `${cafe.name} isn't on ${planText(body)}` },
      }),
    {
      id: 'platform:change-cafe-plan',
      onError: refreshStale,
      key: ({ cafe }) => cafe.id,
      successMessage: (_, { cafe, body }) => `${cafe.name} is on ${planText(body)}`,
      errorMessage: ({ cafe }) => `Could not change ${cafe.name}'s plan`,
      invalidate: ['platform'],
    },
  )

  // Opening a cafe as support (P5, D193): the dialog leaves for the cafe's admin, so no toast.
  const openSupport = useMutation(
    ({ cafe, body }: { cafe: TenantDetail, body: OpenSupportInput }) =>
      apiClient.platform.support.open({ tenantId: cafe.id, ...body }),
    {
      id: 'platform:open-support',
      key: ({ cafe }) => cafe.id,
      successMessage: false,
      errorMessage: ({ cafe }) => `Could not open ${cafe.name}`,
    },
  )

  return {
    create,
    openSupport,
    suspend,
    resume,
    changeSlug,
    addOwner,
    removeOwner,
    transferOwner,
    updateNotes,
    updatePlan,
    /** Any change in flight for this cafe: its actions wait. */
    isBusy: (id: string) => [suspend, resume, changeSlug, addOwner, removeOwner, transferOwner].some(mutation => mutation.isPending(id)),
  }
}

/** What saving this plan would lock (D328), asked of the server as the form changes. `null`: no last paid day yet. */
export function usePlanPreview(cafeId: string, plan: Ref<PlanValues>) {
  return useApiQuery(
    () => `platform:plan-preview:${cafeId}:${plan.value.plan}:${plan.value.paidUntil}:${plan.value.extraBranches}`,
    async (request) => {
      const { plan: id, paidUntil, extraBranches } = plan.value
      if (id !== 'free' && !paidUntil) return null
      return await apiClient.platform.tenants.previewPlan({ tenantId: cafeId, plan: id, paidUntil: paidUntil ?? undefined, extraBranches: String(extraBranches) }, request)
    },
  )
}

/** How many cafes each status tab holds, in one read. */
export function useCafeCounts() {
  return useApiQuery('platform:cafe-counts', async (request) => {
    const { active, suspended } = await apiClient.platform.tenants.counts(undefined, request)
    return { all: active + suspended, active, suspended }
  })
}
