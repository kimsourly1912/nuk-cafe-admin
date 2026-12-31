import * as v from 'valibot'
import { describe, expect, it } from 'vitest'
import { MAX_BRANCHES } from '#shared/contracts/branches'
import { EXTRA_DAYS, MAX_EXTRA_BRANCHES, PLAN_IDS, planLimits, PLANS, updateTenantPlanSchema } from '#shared/contracts/plans'
import { addMonth, endingSoon, limitsNow, lockedBy, planMonthStart, planNow, paidUntilRange, renewUntil } from '#server/features/plans/plans.rules'

// Which plan applies now (D328): days are Phnom Penh's (UTC+7), so a day there starts at 17:00 UTC.

const regular = { plan: 'regular' as const, paidUntil: '2027-01-31' }
const free = { plan: 'free' as const, paidUntil: null }
const at = (iso: string) => new Date(iso)

describe('which plan applies now', () => {
  it('Free is active with no end', () => {
    expect(planNow(free, at('2030-01-01T00:00:00Z'))).toEqual({ state: 'active', applies: 'free', extraDaysUntil: null })
  })

  it.each([
    ['the last paid day, its last second in Phnom Penh', '2027-01-31T16:59:59.999Z', 'active', 'regular'],
    ['midnight in Phnom Penh, still 31 January in UTC', '2027-01-31T17:00:00Z', 'extra_days', 'regular'],
    ['the 7th extra day, its last second', '2027-02-07T16:59:59.999Z', 'extra_days', 'regular'],
    ['the day after', '2027-02-07T17:00:00Z', 'ended', 'free'],
  ])('%s', (_name, now, state, applies) => {
    expect(planNow(regular, at(now))).toEqual({ state, applies, extraDaysUntil: '2027-02-07' })
  })

  it('the list\'s filters show the same days as the rule: 7 paid and 7 extra, then ended', () => {
    const now = at('2027-01-20T05:00:00Z')
    const ending = paidUntilRange('ending', now)
    const ended = paidUntilRange('ended', now)
    expect(ending).toEqual({ from: '2027-01-13', to: '2027-01-26' })
    expect(ended).toEqual({ to: '2027-01-12' })
    expect(planNow({ plan: 'regular', paidUntil: ending.from! }, now).state).toBe('extra_days')
    expect(planNow({ plan: 'regular', paidUntil: ended.to }, now).state).toBe('ended')
  })
})

describe('ending soon', () => {
  it.each([
    ['the day before the last 7 paid days, its last second', '2027-01-24T16:59:59.999Z', false],
    ['the first of the last 7 paid days, from midnight in Phnom Penh', '2027-01-24T17:00:00Z', true],
    ['the last paid day, its last second', '2027-01-31T16:59:59.999Z', true],
    ['the first extra day', '2027-01-31T17:00:00Z', false],
  ])('%s: %s is %s', (_day, now, soon) => {
    expect(endingSoon(regular, at(now))).toBe(soon)
    expect(endingSoon(free, at(now))).toBe(false)
  })
})

describe('renewing', () => {
  it.each([
    ['2027-01-15', '2027-02-15'],
    ['2027-01-31', '2027-02-28'],
    ['2028-01-31', '2028-02-29'],
    ['2027-12-31', '2028-01-31'],
  ])('a month after %s is %s', (date, next) => {
    expect(addMonth(date)).toBe(next)
  })

  it('counts from the old end while the plan runs, also in the extra days', () => {
    expect(renewUntil(regular, at('2027-01-10T05:00:00Z'))).toBe('2027-02-28')
    expect(renewUntil({ plan: 'regular', paidUntil: '2027-01-15' }, at('2027-01-20T05:00:00Z'))).toBe('2027-02-15')
  })

  it('month by month from a last day stays on the last day', () => {
    const ends = ['2027-12-31']
    for (let i = 0; i < 6; i++) {
      const paidUntil = ends.at(-1)!
      ends.push(renewUntil({ plan: 'regular', paidUntil }, at(`${paidUntil}T05:00:00Z`)))
    }
    expect(ends).toEqual(['2027-12-31', '2028-01-31', '2028-02-29', '2028-03-31', '2028-04-30', '2028-05-31', '2028-06-30'])
    // The day it began on isn't kept: from the 30th, February's end moves it to the month's end.
    expect(renewUntil({ plan: 'regular', paidUntil: '2027-01-30' }, at('2027-01-30T05:00:00Z'))).toBe('2027-02-28')
    expect(renewUntil({ plan: 'regular', paidUntil: '2027-02-28' }, at('2027-02-20T05:00:00Z'))).toBe('2027-03-31')
  })

  it('counts from today in Phnom Penh once it ended, and on Free', () => {
    // 1 March there, 28 February in UTC.
    expect(renewUntil(regular, at('2027-02-28T17:00:00Z'))).toBe('2027-04-01')
    expect(renewUntil(free, at('2027-02-28T17:00:00Z'))).toBe('2027-04-01')
  })
})

it('the month\'s orders start on the 1st at midnight in Phnom Penh', () => {
  expect(planMonthStart(at('2027-01-31T16:59:59Z')).toISOString()).toBe('2026-12-31T17:00:00.000Z')
  expect(planMonthStart(at('2027-01-31T17:00:00Z')).toISOString()).toBe('2027-01-31T17:00:00.000Z')
})

describe('the plan file', () => {
  it('multiplies staff by the branches allowed, and never allows more than the technical maximum', () => {
    expect(planLimits('free', 0)).toEqual({ branches: 1, staff: 2, ordersPerMonth: 300 })
    expect(planLimits('regular', 0)).toEqual({ branches: 1, staff: 10, ordersPerMonth: null })
    expect(planLimits('business', 0)).toEqual({ branches: 3, staff: 30, ordersPerMonth: null })
    expect(planLimits('business', 2)).toEqual({ branches: 5, staff: 50, ordersPerMonth: null })
    expect(MAX_EXTRA_BRANCHES).toBe(7)
    expect(planLimits('business', MAX_EXTRA_BRANCHES).branches).toBe(MAX_BRANCHES)
    expect(EXTRA_DAYS).toBe(7)
    expect(PLANS.free.features).toEqual([])
    expect(PLANS.regular.features).toEqual(PLANS.business.features)
  })

  it('refuses a change the database would refuse, naming the field', () => {
    const change = { version: 1, plan: 'business', paidUntil: '2027-01-31', extraBranches: 0, note: null }
    const field = (overrides: Record<string, unknown>) => v.safeParse(updateTenantPlanSchema, { ...change, ...overrides }).issues?.map(issue => v.getDotPath(issue))
    expect(field({})).toBeUndefined()
    expect(field({ plan: 'gold' })).toEqual(['plan'])
    expect(field({ plan: 'free' })).toEqual(['paidUntil'])
    expect(field({ paidUntil: null })).toEqual(['paidUntil'])
    expect(field({ paidUntil: '2027-02-31' })).toEqual(['paidUntil'])
    expect(field({ plan: 'regular', extraBranches: 1 })).toEqual(['extraBranches'])
    for (const extraBranches of [-1, 1.5, 8]) expect(field({ extraBranches })).toEqual(['extraBranches'])
  })
})

describe('what the limits lock', () => {
  const limits = { branches: 1, staff: 2, ordersPerMonth: 300 }
  const locked = (added: Parameters<typeof lockedBy>[1]) => {
    const { branches, staff } = lockedBy(limits, added)
    return { branches: [...branches], staff: [...staff] }
  }

  it('the last ones added; nothing at the limit, one over it', () => {
    expect(locked({ branches: ['b1'], owners: 1, staff: ['p1', 'p2'] })).toEqual({ branches: [], staff: [] })
    expect(locked({ branches: ['b1', 'b2'], owners: 1, staff: ['p1', 'p2', 'p3'] })).toEqual({ branches: ['b2'], staff: ['p3'] })
  })

  it('every plan allows at least what Free does: a cafe within that is answered without reading its plan', () => {
    const free = planLimits('free', 0)
    for (const plan of PLAN_IDS) {
      const { branches, staff } = planLimits(plan, 0)
      expect(branches).toBeGreaterThanOrEqual(free.branches)
      expect(staff).toBeGreaterThanOrEqual(free.staff)
    }
  })

  it('one owner isn\'t counted, each further one takes a place, and owners alone over the limit lock everyone else', () => {
    const staff = ['p1', 'p2', 'p3']
    expect([0, 1, 2, 3, 9].map(owners => locked({ owners, staff }).staff)).toEqual([[], ['p3'], ['p2', 'p3'], staff, staff])
  })

  it('the 7 extra days keep the plan\'s own limits', () => {
    const business = { plan: 'business' as const, paidUntil: '2027-01-31', extraBranches: 2 }
    expect(limitsNow(business, at('2027-02-07T16:59:59.999Z'))).toMatchObject({ branches: 5, staff: 50 })
    expect(limitsNow(business, at('2027-02-07T17:00:00Z'))).toMatchObject({ branches: 1, staff: 2 })
  })
})
