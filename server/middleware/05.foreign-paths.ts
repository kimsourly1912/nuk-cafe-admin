import { isForeignPath } from '#server/utils/foreign-paths'

/**
 * A plain 404 for addresses of other software (D329), before anything that costs: rate limits, the
 * database, the session and rendering a page. Every other unknown address gets the app's "not found" page.
 */
export default defineEventHandler((event) => {
  if (!isForeignPath(event.path)) return
  setResponseStatus(event, 404)
  setResponseHeader(event, 'Content-Type', 'text/plain; charset=utf-8')
  return 'Not found'
})
