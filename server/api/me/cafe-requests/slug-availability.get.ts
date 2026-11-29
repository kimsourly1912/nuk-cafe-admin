import { slugAvailabilityQuerySchema } from '#shared/contracts/tenants'
import type { SessionUser } from '#server/features/identity'
import { checkRequestSlug } from '#server/features/tenants'

/** Whether an address is free for a cafe request: advisory, approval decides (D288). Addresses are public. */
export default defineEventHandler(async (event) => {
  const { slug } = readValidQuery(event, slugAvailabilityQuerySchema)
  const session = await getUserSession(event)
  return checkRequestSlug(useDb(), (session?.user as SessionUser | undefined) ?? null, slug)
})
