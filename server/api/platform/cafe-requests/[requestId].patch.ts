import { updateCafeRequestSchema } from '#shared/contracts/cafe-requests'
import { updateCafeRequest } from '#server/features/tenants'

/** Corrects a pending request's cafe details at the version read (D288). */
export default defineEventHandler(async (event) => {
  const actor = await requirePlatformPermission(event, { cafeRequest: ['review'] })
  const requestId = readIdParam(event, 'requestId', 'The request')
  const input = await readValidBody(event, updateCafeRequestSchema)
  return updateCafeRequest(useDb(), actor, requestId, input)
})
