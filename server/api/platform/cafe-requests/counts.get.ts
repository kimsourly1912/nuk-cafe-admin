import { countCafeRequests } from '#server/features/tenants'

/** How many cafe requests wait for a decision, for the navigation and Overview (D288). */
export default defineEventHandler(async (event) => {
  await requirePlatformPermission(event, { cafeRequest: ['read'] })
  return countCafeRequests(useDb())
})
