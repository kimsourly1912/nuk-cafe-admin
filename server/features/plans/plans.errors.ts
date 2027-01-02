import type { PlanFeature, PlanNeed } from '#shared/contracts/plans'
import { PLAN_REQUIRED } from '#shared/contracts/plans'
import { apiError, versionConflict } from '#server/utils/errors'

export const planChanged = () => versionConflict('This cafe\'s plan')

const FEATURE_NAMES: Record<PlanFeature, string> = {
  promotions: 'promotions',
  stampCard: 'the stamp card',
  telegramAlerts: 'Telegram alerts',
  fullReports: 'full reports',
}

function planMessage(need: PlanNeed): string {
  if ('feature' in need) return `This cafe's plan doesn't include ${FEATURE_NAMES[need.feature]}.`
  if (need.limit === 'staff') return `This cafe's plan allows ${need.max} staff.`
  return `This cafe's plan allows ${need.max} ${need.max === 1 ? 'branch' : 'branches'}.`
}

/** The role allows it, the cafe's plan doesn't (D328). `message` replaces the usual words; it never names a price. */
export const planRequired = (need: PlanNeed, message = planMessage(need)) =>
  apiError(403, PLAN_REQUIRED, message, { plan: need })
