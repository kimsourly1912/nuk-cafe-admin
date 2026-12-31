import type { RouteLocationRaw } from 'vue-router'
import { STAFF_LOCKED } from '#shared/contracts/plan-values'
import type { ApiFetchOptions } from '~/utils/api-fetch'
import type { SessionSurface } from './useSessionIdentity'

type WorkspaceSurface = Exclude<SessionSurface, 'account'>
const SESSION_KEYS = { admin: 'staff-session', counter: 'counter-session', platform: 'platform-session' } as const

/** Longest wait for the sign-in page to replace the page being left, before clearing anyway. */
const PAGE_SWAP_TIMEOUT = 2000

/** Each workspace's session check, a procedure of the API contract (D291): `GET …/me`. */
const SESSION_READS = {
  admin: (options: ApiFetchOptions) => apiClient.admin.session.get(undefined, options),
  counter: (options: ApiFetchOptions) => apiClient.counter.session.get(undefined, options),
  platform: (options: ApiFetchOptions) => apiClient.platform.session.get(undefined, options),
} satisfies Record<WorkspaceSurface, (options: ApiFetchOptions) => Promise<{ userId: string }>>

/** The session a workspace's check answers: `AdminSession`, `CounterSession`, `PlatformSession`. */
export type WorkspaceSessionOf<S extends WorkspaceSurface> = Awaited<ReturnType<typeof SESSION_READS[S]>>

/** Shared lifecycle only; each feature still owns its authorization and sign-in rules. */
export function useWorkspaceSession<S extends WorkspaceSurface>(surface: S) {
  type T = WorkspaceSessionOf<S>
  const key = SESSION_KEYS[surface]
  // Captured now: `leaveSignedOut` runs after an `await`, where the Nuxt context is gone.
  const nuxtApp = useNuxtApp()
  const identity = useSessionIdentity()
  const user = useState<T | null>(`${key}:user`, () => null)
  const checked = useState(`${key}:checked`, () => false)
  /** When the server last answered who this is, for `plugins/session-return.client.ts`. */
  const checkedAt = useState(`${key}:checked-at`, () => 0)
  const error = useState<ApiError | undefined>(`${key}:error`, () => undefined)
  /** Refused because the person is over the cafe's plan (D328): they stay signed in, and the sign-in page says so. */
  const locked = useState(`${key}:locked`, () => false)
  const revision = useState(`${key}:revision`, () => 0)
  const confirmSignOut = useConfirmedSignOut()
  const signingOut = useState(`${key}:signing-out`, () => false)

  function setUser(next: T | null) {
    user.value = next
    checked.value = true
    checkedAt.value = Date.now()
    error.value = undefined
    locked.value = false
    if (next) identity.observe(next.userId, surface)
  }

  function reset(signedOut = false) {
    revision.value++
    user.value = null
    checked.value = signedOut
    error.value = undefined
    locked.value = false
  }

  async function fetchSession() {
    const read = ++revision.value
    const startedIn = identity.generation.value
    try {
      // TypeScript calls `SESSION_READS[surface]` as the union of the three, not the one `S` names.
      const next = await SESSION_READS[surface]({ isCurrent: () => read === revision.value }) as T
      if (read === revision.value && startedIn === identity.generation.value) setUser(next)
    }
    catch (cause) {
      if (read !== revision.value || startedIn !== identity.generation.value) return user.value
      const failure = ApiError.from(cause)
      if (failure.code === STAFF_LOCKED) refuseLocked()
      else if (failure.kind === 'unauthorized' || failure.status === 403) setUser(null)
      else if (failure.kind !== 'aborted') error.value = failure
    }
    return user.value
  }

  /** The server refused the person as over the plan, here or on any of the workspace's routes. */
  function refuseLocked() {
    revision.value++
    setUser(null)
    locked.value = true
  }

  /** An optimistic password/2FA update supersedes every earlier read, even for the same user. */
  function supersede() {
    revision.value++
  }

  /** A lost reply can leave a new password in place. Never replay the write. */
  async function changePassword(send: () => Promise<unknown>) {
    const startedIn = identity.generation.value
    const before = user.value
    try {
      await send()
    }
    catch (cause) {
      identity.assertCurrent(startedIn)
      const failure = ApiError.from(cause)
      if (failure.code === 'INVALID_PASSWORD') {
        throw new ApiError('Your current password is incorrect.', { kind: 'business', status: failure.status, code: failure.code, cause })
      }
      if (!failure.retryable) throw failure

      const read = revision.value + 1
      const current = await fetchSession()
      identity.assertCurrent(startedIn)
      // A session can confirm the requirement cleared, never which password was saved.
      if (read === revision.value && !error.value && before?.mustChangePassword
        && current?.userId === before.userId && current.mustChangePassword === false) {
        await identity.updated()
        identity.assertCurrent(startedIn)
        return 'cleared' as const
      }
      throw new ApiError('We could not confirm the password change. Sign in with your new password first. If needed, use Forgot password.', { kind: 'business', status: 0 })
    }
    identity.assertCurrent(startedIn)
    supersede()
    if (user.value?.mustChangePassword) user.value = { ...user.value, mustChangePassword: false }
    void fetchSession()
    await identity.updated()
    identity.assertCurrent(startedIn)
    return 'changed' as const
  }

  /** Keep the refusal panel available for an explicit retry until logout is confirmed. */
  async function signOutRefused(startedIn: number, send: () => Promise<unknown>, cause: unknown) {
    if (await confirmSignOut(send)) return
    identity.assertCurrent(startedIn)
    throw new WorkspaceRefusedError(NO_OTHER_ACCESS, cause)
  }

  async function leaveSignedOut(to: RouteLocationRaw, send: () => Promise<unknown>) {
    await confirmSignOut(send, startedIn => finishSignOut(to, startedIn))
  }

  /**
   * A voluntary sign-out, after the server has ended the session: moves to `to` (the sign-in page)
   * first, and clears this identity only once that page is on screen. Clearing first re-rendered
   * the page being left without its session and data: its empty states flashed before sign-in.
   * `signingOut` keeps the sign-in page's middleware from sending the still-known user back, and the
   * session-lost watchers from redirecting a second time. The identity is cleared even when the
   * navigation fails; then it moves again, as a plain signed-out navigation.
   */
  async function finishSignOut(to: RouteLocationRaw, startedIn: number) {
    const router = nuxtApp.$router
    const from = router.currentRoute.value.fullPath
    signingOut.value = true
    let moved: boolean
    let cleared = false
    let unhook = () => {}
    try {
      const swapped = new Promise<void>((resolve) => {
        unhook = nuxtApp.hooks.hookOnce('page:finish', () => resolve())
      })
      const failure = await nuxtApp.runWithContext(() => navigateTo(to))
      moved = !failure && router.currentRoute.value.fullPath !== from
      if (moved) {
        let timer: ReturnType<typeof setTimeout> | undefined
        await Promise.race([swapped, new Promise<void>((resolve) => {
          timer = setTimeout(resolve, PAGE_SWAP_TIMEOUT)
        })])
        clearTimeout(timer)
      }
    }
    finally {
      unhook()
      try {
        if (startedIn === identity.generation.value) {
          reset(true)
          await identity.change('logout', surface)
          cleared = identity.generation.value === startedIn + 1
          if (cleared) await identity.forgetVisitor()
        }
      }
      finally {
        signingOut.value = false
      }
    }
    if (!moved && cleared) await nuxtApp.runWithContext(() => navigateTo(to))
  }

  return { user, checked, checkedAt, error, locked, refuseLocked, signingOut, generation: identity.generation, setUser, reset, fetchSession, changePassword, supersede, leaveSignedOut, signOutRefused }
}

/** One sign-out at a time. Voluntary workspace sign-outs defer identity cleanup until their page swap. */
export function useConfirmedSignOut() {
  const identity = useSessionIdentity()
  const toast = useToast()
  const pending = useState('session-identity:logout-pending', () => false)

  return async (send: () => Promise<unknown>, finish?: (startedIn: number) => Promise<void>) => {
    if (pending.value) return false
    pending.value = true
    const startedIn = identity.generation.value
    try {
      try {
        await send()
      }
      catch {
        if (startedIn !== identity.generation.value) return false
        // A reply can go missing after the write. Never replay it against a new identity.
        const session = await apiFetch<unknown>('/auth/get-session', { cache: 'no-store', timeout: 5000 }).catch(() => undefined)
        if (startedIn !== identity.generation.value) return false
        if (session !== null) {
          toast.add({
            title: 'Sign-out not confirmed',
            description: 'Keep this device with you. Check your connection and try signing out again.',
            color: 'error',
            duration: 0,
          })
          return false
        }
      }
      if (startedIn !== identity.generation.value) return false
      if (finish) {
        await finish(startedIn)
        return true
      }
      await identity.change('logout')
      // A previously observed signed-out identity needs no further transition.
      return identity.generation.value === startedIn || identity.generation.value === startedIn + 1
    }
    finally {
      pending.value = false
    }
  }
}
