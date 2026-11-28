import { cafeRequestVersionSchema } from '#shared/contracts/cafe-requests'
import { approveCafeRequest } from '#server/features/tenants'

/**
 * Approves a pending request (D288): the cafe is created as New cafe does, with the applicant as
 * its first owner, in the same batch as the decision. Needs both grants: creating cafes and
 * reviewing requests. Never one's own request.
 */
export default defineEventHandler(async (event) => {
  const actor = await requirePlatformPermission(event, { cafeRequest: ['review'], tenant: ['create'] })
  const requestId = readIdParam(event, 'requestId', 'The request')
  const input = await readValidBody(event, cafeRequestVersionSchema)
  return approveCafeRequest(useDb(), actor, requestId, input)
})
