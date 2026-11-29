import { createCafeRequestSchema } from '#shared/contracts/cafe-requests'
import type { SessionUser } from '#server/features/identity'
import { createCafeRequest } from '#server/features/tenants'

/**
 * Asks for a cafe (D288): an account with a verified email, not a guest or a super admin. The
 * account is the session's, never the body's. 201; 409 `CAFE_REQUEST_OPEN` while one is waiting.
 * Rate limited per address (`RATE_LIMIT_ACCOUNT`).
 */
export default defineEventHandler(async (event) => {
  const input = await readValidBody(event, createCafeRequestSchema)
  const session = await getUserSession(event)
  const created = await createCafeRequest(useDb(), (session?.user as SessionUser | undefined) ?? null, input, { requestId: event.context.requestId as string | undefined })
  setResponseStatus(event, 201)
  return created
})
