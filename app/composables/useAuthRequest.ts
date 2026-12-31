import { ofetch } from 'ofetch'
import { CUSTOMER_SIGN_IN_HEADER } from '#shared/utils/customer-sign-in'
import { HUMAN_CHECK_HEADER, humanCheckAction } from '#shared/utils/human-check'
import type { SessionSurface } from './useSessionIdentity'

/** Loaded apart: every page uses this composable, few of them show the check (D313). */
const loadHumanCheck = () => import('~/components/HumanCheckModal.vue')

/** Which site a page's sign-in belongs to: a cafe's admin or counter, the console, or the customers'. */
function surfaceOf(path: string): SessionSurface {
  const inCafe = splitTenantUrl(path)?.path
  if (inCafe?.startsWith('/admin')) return 'admin'
  if (inCafe?.startsWith('/counter')) return 'counter'
  return path.startsWith('/platform') ? 'platform' : 'account'
}

/** Existing auth transport, with a fresh on-demand browser token for sensitive actions (D217). */
export function useAuthRequest() {
  const config = useRuntimeConfig().public.humanCheck
  const overlay = useOverlay()
  const router = useRouter()
  const identity = useSessionIdentity()
  // In the browser's memory before Sign in is pressed. A failed load is tried again when it's needed.
  if (config.enabled) onNuxtReady(() => void loadHumanCheck().catch(() => {}))

  return async <T>(path: string, body: Record<string, unknown> = {}, options: { signIn?: boolean } = {}): Promise<T> => {
    const startedIn = identity.generation.value
    const action = humanCheckAction(path)
    const headers: Record<string, string> = {}
    // Only a customer sign-in may offer to add this browser's guest orders (D317).
    if (surfaceOf(router.currentRoute.value.path) === 'account') headers[CUSTOMER_SIGN_IN_HEADER] = '1'
    if (config.enabled && action) {
      if (!import.meta.client || !config.siteKey) {
        throw new ApiError('Browser verification is unavailable. Try again shortly.', { kind: 'business', status: 0, code: 'HUMAN_CHECK_UNAVAILABLE' })
      }
      const before = router.currentRoute.value.fullPath
      const { default: HumanCheckModal } = await loadHumanCheck()
      identity.assertCurrent(startedIn)
      const token = await overlay.create(HumanCheckModal, { destroyOnClose: true }).open({ action }).result
      if (!token || router.currentRoute.value.fullPath !== before) {
        throw new ApiError('Browser check cancelled. Try again when you are ready.', { kind: 'business', status: 0, code: 'HUMAN_CHECK_CANCELLED' })
      }
      headers[HUMAN_CHECK_HEADER] = token
    }
    // Never retry an auth write with a single-use token. A new submit creates a new widget/token.
    try {
      const result = await ofetch<T>(`/api/auth${path}`, { method: 'POST', body, headers, retry: 0, timeout: 30_000 })
      const signedIn = (path === '/sign-in/email' && passwordStepOf(result) === 'signed-in') || path === '/sign-up/email' || options.signIn
      const overtaken = identity.generation.value !== startedIn
      // This answer set the browser's cookie, also when another tab signed in while it was on its way:
      // the last answer is who is signed in, so every tab, this one too, reads the account again.
      if (signedIn || (path === '/sign-in/anonymous' && overtaken)) {
        await identity.change('login', surfaceOf(router.currentRoute.value.path))
      }
      if (!signedIn) identity.assertCurrent(startedIn)
      return result
    }
    catch (error) {
      identity.assertCurrent(startedIn)
      throw error
    }
  }
}
