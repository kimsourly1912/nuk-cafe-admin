import type { RouterConfig } from 'nuxt/schema'
import type { RouteRecordRaw } from 'vue-router'
import { createWebHistory } from 'vue-router'

/**
 * A page this environment has switched off: Studio's (`studio: true` in its meta, D324) and Menu
 * Studio's (`menuStudio: true`, D345). Not found, and without its component: on a full page load the
 * router fetches the page's code before any middleware runs, so refusing it there would still
 * download the editor. The address stays known, or `/admin/branches/looks` would open as a branch
 * named "looks".
 */
function switchedOff(route: RouteRecordRaw): RouteRecordRaw {
  const { path, name, meta } = route
  return { path, name, meta: { ...meta, validate: () => false }, component: { render: () => null } }
}

export default {
  /**
   * The browser's history with an entry for every open overlay, so Back closes it (D201,
   * `app/utils/overlay-history.ts`). The server keeps Nuxt's own memory history.
   */
  history: base => (import.meta.client ? overlayHistory().wrap(createWebHistory(base)) : undefined),
  routes: (routes) => {
    const { studio, menuStudio } = useRuntimeConfig().public
    return routes.map(route => ((route.meta?.studio && !studio) || (route.meta?.menuStudio && !menuStudio) ? switchedOff(route) : route))
  },
} satisfies RouterConfig
