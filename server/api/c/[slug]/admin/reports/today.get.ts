import { reportToday } from '#server/features/orders'

/** `GET /api/admin/reports/today` (D155 amended): each active branch's Summary for today, for the Overview. */
export default defineEventHandler(async (event) => {
  const actor = await requirePermission(event, { report: ['read'] })
  return reportToday(useDb(), actor.tenantId)
})
