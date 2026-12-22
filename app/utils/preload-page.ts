import type { RouteLocationNormalized } from 'vue-router'

/** The app's layouts, each its own file: the ones Nuxt loads, so nothing is fetched twice. */
const layouts = import.meta.client ? import.meta.glob('~/layouts/*.vue') : {}

/**
 * Starts loading a page's code and its layout's while the sign-in check waits for the session
 * (D309). Nothing waits for them and nothing shows: the check still decides what opens. A file that
 * fails to load is asked for again, and reported, when the page opens.
 *
 * On a full page load the router has the page's code already, from before any middleware ran; the
 * layout's waited for the answer. Moving into a workspace from inside the app, both waited.
 * `preloadRouteComponents` leaves the layout out, and Nuxt's own layout preload starts too late.
 */
export function preloadPage(to: RouteLocationNormalized) {
  if (import.meta.server) return
  void preloadRouteComponents(to.fullPath)
  void layouts[`/layouts/${to.meta.layout ?? 'default'}.vue`]?.().catch(() => undefined)
}
