import { describe, expect, it } from 'vitest'
import type { CafePlanOverview } from '#shared/contracts/plans'
import { lockedCount, lockedLines, planReminder, planStateDetail, planTitle, usageText } from '../utils/plan-text'

// The owner's reminder and plan page in words (D328). Which day is which is the server's, tested at each
// edge in Phnom Penh time by server/tests/plan-screens.test.ts.

const plan = (overrides: Partial<CafePlanOverview> = {}): CafePlanOverview => ({
  plan: 'business', paidUntil: '2027-01-31', extraBranches: 0, state: 'active', applies: 'business', extraDaysUntil: '2027-02-07', endingSoon: false,
  limits: { branches: 3, staff: 30, ordersPerMonth: null },
  usage: { branches: 1, staff: 1, paidOrdersThisMonth: 9000 },
  locked: { branches: [], staff: [] },
  ...overrides,
})
const freeWith = (paidOrdersThisMonth: number, overrides: Partial<CafePlanOverview> = {}) => plan({
  plan: 'free', paidUntil: null, applies: 'free', extraDaysUntil: null,
  limits: { branches: 1, staff: 2, ordersPerMonth: 300 },
  usage: { branches: 1, staff: 1, paidOrdersThisMonth },
  ...overrides,
})
const ended = (orders = 0) => freeWith(orders, { plan: 'business', paidUntil: '2027-01-31', state: 'ended', extraDaysUntil: '2027-02-07' })

describe('the reminder', () => {
  it('says nothing on a paid plan far from its end, however many orders', () => {
    expect(planReminder(plan())).toBeNull()
    expect(planReminder(plan({ plan: 'regular', applies: 'regular' }))).toBeNull()
  })

  it('names the last paid day in the last paid days, and the last extra day', () => {
    expect(planReminder(plan({ endingSoon: true }))).toBe('Business is paid until Sun 31 Jan 2027. Then it works for 7 extra days, until Sun 7 Feb 2027. Orders never stop.')
  })

  it('names the exact last day in the extra days', () => {
    expect(planReminder(plan({ state: 'extra_days' }))).toBe('Business was paid until Sun 31 Jan 2027. It still works for 7 extra days: the last is Sun 7 Feb 2027. Orders never stop.')
  })

  it('says a plan ended, with the month\'s orders once they are near Free\'s limit', () => {
    expect(planReminder(ended())).toBe('Business ended on Sun 7 Feb 2027. The cafe is on the Free plan now. Orders never stop.')
    expect(planReminder(ended(240))).toContain('now. 240 of 300 paid orders this month on the Free plan. Orders never stop.')
  })

  it.each([
    [239, null],
    [240, '240 of 300 paid orders this month on the Free plan. Orders never stop.'],
    [300, '300 of 300 paid orders this month on the Free plan. Orders never stop.'],
    [301, '301 paid orders this month: more than the 300 of the Free plan. Orders never stop.'],
  ])('on Free with %i orders', (orders, text) => {
    expect(planReminder(freeWith(orders))).toBe(text)
  })
})

describe('the plan page', () => {
  it('names the plan and its extra branches, and counts against a limit only where there is one', () => {
    expect([planTitle(plan()), planTitle(plan({ extraBranches: 1 })), planTitle(plan({ extraBranches: 2 }))]).toEqual(['Business', 'Business with 1 extra branch', 'Business with 2 extra branches'])
    expect([usageText(212, 300), usageText(212, null)]).toEqual(['212 of 300', '212'])
  })

  it('says what each state means', () => {
    expect([planStateDetail(plan()), planStateDetail(freeWith(301))]).toEqual([null, null])
    expect(planStateDetail(plan({ endingSoon: true }))).toContain('Business still works for 7 extra days')
    expect(planStateDetail(plan({ state: 'extra_days' }))).toContain('Everything in Business still works through the last extra day')
    expect(planStateDetail(ended())).toBe('Paid features have stopped, and the branches and staff over the Free plan\'s limits are locked. Nothing is deleted: a renewal opens everything at once. Orders never stop at an open branch.')
  })

  it('says what is locked, which ones, why and what opens them', () => {
    const people = (...names: string[]) => names.map(name => ({ id: name, name }))
    const over = ended()
    over.locked = { branches: people('Airport', 'Riverside'), staff: people('Dara', 'Sok', 'Bopha', 'Vanna', 'Mony', 'Kanha') }
    expect([lockedCount(ended()), lockedCount(over)]).toEqual([null, '2 branches and 6 staff'])
    expect(lockedLines(ended())).toEqual([])
    const [branches, staff] = lockedLines(over)
    expect(branches).toBe('Branches: Airport, Riverside. They take no new orders, and their counters only finish the orders they have. The plan has 1 branch; the ones added first stay open.')
    expect(staff).toBe('Staff: Dara, Sok, Bopha, Vanna, Mony and 1 more. They can\'t use the counter. The plan has 2 staff; the people added first stay. Disable someone on the Staff page and the next person opens.')
    expect(planReminder(over)).toBe('Business ended on Sun 7 Feb 2027. The cafe is on the Free plan now. Locked now: 2 branches and 6 staff. Orders never stop at an open branch.')
  })
})
