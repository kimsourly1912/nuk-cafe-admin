import type { Page } from '#shared/contracts/common'
import type { ApprovedCafeRequest, CafeRequestCounts, CafeRequestDetail, CafeRequestListQuery, CafeRequestSummary, RejectCafeRequestInput, UpdateCafeRequestInput } from '#shared/contracts/cafe-requests'

/** Cafe requests in the console (D288). */
export const REQUESTS_PATH = '/platform/requests'
export const requestPath = (id: string) => `${REQUESTS_PATH}/${id}`

/** One request's changes never overlap: edit, approve and reject take this lock. */
const lockOf = (id: string) => `cafe-request:${id}`

/** The requests, a page at a time, pending first. Refetches whenever `query` changes. */
export function useCafeRequestList(query: MaybeRefOrGetter<Partial<CafeRequestListQuery>>) {
  return useApiQuery('platform:requests', () => apiFetch<Page<CafeRequestSummary>>('/platform/cafe-requests', { query: toValue(query) }), {
    watch: [() => ({ ...toValue(query) })],
  })
}

/** How many requests wait for a decision: the navigation's badge and the Overview. */
export function useCafeRequestCounts() {
  return useApiQuery('platform:request-counts', () => apiFetch<CafeRequestCounts>('/platform/cafe-requests/counts'))
}

export function useCafeRequest(id: MaybeRefOrGetter<string>) {
  return useApiQuery(`platform:request:${toValue(id)}`, () => apiFetch<CafeRequestDetail>(`/platform/cafe-requests/${toValue(id)}`))
}

export function useCafeRequestMutations() {
  const update = useMutation(
    ({ request, body }: { request: CafeRequestDetail, body: UpdateCafeRequestInput }) =>
      apiFetch<CafeRequestDetail>(`/platform/cafe-requests/${request.id}`, { method: 'PATCH', body }),
    {
      id: 'platform:update-request',
      key: ({ request }) => request.id,
      lock: ({ request }) => lockOf(request.id),
      successMessage: (_, { request }) => `Request for ${request.cafeName} saved`,
      errorMessage: ({ request }) => `Could not save the request for ${request.cafeName}`,
      invalidate: ['platform'],
    },
  )

  const approve = useMutation(
    (request: CafeRequestDetail) =>
      apiFetch<ApprovedCafeRequest>(`/platform/cafe-requests/${request.id}/approve`, { method: 'POST', body: { version: request.version } }),
    {
      id: 'platform:approve-request',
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
      apiFetch<CafeRequestDetail>(`/platform/cafe-requests/${request.id}/reject`, { method: 'POST', body }),
    {
      id: 'platform:reject-request',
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
