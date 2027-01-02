import type { ApiFetchOptions } from '~/utils/api-fetch'
import type { UpdateStampCardInput } from '#shared/contracts/stamps'

/** The cafe's stamp card for who may change promotions (`…/admin/stamps`, D348), with its three numbers. */
export const useStampSettings = () => useApiQuery('stamps:settings', fetchStampSettings)

/** The latest saved card, for Reload after someone else's save. */
export function fetchStampSettings(request?: ApiFetchOptions) {
  return apiClient.admin.stamps.get({}, request)
}

export function useStampMutations() {
  const save = useMutation(
    (input: UpdateStampCardInput) => apiClient.admin.stamps.update(input),
    {
      id: 'stamps:save',
      lock: () => 'stamps',
      successMessage: 'Stamp card saved',
      errorMessage: 'Could not save the stamp card',
      invalidate: ['stamps'],
    },
  )
  return { save }
}
