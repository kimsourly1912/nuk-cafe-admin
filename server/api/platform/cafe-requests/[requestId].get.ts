import { getCafeRequest } from '#server/features/tenants'

export default defineEventHandler(async (event) => {
  await requirePlatformPermission(event, { cafeRequest: ['read'] })
  const requestId = readIdParam(event, 'requestId', 'The request')
  return getCafeRequest(useDb(), requestId)
})
