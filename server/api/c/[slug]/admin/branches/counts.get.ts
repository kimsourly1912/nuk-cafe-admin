import { branchCounts } from '#server/features/branches'

/** `GET /api/admin/branches/counts`: active branches, and how many have opening hours (the Overview's setup step, D155). */
export default defineEventHandler(async (event) => {
  const actor = await requirePermission(event, { branch: ['read'] })
  return branchCounts(useDb(), actor.tenantId)
})
