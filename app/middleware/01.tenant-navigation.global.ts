/** A route through an account page must not carry another cafe's cached sessions/data (D141). */
export default defineNuxtRouteMiddleware(async (to) => {
  if (useError().value && (import.meta.server || useNuxtApp().isHydrating)) return
  const bound = useState<string | null>('tenant:app', () => null)
  const next = tenantNavigation(bound.value, to.path)
  if (next.reload) {
    if (!await useLeaveGuard().confirmLeave()) return abortNavigation()
    return navigateTo(to.fullPath, { external: true, replace: true })
  }
  bound.value = next.tenant
  // This page's cafe has a new address (D319): the next page opens there, as a full page load.
  if (import.meta.server) return
  const moved = useCafeMoved()
  const target = moved.newAddress(to.fullPath)
  if (!target) return
  if (!await useLeaveGuard().confirmLeave()) return abortNavigation()
  moved.carryDrafts()
  return navigateTo(target, { external: true })
})
