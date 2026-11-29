import { cafeRequestVersionSchema } from '#shared/contracts/cafe-requests'
import type { SessionUser } from '#server/features/identity'
import { withdrawCafeRequest } from '#server/features/tenants'

/** Withdraws the account's own pending request at the version read (D288); another account's is 404. */
export default defineEventHandler(async (event) => {
  const requestId = readIdParam(event, 'requestId', 'The request')
  const input = await readValidBody(event, cafeRequestVersionSchema)
  const session = await getUserSession(event)
  return withdrawCafeRequest(useDb(), (session?.user as SessionUser | undefined) ?? null, requestId, input, { requestId: event.context.requestId as string | undefined })
})
