import { healthAnswer } from '#server/utils/health'

/**
 * `GET /api/health`: 200 when the Worker can reach its database, 503 when not; no details
 * either way, except that a database over 6 or 8 GB is said (docs/server/operations.md →
 * Monitoring). The deploy's smoke check and the watchdog call it.
 */
export default defineEventHandler(async (event) => {
  try {
    const maintenance = useRuntimeConfig(event).maintenance
    return await healthAnswer(useDb(), { notificationMaxAgeSeconds: Number(maintenance.notificationMaxAgeSeconds), deliveryMaxAgeSeconds: Number(maintenance.deliveryMaxAgeSeconds) })
  }
  catch (error) {
    log('error', 'Health check: dependency unavailable', { error: String(error) }, event)
    setResponseStatus(event, 503)
    return { status: 'unavailable' }
  }
})
