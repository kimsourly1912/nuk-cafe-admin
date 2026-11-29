import type { SessionUser } from '#server/features/identity'
import { listMyCafeRequests } from '#server/features/tenants'

/** The signed-in account's own cafe requests, newest first (D288). A platform route: it names no cafe. */
export default defineEventHandler(async (event) => {
  const session = await getUserSession(event)
  return listMyCafeRequests(useDb(), (session?.user as SessionUser | undefined) ?? null)
})
