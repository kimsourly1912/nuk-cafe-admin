import { trackingOrigin } from '#shared/error-tracking/dsn'
import { isReportable } from './client-errors'

/**
 * Sends an uncaught browser error to Sentry (D330) when a DSN is set. The code that does it is a
 * chunk of its own, asked for at the first error: a page without one never loads it.
 */
export function useErrorTracking(area: () => string) {
  const config = useRuntimeConfig()
  if (import.meta.server || !trackingOrigin(config.public.sentry.dsn)) return () => {}
  const settings = { ...config.public.sentry, release: config.app.buildId }
  const seen = new WeakSet<object>()

  return function track(error: unknown) {
    // Nuxt can announce one error twice (`vue:error`, then `app:error`).
    if (!isReportable(error) || typeof error !== 'object' || seen.has(error!)) return
    seen.add(error!)
    const where = area()
    void import('./error-tracking.browser')
      .then(({ reportBrowserError }) => reportBrowserError(error, where, settings))
      .catch(() => {})
  }
}
