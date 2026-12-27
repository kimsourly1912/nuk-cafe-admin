import type { RouterConfig } from 'nuxt/schema'
import type { RouteRecordRaw } from 'vue-router'
import { createWebHistory } from 'vue-router'

/**
 * Studio's pages (`studio: true` in their meta) where this environment has Studio off (D324): not
 * found, and without their component. On a full page load the router fetches the page's code before
 * any middleware runs, so refusing it there would still download Studio. The address stays known, or
 * `/admin/branches/looks` would open as a branch named "looks".
 */
function withoutStudio(route: RouteRecordRaw): RouteRecordRaw {
  if (!route.meta?.studio) return route
  const { path, name, meta } = route
  return { path, name, meta: { ...meta, validate: () => false }, component: { render: () => null } }
}

export default {
  /**
   * The browser's history with an entry for every open overlay, so Back closes it (D201,
   * `app/utils/overlay-history.ts`). The server keeps Nuxt's own memory history.
   */
  history: base => (import.meta.client ? overlayHistory().wrap(createWebHistory(base)) : undefined),
  routes: routes => (useRuntimeConfig().public.studio ? routes : routes.map(withoutStudio)),
} satisfies RouterConfig
