import type { CafeRequestVersionInput, CreateCafeRequestInput, MyCafeRequest } from '#shared/contracts/cafe-requests'

/** Request a cafe (`/cafes/request`, D288). */
export const REQUEST_CAFE_PATH = '/cafes/request'

/**
 * The signed-in account's own cafe requests, newest first (`GET /api/me/cafe-requests`, D288). The
 * session boundary clears it with the identity.
 */
export function useMyCafeRequests() {
  return useApiQuery('cafe:requests', () => apiFetch<MyCafeRequest[]>('/me/cafe-requests'))
}

/** Whether the address typed is free for a request: advisory, approval decides. */
export function useRequestSlugAvailability(slug: MaybeRefOrGetter<string>) {
  return useSlugAvailability(slug, { key: 'cafe:request-slug', path: '/me/cafe-requests/slug-availability' })
}

export function useCafeRequestMutations() {
  const create = useMutation(
    (body: CreateCafeRequestInput) => apiFetch<MyCafeRequest>('/me/cafe-requests', { method: 'POST', body }),
    {
      id: 'cafe:request',
      // One request at a time: a double submit is skipped.
      key: () => 'mine',
      successMessage: (_, body) => `Request for ${body.cafeName} sent`,
      errorMessage: () => 'Could not send the request',
      invalidate: ['cafe'],
    },
  )

  const withdraw = useMutation(
    (request: MyCafeRequest) => apiFetch<MyCafeRequest>(`/me/cafe-requests/${request.id}/withdraw`, { method: 'POST', body: { version: request.version } satisfies CafeRequestVersionInput }),
    {
      id: 'cafe:request-withdraw',
      key: request => request.id,
      confirm: request => ({
        title: `Withdraw the request for ${request.cafeName}?`,
        description: 'The platform team won\'t review it. You can ask again afterwards.',
        confirmLabel: 'Withdraw',
        danger: true,
      }),
      successMessage: (_, request) => `Request for ${request.cafeName} withdrawn`,
      errorMessage: () => 'Could not withdraw the request',
      invalidate: ['cafe'],
    },
  )

  return { create, withdraw }
}
