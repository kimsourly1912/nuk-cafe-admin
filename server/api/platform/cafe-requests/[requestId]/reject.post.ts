import { rejectCafeRequestSchema } from '#shared/contracts/cafe-requests'
import { rejectCafeRequest } from '#server/features/tenants'

/** Rejects a pending request with a reason (the platform team's) and an optional message to the applicant (D288). */
export default defineEventHandler(async (event) => {
  const actor = await requirePlatformPermission(event, { cafeRequest: ['review'] })
  const requestId = readIdParam(event, 'requestId', 'The request')
  const input = await readValidBody(event, rejectCafeRequestSchema)
  return rejectCafeRequest(useDb(), actor, requestId, input)
})
