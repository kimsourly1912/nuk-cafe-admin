import { ofetch } from 'ofetch'
import type { ClientErrorReport } from '#shared/contracts/client-errors'
import { isAdminPath } from '~/features/auth'
import { isCounterPath } from '~/features/counter'
import { isPlatformPath } from '~/features/platform'

function errorArea(path: string): ClientErrorReport['area'] {
  if (isAdminPath(path)) return 'admin'
  if (isCounterPath(path)) return 'counter'
  if (isPlatformPath(path)) return 'platform'
  if (path.startsWith('/table/')) return 'table'
  return splitTenantUrl(path) ? 'shop' : 'site'
}

/**
 * Safety net for errors nobody caught (e.g. an event handler without try/catch).
 * Handled errors never reach this. Prefer explicit `useNotify().error(...)` at the call site.
 *
 * In the browser, each one is also reported to the server (D149, `POST /api/client-errors`, into
 * Workers Logs), so an error on a customer's phone or a counter tablet doesn't go unseen. Our API's
 * own failures aren't: the server logged them already. With a Sentry DSN set it goes there too, with
 * its stack and without its text (D331).
 */
export default defineNuxtPlugin({
  name: 'errors',
  setup(nuxtApp) {
    const notify = useNotify()
    const reporter = import.meta.client
      ? createClientErrorReporter({
          // `ofetch`, like the API plugin: `$fetch` types an address against every route of ours.
          send: report => void ofetch('/api/client-errors', {
            method: 'POST',
            body: report,
            keepalive: true,
            credentials: 'omit',
            referrerPolicy: 'origin',
          }).catch(() => {}),
          area: () => errorArea(window.location.pathname),
          build: useRuntimeConfig().app.buildId,
        })
      : null
    const track = useErrorTracking(() => errorArea(window.location.pathname))

    nuxtApp.hook('vue:error', (error) => {
      notify.error('Unexpected error', error)
      reporter?.report('vue', error)
      track(error)
    })
    // The app couldn't start or shows its error page.
    nuxtApp.hook('app:error', track)

    if (import.meta.client) {
      window.addEventListener('unhandledrejection', (event) => {
        if (event.reason instanceof ApiError) notify.error('Unexpected error', event.reason)
        reporter?.report('rejection', event.reason)
        track(event.reason)
      })
      // A script error outside Vue (a timer, a listener). An image that fails to load also fires
      // `error`, but not as an `ErrorEvent` with an error; another site's script only says "Script error.".
      window.addEventListener('error', (event) => {
        if (!(event instanceof ErrorEvent) || !event.error) return
        reporter?.report('error', event.error)
        track(event.error)
      })
    }
  },
})
