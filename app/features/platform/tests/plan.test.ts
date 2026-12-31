import * as v from 'valibot'
import { describe, expect, it } from 'vitest'
import type { TenantPlan } from '#shared/contracts/plans'
import { updateTenantPlanSchema } from '#shared/contracts/plans'
import type { TenantDetail } from '#shared/contracts/tenants'
import { locksCount, locksNames, ordersThisMonthText, overLimits, planChoices, planEndText, planFormSchema, planStateText, planText, smallerPlan, toPlanBody, toPlanForm } from '../schemas/plan'

// A cafe's plan in the console (D328): the words, what is over a plan's limits, and the form.

const plan = (overrides: Partial<TenantPlan> = {}): TenantPlan => ({ plan: 'business', paidUntil: '2027-12-31', extraBranches: 2, state: 'active', applies: 'business', extraDaysUntil: '2028-01-07', renewUntil: '2028-01-31', version: 3, ...overrides })
const free = plan({ plan: 'free', paidUntil: null, extraBranches: 0, applies: 'free', extraDaysUntil: null })
const owner = { id: 'o', name: 'Bea', email: 'bea@example.com', banned: false, staffAccess: false }
const cafe = (branches: number, staff: number, paidOrdersThisMonth: number, owners = [owner]): Pick<TenantDetail, 'usage' | 'owners'> => ({ usage: { branches, staff, paidOrdersThisMonth, ordersLast30Days: 0, lastOrderAt: null }, owners })

it('says which plan, until when and what applies', () => {
  expect(planText(plan())).toBe('Business until 31 Dec 2027 with 2 extra branches')
  expect(planText(free)).toBe('Free')
  expect([planEndText(plan()), planEndText(plan({ state: 'extra_days' })), planEndText(plan({ state: 'ended' })), planEndText(free)])
    .toEqual(['Until 31 Dec 2027', 'Extra days until 7 Jan 2028', 'Ended 7 Jan 2028', null])
  expect(planStateText(plan())).toBeNull()
  expect(planStateText(plan({ state: 'extra_days' }))).toContain('Business still applies until 7 Jan 2028')
  expect(planStateText(plan({ state: 'ended' }))).toContain('paid features have stopped, and the branches and staff over its limits are locked until a renewal. Nothing is deleted.')
})

it('shows this month\'s orders against Free\'s limit only where Free applies', () => {
  const { usage } = cafe(1, 1, 212)
  expect(ordersThisMonthText({ usage, plan: free })).toBe('212 of 300')
  expect(ordersThisMonthText({ usage, plan: plan({ state: 'ended', applies: 'free' }) })).toBe('212 of 300')
  expect(ordersThisMonthText({ usage, plan: plan() })).toBe('212')
})

it('a smaller plan allows less of something, or ends sooner', () => {
  const values = { plan: 'business' as const, paidUntil: '2027-12-31', extraBranches: 2 }
  const none = { plan: 'free' as const, paidUntil: null, extraBranches: 0 }
  expect(smallerPlan(none, values)).toBe(true)
  expect(smallerPlan({ ...values, plan: 'regular', extraBranches: 0 }, values)).toBe(true)
  expect(smallerPlan({ ...values, extraBranches: 1 }, values)).toBe(true)
  expect(smallerPlan({ ...values, paidUntil: '2027-12-30' }, values)).toBe(true)
  expect(smallerPlan({ ...values, paidUntil: '2028-12-31' }, values)).toBe(false)
  expect(smallerPlan({ ...values, extraBranches: 3 }, values)).toBe(false)
  expect(smallerPlan(values, none)).toBe(false)
  expect(smallerPlan(values, values)).toBe(false)
})

describe('what is over a plan\'s limits', () => {
  it('names each, one owner not counted', () => {
    expect(overLimits(cafe(2, 7, 301), { plan: 'free', extraBranches: 0 })).toEqual(['2 branches (1 allowed)', '6 staff (2 allowed)', '301 orders this month (300 allowed)'])
    expect(overLimits(cafe(1, 3, 300), { plan: 'free', extraBranches: 0 })).toEqual([])
  })

  it('a second owner counts, and a cafe without one has nobody taken off', () => {
    expect(overLimits(cafe(1, 4, 0, [owner, { ...owner, id: 'p' }]), { plan: 'free', extraBranches: 0 })).toEqual(['3 staff (2 allowed)'])
    expect(overLimits(cafe(1, 3, 0, []), { plan: 'free', extraBranches: 0 })).toEqual(['3 staff (2 allowed)'])
  })

  it('extra branches raise the branches and the staff', () => {
    expect(overLimits(cafe(4, 41, 9000), { plan: 'business', extraBranches: 1 })).toEqual([])
    expect(overLimits(cafe(4, 42, 9000), { plan: 'business', extraBranches: 0 })).toEqual(['4 branches (3 allowed)', '41 staff (30 allowed)'])
  })
})

it('says what saving a plan locks, with the names', () => {
  const list = (...names: string[]) => names.map(name => ({ id: name, name }))
  const locks = { branches: list('Airport', 'Riverside'), staff: list('A', 'B', 'C', 'D', 'E', 'F') }
  expect([locksCount(locks), locksCount({ branches: list('Airport'), staff: [] }), locksCount({ branches: [], staff: [] })]).toEqual(['2 branches, 6 staff', '1 branch', null])
  expect(locksNames(locks)).toBe('Branches: Airport, Riverside. Staff: A, B, C, D, E and 1 more.')
  expect(locksNames({ branches: [], staff: list('A') })).toBe('Staff: A.')
})

describe('the form', () => {
  it('sends only what the chosen plan has, as the contract takes it', () => {
    const form = { ...toPlanForm(plan()), note: ' $2.99 by KHQR ' }
    expect(toPlanBody(form, 3)).toEqual({ version: 3, plan: 'business', paidUntil: '2027-12-31', extraBranches: 2, note: '$2.99 by KHQR' })
    expect(toPlanBody({ ...form, plan: 'regular' }, 3)).toMatchObject({ paidUntil: '2027-12-31', extraBranches: 0 })
    expect(toPlanBody({ ...form, plan: 'free', note: ' ' }, 3)).toEqual({ version: 3, plan: 'free', paidUntil: null, extraBranches: 0, note: null })
    for (const choice of ['free', 'regular', 'business'] as const) expect(v.safeParse(updateTenantPlanSchema, toPlanBody({ ...form, plan: choice }, 3)).success).toBe(true)
  })

  it('asks for a date on a paid plan only', () => {
    const paths = (form: unknown) => v.safeParse(planFormSchema, form).issues?.map(issue => v.getDotPath(issue))
    expect(paths({ plan: 'regular', paidUntil: '', extraBranches: 0, note: '' })).toEqual(['paidUntil'])
    expect(paths({ plan: 'free', paidUntil: '', extraBranches: 0, note: '' })).toBeUndefined()
  })

  it('lists the plans from the plan file', () => {
    expect(planChoices.map(choice => `${choice.label}: ${choice.description}`)).toEqual([
      'Free: 1 branch, 2 staff, 300 orders a month',
      'Regular, $2.99 a month: 1 branch, 10 staff, no order limit',
      'Business, $4.99 a month: 3 branches, 10 staff per branch, no order limit',
    ])
  })
})
