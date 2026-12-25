import { useDocumentVisibility, useIntervalFn } from '@vueuse/core'
import { classifyError } from '~/features/errors'

/** How often a page of a paused cafe asks whether it is back. */
const CHECK_MS = 30_000

/**
 * Pages of a paused cafe recover by themselves after Resume (D320, `useCafePause`): while the pause
 * lasts and the tab is visible, the cafe's public profile is asked every 30 seconds and on return to
 * the tab. Once it is back, the paused page loads again and every other page refreshes its data.
 */
export default defineNuxtPlugin((nuxtApp) => {
  const { paused } = useCafePause()
  const error = useError()
  const visibility = useDocumentVisibility()
  const slug = () => splitTenantUrl(window.location.pathname)?.slug
  const onPausedPage = () => Boolean(error.value) && classifyError(error.value!, slug()) === 'cafe-paused'

  async function check() {
    const cafeSlug = slug()
    if (visibility.value !== 'visible' || !cafeSlug) return
    try {
      if ((await apiClient.cafes.profile({ cafeSlug })).status === 'active') paused.value = false
    }
    catch {
      // Offline or a failed answer: the next check asks again.
    }
  }

  const { pause, resume } = useIntervalFn(check, CHECK_MS, { immediate: false })
  // The server's paused page: nothing in the app asked the cafe's API yet.
  watch(error, () => {
    if (onPausedPage()) paused.value = true
  }, { immediate: true })
  watch(paused, (isPaused) => {
    if (isPaused) return resume()
    pause()
    if (onPausedPage()) reloadNuxtApp({ force: true })
    else void nuxtApp.runWithContext(() => invalidateAll())
  })
  if (paused.value) resume()
  watch(visibility, (state) => {
    if (state === 'visible' && paused.value) void check()
  })
})
