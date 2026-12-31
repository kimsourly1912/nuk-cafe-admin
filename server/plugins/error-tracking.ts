import { trackServerError } from '#server/utils/error-tracking'

/**
 * Every error Nitro sees, in a page, a file route or the API, goes to error tracking (D330), which
 * leaves out the expected ones. Nitro passes this promise to `waitUntil`: the response doesn't wait.
 * Scheduled jobs report theirs in `runJob`.
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('error', (error, { event }) => trackServerError(error, { event }))
})
