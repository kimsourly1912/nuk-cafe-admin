import type { H3Event } from 'h3'
import { sharedPageAddress } from '#server/utils/shared-page'

/**
 * One cached render per shared page (a cafe's menu, the platform's public pages), whatever query its
 * link carries (D321). Nitro's route cache has no option for this: it keys on `originalUrl`, and the
 * page renders `event.path`. The middlewares in between still see the whole address, so a moved cafe's redirect keeps the query.
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('request', (event: H3Event) => {
    const address = sharedPageAddress(event.path)
    if (!address) return
    event.node.req.originalUrl = address
    // The cache passes range requests by; a page has no use for them.
    delete event.node.req.headers.range
  })
  nitroApp.hooks.hook('render:before', ({ event }) => {
    event._path = sharedPageAddress(event.path) ?? event._path
  })
})
