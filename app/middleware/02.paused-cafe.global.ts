import { TENANT_SUSPENDED } from '#shared/contracts/cafe'
import { pageOpensWhilePaused } from '#shared/contracts/paused-cafe'

/**
 * Moving inside the app while the platform has paused the cafe (D323): a page that doesn't work then
 * shows the paused page, as the server does for its address (`server/middleware/31.cafe-pages.ts`).
 */
export default defineNuxtRouteMiddleware((to) => {
  if (import.meta.server || useError().value || !useCafePause().paused.value) return
  if (!splitTenantUrl(to.path) || pageOpensWhilePaused(to.path)) return
  return abortNavigation(createError({ status: 403, statusText: 'This cafe is paused at the moment.', data: { code: TENANT_SUSPENDED }, fatal: true }))
})
