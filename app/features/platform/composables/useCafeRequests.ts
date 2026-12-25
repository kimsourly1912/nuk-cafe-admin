import type { ApprovedCafeRequest, CafeRequestDetail, CafeRequestListQuery, RejectCafeRequestInput, UpdateCafeRequestInput } from '#shared/contracts/cafe-requests'
import { decisionLine, requestForm } from '../schemas/request'
import { usePlatformSession } from './usePlatformSession'

/** Cafe requests in the console (D288). */
export const REQUESTS_PATH = '/platform/requests'
export const requestPath = (id: string) => `${REQUESTS_PATH}/${id}`

/** One request's changes never overlap: edit, approve and reject take this lock. */
const lockOf = (id: string) => `cafe-request:${id}`

/** The requests, a page at a time, pending first. Refetches whenever `query` changes. */
export function useCafeRequestList(query: MaybeRefOrGetter<Partial<CafeRequestListQuery>>) {
  return useApiQuery('platform:requests', request => apiClient.platform.cafeRequests.list(toValue(query), request), {
    watch: [() => ({ ...toValue(query) })],
  })
}

/** How many requests wait for a decision: the navigation's badge and the Overview. */
export function useCafeRequestCounts() {
  return useApiQuery('platform:request-counts', request => apiClient.platform.cafeRequests.counts(undefined, request))
}

export function useCafeRequest(id: MaybeRefOrGetter<string>) {
  return useApiQuery(`platform:request:${toValue(id)}`, request => apiClient.platform.cafeRequests.get({ requestId: toValue(id) }, request))
}

/** The request as saved now, read when a form asks (Reload), never by itself. */
export function useLatestCafeRequest(id: string) {
  return useApiQuery(`request-review:${id}`, request => apiClient.platform.cafeRequests.get({ requestId: id }, request), { immediate: false })
}

/**
 * Sends one change. When its answer is lost, or the request changed first, the request is read again:
 * `saved` recognises this very change (its answer was lost), else the error says what happened to it.
 */
async function sendChange<T>(request: CafeRequestDetail, send: () => Promise<T>, saved: (current: CafeRequestDetail) => T | undefined | Promise<T | undefined>): Promise<T> {
  try {
    return await send()
  }
  catch (cause) {
    const error = ApiError.from(cause)
    if (!error.retryable && error.kind !== 'unknown' && error.code !== 'VERSION_CONFLICT' && error.code !== 'INVALID_STATE') throw error
    const current = await apiClient.platform.cafeRequests.get({ requestId: request.id }).catch(() => undefined)
    if (!current) throw error
    const mine = await saved(current)
    if (mine) return mine
    const decision = decisionLine(current)
    if (decision) throw new ApiError(decision, { kind: 'conflict', status: 409, code: 'INVALID_STATE' })
    throw error
  }
}

export function useCafeRequestMutations() {
  const nuxtApp = useNuxtApp()
  const { user } = usePlatformSession()
  const decidedByMe = (request: CafeRequestDetail) => Boolean(user.value) && request.decidedBy?.id === user.value?.userId
  /** After any refusal or lost answer the page shows the request as it is now. */
  function refreshAfterFailure(error: ApiError) {
    if (!isSilentError(error)) void nuxtApp.runWithContext(() => invalidate('platform'))
  }

  const update = useMutation(
    ({ request, body }: { request: CafeRequestDetail, body: UpdateCafeRequestInput }) =>
      sendChange(request, () => apiClient.platform.cafeRequests.update({ requestId: request.id, ...body }), (current) => {
        const { version, ...values } = body
        return current.status === 'pending' && current.version === version + 1 && isSameFormValue(requestForm(current), values) ? current : undefined
      }),
    {
      id: 'platform:update-request',
      onError: refreshAfterFailure,
      key: ({ request }) => request.id,
      lock: ({ request }) => lockOf(request.id),
      successMessage: (_, { request }) => `Request for ${request.cafeName} saved`,
      errorMessage: ({ request }) => `Could not save the request for ${request.cafeName}`,
      invalidate: ['platform'],
    },
  )

  const approve = useMutation(
    (request: CafeRequestDetail) =>
      sendChange<ApprovedCafeRequest>(request, () => apiClient.platform.cafeRequests.approve({ requestId: request.id, version: request.version }), async (current) => {
        if (current.status !== 'approved' || !decidedByMe(current) || !current.cafe) return undefined
        return { request: current, tenant: await apiClient.platform.tenants.get({ tenantId: current.cafe.id }) }
      }),
    {
      id: 'platform:approve-request',
      onError: refreshAfterFailure,
      key: request => request.id,
      lock: request => lockOf(request.id),
      confirm: request => ({
        title: `Approve ${request.cafeName}?`,
        description: `The cafe is created at /c/${request.slug} with ${request.applicant.name ?? request.applicant.email ?? 'the applicant'} as its owner, and they're emailed.`,
        confirmLabel: 'Approve and create cafe',
      }),
      successMessage: approved => `${approved.tenant.name} created`,
      errorMessage: request => `Could not approve ${request.cafeName}`,
      invalidate: ['platform'],
    },
  )

  const reject = useMutation(
    ({ request, body }: { request: CafeRequestDetail, body: RejectCafeRequestInput }) =>
      sendChange(request, () => apiClient.platform.cafeRequests.reject({ requestId: request.id, ...body }), current =>
        (current.status === 'rejected' && decidedByMe(current) && current.decisionReason === body.reason && current.applicantMessage === body.message ? current : undefined)),
    {
      id: 'platform:reject-request',
      onError: refreshAfterFailure,
      key: ({ request }) => request.id,
      lock: ({ request }) => lockOf(request.id),
      successMessage: (_, { request }) => `Request for ${request.cafeName} rejected`,
      errorMessage: ({ request }) => `Could not reject the request for ${request.cafeName}`,
      invalidate: ['platform'],
    },
  )

  return {
    update,
    approve,
    reject,
    /** Any change in flight for this request: its actions wait. */
    isBusy: (id: string) => [update, approve, reject].some(mutation => mutation.isPending(id)),
  }
}
