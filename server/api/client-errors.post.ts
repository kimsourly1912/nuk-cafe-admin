import { defineEventHandler, setResponseStatus } from 'h3'
import { clientErrorSchema } from '#shared/contracts/client-errors'
import { log } from '#server/utils/log'
import { readValidBody } from '#server/utils/validation'

/**
 * `POST /api/client-errors` (D149): a browser error nobody caught, one structured line in Workers
 * Logs ("Browser error", searchable by code, area and build). Same-origin only (the origin check)
 * and rate limited per address with a dedicated binding. The app sends at most 10 per page load.
 */
export default defineEventHandler(async (event) => {
  const report = await readValidBody(event, clientErrorSchema)
  log('error', 'Browser error', report, event)
  setResponseStatus(event, 204)
  return null
})
