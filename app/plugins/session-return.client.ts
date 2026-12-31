import { useDocumentVisibility, useEventListener } from '@vueuse/core'
import { isAdminPath } from '~/features/auth'
import { counterHomePath, isCounterPath } from '~/features/counter'
import { isPlatformPath } from '~/features/platform'

/** Back in view, a workspace asks who is signed in again when the last answer is older than this. */
const CHECK_AFTER_MS = 60_000

/**
 * A workspace tab that comes back checks its session (D334), with the same `GET …/me` as on opening:
 * the sign-in, or a support visit, may have ended while nothing on the page asked the server. Then
 * the page goes to its sign-in, like any lost session (`plugins/api.ts`).
 *
 * At most once a minute per tab when it is visible again, and each time the browser brings the page
 * back from its back/forward cache. No answer (offline, too many requests) signs nobody out, and the
 * next return asks again. The customer site needs nothing here: its account is a query, refetched on
 * return by `plugins/data-freshness.client.ts`.
 */
export default defineNuxtPlugin(() => {
  const router = useRouter()
  const visibility = useDocumentVisibility()
  const sessions = {
    admin: useWorkspaceSession('admin'),
    counter: useWorkspaceSession('counter'),
    platform: useWorkspaceSession('platform'),
  }

  function check(restored = false) {
    const { path } = router.currentRoute.value
    const session = isAdminPath(path) ? sessions.admin : isCounterPath(path) ? sessions.counter : isPlatformPath(path) ? sessions.platform : undefined
    if (!session?.user.value || session.signingOut.value) return
    // The counter's branch picker checks at every return by itself, hiding the branches meanwhile.
    if (path === counterHomePath(splitTenantUrl(path)?.slug ?? '')) return
    if (restored || Date.now() - session.checkedAt.value >= CHECK_AFTER_MS) void session.fetchSession()
  }

  watch(visibility, (state) => {
    if (state === 'visible') check()
  })
  useEventListener(window, 'pageshow', (event) => {
    if (event.persisted) check(true)
  })
})
