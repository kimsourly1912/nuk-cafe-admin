import type { CreateCafeRequestInput, MyCafeRequest } from '#shared/contracts/cafe-requests'
import type { CreateOnceRequest } from '~/utils/create-once'

/** Request a cafe (`/cafes/request`, D288). */
export const REQUEST_CAFE_PATH = '/cafes/request'

/** Whether the address typed is free for a request: advisory, approval decides. */
export function useRequestSlugAvailability(slug: MaybeRefOrGetter<string>) {
  return useSlugAvailability(slug, { key: 'cafe:request-slug', check: (address, request) => apiClient.cafeRequests.slugAvailability({ slug: address }, request) })
}

export function useCafeRequestMutations() {
  const create = useMutation(
    (request: CreateOnceRequest<CreateCafeRequestInput>) =>
      createOnceAndCheck(request, (body, idempotencyKey) => apiClient.cafeRequests.create(body, { idempotencyKey })),
    {
      id: 'cafe:request',
      // One request at a time: a double submit is skipped.
      key: () => 'mine',
      // An earlier try with other values was the one sent: it's named, so the later ones aren't expected.
      successMessage: ({ record, earlier }) => earlier
        ? `Your first try was sent: ${record.cafeName}. Later changes weren't.`
        : `Request for ${record.cafeName} sent`,
      errorMessage: () => 'Could not send the request',
      invalidate: ['cafe'],
    },
  )

  const withdraw = useMutation(
    (request: MyCafeRequest) => apiClient.cafeRequests.withdraw({ requestId: request.id, version: request.version }),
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
