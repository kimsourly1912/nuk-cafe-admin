/**
 * Where the signed-in account is signed in (Your devices, D243): `GET /api/me/sessions`, newest
 * first, this browser marked. Identity-bound like every query: cleared on a session change.
 */
export function useAccountSessions() {
  return useApiQuery('account-sessions:list', request => apiClient.account.sessions(undefined, request))
}

/**
 * **Sign out other devices** (D243): Better Auth's `/revoke-other-sessions` ends every session of
 * the account but this browser's. Asks first.
 */
export function useSignOutOtherDevices(sessions: ReturnType<typeof useAccountSessions>) {
  const authFetch = useAuthRequest()
  const identity = useSessionIdentity()
  const assertActive = useAuthCompletion()
  const nuxtApp = useNuxtApp()
  const refreshDevices = () => nuxtApp.runWithContext(() => invalidate('account-sessions'))

  return useMutation(async () => {
    const startedIn = identity.generation.value
    try {
      await authFetch('/revoke-other-sessions')
      return 'acknowledged' as const
    }
    catch (cause) {
      const error = ApiError.from(cause)
      if (!error.retryable) throw error
      // A new device could have signed in since the write. Read once, never replay it.
      identity.assertCurrent(startedIn)
      await refreshDevices()
      identity.assertCurrent(startedIn)
      assertActive()
      const devices = sessions.data.value
      // Failed refreshes can retain the previous list. Only trust a successful read.
      if (sessions.status.value !== 'success' || !devices?.some(device => device.current)) {
        throw new ApiError('Check your connection and reload Your devices.', { kind: 'business', status: 0, cause })
      }
      if (devices.length !== 1) {
        throw new ApiError('Other devices are signed in. Review the list before trying again.', { kind: 'business', status: 0, cause })
      }
      return 'verified' as const
    }
  }, {
    id: 'account-sessions:sign-out-others',
    confirm: {
      title: 'Sign out your other devices?',
      description: 'Every other phone, tablet and computer signed in to this account must sign in again. This one stays signed in.',
      confirmLabel: 'Sign out other devices',
    },
    successMessage: result => result === 'verified' ? 'Only this device is signed in' : 'Signed out on your other devices',
    errorMessage: 'Sign-out not confirmed',
    onSuccess: (result) => {
      if (result === 'acknowledged') void refreshDevices().catch(() => {})
    },
  })
}
