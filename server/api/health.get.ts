import type { H3Event } from 'h3'
import { healthAnswer, shareCheck } from '#server/utils/health'
import type { HealthAnswer } from '#server/utils/health'

const shared = shareCheck<HealthAnswer | null>()

/** `null` when the database can't be reached or scheduled work is late. */
async function check(event: H3Event, until: Date): Promise<HealthAnswer | null> {
  try {
    const maintenance = useRuntimeConfig(event).maintenance
    return await healthAnswer(useDb(), { notificationMaxAgeSeconds: Number(maintenance.notificationMaxAgeSeconds), deliveryMaxAgeSeconds: Number(maintenance.deliveryMaxAgeSeconds) }, until)
  }
  catch (error) {
    log('error', 'Health check: dependency unavailable', { error: String(error) }, event)
    return null
  }
}

/**
 * `GET /api/health`: 200 when the Worker can reach its database, 503 when not; no details
 * either way, except that a database over 6 or 8 GB is said (docs/server/operations.md →
 * Monitoring). The deploy's smoke check and the watchdog call it. One check answers every request
 * to a Worker instance for about 10 seconds (D327).
 */
export default defineEventHandler(async (event) => {
  const answer = await shared(until => check(event, until), running => event.waitUntil(running))
  if (answer) return answer
  setResponseStatus(event, 503)
  return { status: 'unavailable' }
})
