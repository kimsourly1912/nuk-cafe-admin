import type { TenantPlan } from '../../../shared/contracts/plans'

/** The plan of a mocked cafe (D328): Free, as a new cafe has. */
export const FREE_PLAN: TenantPlan = { plan: 'free', paidUntil: null, extraBranches: 0, state: 'active', applies: 'free', extraDaysUntil: null, renewUntil: '2027-01-30', version: 1 }
