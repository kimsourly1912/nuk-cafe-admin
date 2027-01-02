import { expect, it } from 'vitest'
import { PLAN_FEATURES } from '#shared/contracts/plan-values'
import { planCards, planNeedText, telegramContactUrl } from '~/utils/plan'

// The cafe plans in words (D328): the plan window, the plan page and the home page.

it('says why the window opened, and never a price', () => {
  const needs = [...PLAN_FEATURES.map(feature => ({ feature })), { limit: 'branches', max: 1 }, { limit: 'branches', max: 3 }, { limit: 'branches', max: 10 }, { limit: 'staff', max: 2 }] as const
  const lines = needs.map(planNeedText)
  expect(lines).toEqual([
    'Promotions are in Regular and Business.',
    'The stamp card is in Regular and Business.',
    'Telegram alerts for orders, payments and the closing summary are in Regular and Business.',
    'Reports for other days, CSV files and Send to Telegram are in Regular and Business.',
    'Your plan allows 1 branch.',
    'Your plan allows 3 branches.',
    'A cafe can have at most 10 branches.',
    'Your plan allows 2 staff, not counting the owner.',
  ])
  expect(lines.join()).not.toMatch(/\$|price/i)
})

it('shows the three plans from the plans file, and nothing it does not have', () => {
  expect(planCards.map(({ name, price, limits, features }) => [name, price, limits, features.map(feature => feature.included)])).toEqual([
    ['Free', '$0.00', ['1 branch', '2 staff, and the owner', '300 paid orders a month'], [false, false, false, false]],
    ['Regular', '$2.99', ['1 branch', '10 staff, and the owner', 'No limit on orders'], [true, true, true, true]],
    ['Business', '$4.99', ['3 branches', 'Up to 7 extra branches, $1.99 a month each', '10 staff for each branch, and the owner', 'No limit on orders'], [true, true, true, true]],
  ])
  expect(JSON.stringify(planCards)).not.toMatch(/studio|assistant|\bAI\b/i)
})

it('links to Telegram only for a username that can be one: an empty setting is no link', () => {
  expect(telegramContactUrl('some_cafe')).toBe('https://t.me/some_cafe')
  for (const setting of ['', '  ', '@some_cafe', 'abc', 'https://t.me/x', '../admin', undefined, 12345]) expect(telegramContactUrl(setting), String(setting)).toBeNull()
})
