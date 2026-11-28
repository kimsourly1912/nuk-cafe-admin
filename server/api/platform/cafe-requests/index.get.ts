import { cafeRequestListQuerySchema } from '#shared/contracts/cafe-requests'
import { listCafeRequests } from '#server/features/tenants'

/** Cafe requests, pending first (D288). */
export default defineEventHandler(async (event) => {
  await requirePlatformPermission(event, { cafeRequest: ['read'] })
  const query = readValidQuery(event, cafeRequestListQuerySchema)
  return listCafeRequests(useDb(), query)
})
