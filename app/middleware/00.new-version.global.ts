/**
 * With a newer build deployed, every page change is a full page load (`plugins/new-version.client.ts`).
 * First of all middleware (they run by file name): without an answer from the server this page stays,
 * before the leave guard asks to discard what was typed (D338).
 */
export default defineNuxtRouteMiddleware(async () => {
  if (import.meta.server || !useNewVersion().value) return
  if (!await usePageReload().canReload()) return abortNavigation()
})
