import { describe, expect, it } from 'vitest'
import { isCustomerPath, screenIndex } from '~/utils/customer-path'

// Which pages get the phone style of the customer's screens (D341): never a workspace.
describe('isCustomerPath', () => {
  it.each(['/', '/sign-in', '/cafes', '/terms', '/table/abc', '/c/nuk', '/c/nuk/', '/c/nuk/checkout', '/c/nuk/orders/1', '/c/nuk/account', '/c/nuk/administrator'])('%s is the customer\'s', (path) => {
    expect(isCustomerPath(path)).toBe(true)
  })
  it.each(['/platform', '/platform/cafes', '/docs', '/docs/a', '/c/nuk/admin', '/c/nuk/admin/orders', '/c/nuk/counter', '/c/nuk/counter/1', '/c/nuk/explore'])('%s is not', (path) => {
    expect(isCustomerPath(path)).toBe(false)
  })
})

it('the customer\'s screens follow one order, so a move between two has a direction (D345)', () => {
  const index = ['/c/demo', '/c/demo/orders', '/c/demo/account', '/c/demo/checkout', '/c/demo/orders/o1'].map(screenIndex)
  expect(index).toEqual([0, 1, 2, 3, 4])
  expect(screenIndex('/c/demo/')).toBe(0)
})

it('any other page has no slide', () => {
  expect(['/c/demo/admin', '/c/demo/counter', '/c/demo/sign-in', '/cafes', '/'].map(screenIndex)).toEqual([-1, -1, -1, -1, -1])
})
