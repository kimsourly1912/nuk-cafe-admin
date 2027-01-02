import type { AnswerGuestOrdersInput } from '#shared/contracts/account'

/**
 * Answers the question about this device's guest orders (D317). The server knows which guest: only
 * the answer is sent. Its failure is a toast; a question that is gone is asked again from the server.
 */
export function useAnswerGuestOrders() {
  return useMutation(
    (input: AnswerGuestOrdersInput) => apiClient.account.answerGuestOrders(input),
    {
      id: 'account:guest-orders',
      successMessage: ({ added }, { add }) => {
        if (!add) return false
        return added ? `Added ${pluralize(added, ['order', 'orders'])} to your account` : 'Orders from this device now go to your account'
      },
      errorMessage: 'Couldn\'t save your answer',
      invalidate: ['account', 'orders'],
      onError: () => void invalidate('account'),
    },
  )
}

/**
 * "Not you?" (D317): a guest clears this device. Ends the guest's session, then forgets the name,
 * the carts and their notes in every open tab. The orders stay with the cafe.
 */
export function useClearDevice() {
  const authFetch = useAuthRequest()
  const identity = useSessionIdentity()
  const confirm = useConfirm()
  const confirmSignOut = useConfirmedSignOut()
  const notify = useNotify()
  const tenantPath = useTenantPath()
  const nuxtApp = useNuxtApp()

  return async () => {
    const menu = tenantPath('/')
    const sure = await confirm({
      title: 'Clear this device?',
      description: 'This removes the items in your order and the list of your orders from this device. Orders already placed stay at the cafe, but you can\'t open them here any more.',
      confirmLabel: 'Clear device',
      danger: true,
    })
    if (!sure || !await confirmSignOut(() => authFetch('/sign-out'), () => identity.guestLeft())) return
    await nuxtApp.runWithContext(() => navigateTo(menu))
    notify.success('This device is cleared')
  }
}
