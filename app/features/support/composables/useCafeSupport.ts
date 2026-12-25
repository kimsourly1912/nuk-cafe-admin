import type { SupportVisit } from '#shared/contracts/support'

/** Support access in the cafe's admin (P5, D193): the owner's grant and who looked. */

export function useCafeSupport() {
  return useApiQuery('support:cafe', request => apiClient.admin.support.get(undefined, request))
}

export function useCafeSupportMutations() {
  const allow = useMutation(
    (_input: Record<string, never>) => apiClient.admin.support.allow(),
    {
      id: 'support:allow',
      key: () => 'support',
      confirm: () => ({
        title: 'Allow platform support for 24 hours?',
        description: 'The platform team can look at this cafe\'s admin, read-only: the menu, orders, reports, staff and settings. They can\'t change anything. You can end it at any time.',
        confirmLabel: 'Allow for 24 hours',
      }),
      successMessage: () => 'Platform support is allowed for 24 hours',
      errorMessage: () => 'Could not allow platform support',
      invalidate: ['support'],
    },
  )

  const end = useMutation(
    (grantId: string) => apiClient.admin.support.end({ grantId }),
    {
      id: 'support:end',
      key: () => 'support',
      confirm: () => ({
        title: 'End platform support now?',
        description: 'Anyone from the platform team looking at this cafe is shut out at once.',
        confirmLabel: 'End now',
      }),
      successMessage: () => 'Platform support has ended',
      errorMessage: () => 'Could not end platform support',
      invalidate: ['support'],
    },
  )

  const endVisit = useMutation(
    (visit: SupportVisit) => apiClient.admin.support.endVisit({ visitId: visit.id }),
    {
      id: 'support:end-visit',
      key: visit => visit.id,
      confirm: () => ({
        title: 'End this visit now?',
        description: 'This person is shut out at once, on every device they have this cafe open on. Platform support stays allowed: they can open the cafe again with a fresh code. End platform support to stop that too.',
        confirmLabel: 'End visit',
      }),
      successMessage: () => 'The visit has ended',
      errorMessage: () => 'Could not end the visit',
      invalidate: ['support'],
    },
  )

  return { allow, end, endVisit, busy: computed(() => allow.isPending() || end.isPending()) }
}

/** A platform user ends their own support visit before leaving the cafe workspace. */
export function useLeaveSupportVisit() {
  return useMutation(apiClient.platform.support.close, {
    id: 'support:leave',
    scope: 'platform',
    successMessage: false,
    errorMessage: 'Could not leave the support visit',
  })
}
