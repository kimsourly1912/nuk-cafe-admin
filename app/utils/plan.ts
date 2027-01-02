import type { Plan, PlanFeature, PlanId, PlanNeed } from '#shared/contracts/plan-values'
import { EXTRA_BRANCH_PRICE_MINOR, MAX_BRANCHES, MAX_EXTRA_BRANCHES, PLAN_FEATURES, PLAN_IDS, PLANS } from '#shared/contracts/plan-values'
import { formatMinor } from './money'
import { pluralize } from './text'

/** The cafe plans in words (D328): the plan window, the plan page and the home page. All from `PLANS`. */

/** What each feature is called: in a sentence ("… are in Regular and Business") and in a plan's list. */
const FEATURE_TEXT: Record<PlanFeature, { sentence: string, item: string }> = {
  promotions: { sentence: 'Promotions', item: 'Promotions, and posting them to your channels' },
  stampCard: { sentence: 'The stamp card', item: 'Stamp card: a free drink for regular customers' },
  telegramAlerts: { sentence: 'Telegram alerts for orders, payments and the closing summary', item: 'Telegram alerts for orders, payments and the closing summary' },
  fullReports: { sentence: 'Reports for other days, CSV files and Send to Telegram', item: 'Reports for any day, CSV files and Send to Telegram' },
}

const plansWith = (feature: PlanFeature) => PLAN_IDS.filter(id => (PLANS[id].features as readonly PlanFeature[]).includes(feature)).map(id => PLANS[id].name)

/** One line on why the plan window opened: "Promotions are in Regular and Business." It never names a price. */
export function planNeedText(need: PlanNeed): string {
  if ('feature' in need) return `${FEATURE_TEXT[need.feature].sentence} ${need.feature === 'stampCard' ? 'is' : 'are'} in ${plansWith(need.feature).join(' and ')}.`
  if (need.limit === 'staff') return `Your plan allows ${need.max} staff, not counting the owner.`
  if (need.max >= MAX_BRANCHES) return `A cafe can have at most ${MAX_BRANCHES} branches.`
  return `Your plan allows ${pluralize(need.max, ['branch', 'branches'])}.`
}

/** What a faded control adds to its name for a screen reader. */
export const planLockText = (need: PlanNeed) => ('feature' in need ? 'not in your plan' : 'at your plan\'s limit')

export interface PlanCard {
  id: PlanId
  name: string
  price: string
  limits: string[]
  features: { text: string, included: boolean }[]
}

/** The three plans as shown side by side. */
export const planCards: PlanCard[] = PLAN_IDS.map((id) => {
  const plan: Plan = PLANS[id]
  return {
    id,
    name: plan.name,
    price: formatMinor(plan.priceMinor),
    limits: [
      pluralize(plan.branches, ['branch', 'branches']),
      ...(id === 'business' ? [`Up to ${MAX_EXTRA_BRANCHES} extra branches, ${formatMinor(EXTRA_BRANCH_PRICE_MINOR)} a month each`] : []),
      `${plan.staffPerBranch} staff${id === 'business' ? ' for each branch' : ''}, and the owner`,
      plan.ordersPerMonth === null ? 'No limit on orders' : `${plan.ordersPerMonth} paid orders a month`,
    ],
    features: PLAN_FEATURES.map(feature => ({ text: FEATURE_TEXT[feature].item, included: plan.features.includes(feature) })),
  }
})

/** A Telegram username's page, or nothing when the setting is empty or can't be one: no dead link. */
export function telegramContactUrl(username: unknown): string | null {
  return typeof username === 'string' && /^[a-z]\w{4,31}$/i.test(username) ? `https://t.me/${username}` : null
}
