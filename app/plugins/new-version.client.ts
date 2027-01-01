import type { RouteLocationNormalized } from 'vue-router'

/**
 * A newer build deployed while this tab was open (D149). Nuxt compares its build with the deployed
 * `builds/latest.json` every 5 minutes (`experimental.checkOutdatedBuildInterval`) and calls
 * `app:manifest:update` once it differs. From then on the next route change is a full page load,
 * after the route guards, so a dirty form is asked about first; `<NewVersionBanner>` offers the
 * reload on a page that stays open. So is opening a page whose file is gone from the server.
 *
 * This is Nuxt's own chunk-reload plugin (off: `experimental.emitRouteChunkError: 'manual'`) with one
 * difference: it loads a page only when the server answers (`usePageReload`, D338). `reloadNuxtApp`
 * loads the same address at most once in 10 seconds, so a page that keeps failing never loops.
 */
export default defineNuxtPlugin((nuxtApp) => {
  const available = useNewVersion()
  const router = useRouter()
  const { canReload } = usePageReload()

  const chunkErrors = new Set<unknown>()
  /** The last page asked for: an older one's check may end after it. */
  let latest: RouteLocationNormalized | undefined
  router.beforeEach((to) => {
    latest = to
    chunkErrors.clear()
  })
  const load = (to: RouteLocationNormalized) => {
    if (latest === to) reloadNuxtApp({ path: to.fullPath, persistState: true })
  }

  nuxtApp.hook('app:manifest:update', () => {
    available.value = true
  })
  router.beforeResolve(async (to) => {
    if (!available.value) return
    if (!await canReload()) return false
    load(to)
  })

  nuxtApp.hook('app:chunkError', ({ error }) => {
    chunkErrors.add(error)
  })
  router.onError(async (error, to) => {
    if (chunkErrors.has(error) && await canReload()) load(to)
  })
})
