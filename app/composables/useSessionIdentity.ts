export type SessionSurface = 'admin' | 'counter' | 'platform' | 'account'
export type AuthChange = 'login' | 'logout'
/** `guest-left`: a guest cleared this device (D317). */
export type AuthEvent = AuthChange | 'refresh' | 'guest-left'

/** One browser identity, with separate authorization sessions for each workspace. */
export function useSessionIdentity() {
  const nuxtApp = useNuxtApp()
  const state = useState<{ known: boolean, userId: string | null, generation: number }>('session-identity', () => ({ known: false, userId: null, generation: 0 }))
  const generation = computed(() => state.value.generation)

  function advance(signedIn: boolean, source?: SessionSurface) {
    state.value.generation++
    return nuxtApp.callHook('app:session-changed', { signedIn, source })
  }

  /** Initial discovery is not a change. A later, different identity clears the old one's data. */
  function observe(userId: string | null, source: SessionSurface) {
    const changed = state.value.known && state.value.userId !== userId
    state.value.known = true
    state.value.userId = userId
    if (changed) void advance(userId !== null, source)
  }

  /** Auth writes know the cookie changed before the next surface session has answered. */
  async function change(event: AuthChange, source?: SessionSurface, broadcast = true) {
    if (event === 'logout' && state.value.known && state.value.userId === null) return
    state.value.known = event === 'logout'
    state.value.userId = null
    const nextGeneration = generation.value + 1
    await advance(event === 'login', source)
    if (broadcast && generation.value === nextGeneration) await nuxtApp.callHook('app:auth-changed', event)
  }

  /**
   * After the person signed out or deleted their account (D317): what this browser keeps for them,
   * such as every cafe's cart, goes. Never for a session that only ended (expired, signed out from
   * another device, a password reset): that is `change('logout')` alone.
   */
  async function forgetVisitor() {
    await nuxtApp.callHook('app:visitor-left')
  }

  /**
   * "Not you?" (D317): the guest's session ended. Guests are no account, so `change` sees nothing
   * to leave; this forgets what the guest left here, and what every open tab knows of them.
   */
  async function guestLeft(broadcast = true) {
    if (broadcast) await forgetVisitor()
    await advance(false, 'account')
    if (broadcast) await nuxtApp.callHook('app:auth-changed', 'guest-left')
  }

  function assertCurrent(startedIn: number) {
    if (generation.value !== startedIn) throw new ApiError('This request is no longer current.', { kind: 'aborted', status: 0 })
  }

  /** Password/2FA flags changed for this identity; keep its forms and data while rechecking. */
  async function updated() {
    await nuxtApp.callHook('app:auth-changed', 'refresh')
    await nuxtApp.runWithContext(() => invalidateInThisTab(['account', 'account-sessions']))
  }

  function matchesUser(userId: string) {
    return state.value.known && state.value.userId === userId
  }

  return { matchesUser, generation, isSignedIn: computed(() => state.value.known && state.value.userId !== null), observe, change, forgetVisitor, guestLeft, updated, assertCurrent }
}
