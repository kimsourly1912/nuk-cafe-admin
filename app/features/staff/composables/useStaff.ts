import type { CreateStaffInput, StaffListQuery, StaffMember, UpdateStaffAccessInput } from '#shared/contracts/staff'
import { sameStaffAccess } from '#shared/utils/staff-access'
import type { CreateOnceRequest } from '~/utils/create-once'

export type { StaffListQuery }

/** Who has access also counts toward the plan (D328). */
const COUNTED = ['staff', 'plan']

/** Updating, disabling and resetting one person must never overlap: all take this record lock. */
const lockOf = (id: string) => `staff:${id}`

/** Paginated staff list (people with access). Refetches whenever `query` changes. */
export function useStaffList(query: MaybeRefOrGetter<Partial<StaffListQuery>>) {
  return useApiQuery('staff:list', request => apiClient.admin.staff.list(toValue(query), request), {
    watch: [() => ({ ...toValue(query) })],
  })
}

/** One person, read only when asked: their current version, for a dialog opened with an older one. */
export function useStaffReview(id: string) {
  return useApiQuery(`staff-review:${id}`, request => apiClient.admin.staff.get({ userId: id }, request), { immediate: false })
}

/**
 * Staff mutations. State is shared app-wide by mutation id, so a row knows it's being saved even
 * after the form that started it was closed.
 */
export function useStaffMutations() {
  const nuxtApp = useNuxtApp()
  function refreshAfterFailure(error: ApiError) {
    if (error.retryable || error.kind === 'unknown' || error.status === 404 || error.code === 'VERSION_CONFLICT') {
      void nuxtApp.runWithContext(() => invalidate(...COUNTED))
    }
  }

  const create = useMutation(
    (request: CreateOnceRequest<CreateStaffInput>) =>
      createOnceAndCheck(request, (body, idempotencyKey) => apiClient.admin.staff.create(body, { idempotencyKey })),
    {
      id: 'staff:create',
      onError: refreshAfterFailure,
      // Same email in flight = the same submission (double submit).
      key: ({ body }) => body.email,
      successMessage: ({ record: { staff, temporaryPassword, passwordLost } }) => temporaryPassword || passwordLost
        ? `Account for ${staff.name} created`
        : `${staff.name} already had an account and now has staff access`,
      errorMessage: ({ body }) => `Could not add ${body.email}`,
      invalidate: COUNTED,
    },
  )

  const updateAccess = useMutation(
    async ({ member, body }: { member: StaffMember, body: UpdateStaffAccessInput }) => {
      try {
        return await apiClient.admin.staff.update({ userId: member.id, ...body })
      }
      catch (cause) {
        const error = ApiError.from(cause)
        if (!error.retryable && error.kind !== 'unknown' && error.code !== 'VERSION_CONFLICT') throw error
        // Only read back this person. A filtered page cannot tell whether the change landed.
        const current = await apiClient.admin.staff.get({ userId: member.id })
        if (current.version !== member.version && sameStaffAccess(current, body)) return current
        if (current.version === member.version) throw error
        throw new ApiError('Access changed. Reload and review the saved roles before saving again.', { kind: 'conflict', status: 409, code: 'VERSION_CONFLICT' })
      }
    },
    {
      id: 'staff:update-access',
      onError: refreshAfterFailure,
      key: ({ member }) => member.id,
      lock: ({ member }) => lockOf(member.id),
      successMessage: (_, { member }) => `Access of ${member.name} updated`,
      errorMessage: ({ member }) => `Could not update ${member.name}`,
      invalidate: COUNTED,
    },
  )

  const disable = useMutation(
    async (member: StaffMember) => {
      try {
        await apiClient.admin.staff.disable({ userId: member.id, version: member.version })
      }
      catch (cause) {
        const error = ApiError.from(cause)
        if (!error.retryable && error.kind !== 'unknown' && error.status !== 404) throw error
        try {
          await apiClient.admin.staff.get({ userId: member.id })
        }
        catch (readFailure) {
          const check = ApiError.from(readFailure)
          if (check.status === 404 && check.code === 'NOT_FOUND') return
          throw check
        }
        throw error
      }
    },
    {
      id: 'staff:disable',
      onError: refreshAfterFailure,
      key: member => member.id,
      lock: member => lockOf(member.id),
      removes: true,
      confirm: member => ({
        title: `Disable ${member.name}?`,
        description: 'They lose admin and branch access and are signed out everywhere. Their account keeps working as a customer, and you can give them access again later.',
        confirmLabel: 'Disable',
        danger: true,
      }),
      successMessage: (_, member) => `${member.name} no longer has staff access`,
      errorMessage: member => `Could not disable ${member.name}`,
      invalidate: COUNTED,
    },
  )

  /**
   * A new temporary password for someone who forgot theirs (step 10.1, D115). The page shows it
   * once, like a new account's; they're signed out everywhere and choose their own at sign-in.
   * After a lost or conflicting answer the list is read again, so another reset is accepted.
   */
  const resetPassword = useMutation(
    (member: StaffMember) => sendPasswordReset(() => apiClient.admin.staff.resetPassword({ userId: member.id, version: member.version })),
    {
      id: 'staff:reset-password',
      onError: refreshAfterFailure,
      key: member => member.id,
      lock: member => lockOf(member.id),
      confirm: member => ({
        title: `Reset ${member.name}'s password?`,
        description: 'You get a temporary password to give them. Their current password stops working and they\'re signed out everywhere. They choose a new one when they sign in.',
        confirmLabel: 'Reset password',
        danger: true,
      }),
      successMessage: false,
      errorMessage: member => `Could not reset ${member.name}'s password`,
      invalidate: ['staff'],
    },
  )

  return {
    create,
    updateAccess,
    disable,
    resetPassword,
    /** Any operation in flight for this person: disable their row actions. */
    isBusy: (id: string) => updateAccess.isPending(id) || disable.isPending(id) || resetPassword.isPending(id),
  }
}
