import { describe, expect, it } from 'vitest'
import { isCustomerPath } from '~/utils/customer-path'

// Which pages get the phone style of the customer's screens (D339): never a workspace.
describe('isCustomerPath', () => {
  it.each(['/', '/sign-in', '/cafes', '/terms', '/table/abc', '/c/nuk', '/c/nuk/', '/c/nuk/checkout', '/c/nuk/orders/1', '/c/nuk/account', '/c/nuk/administrator'])('%s is the customer\'s', (path) => {
    expect(isCustomerPath(path)).toBe(true)
  })
  it.each(['/platform', '/platform/cafes', '/docs', '/docs/a', '/c/nuk/admin', '/c/nuk/admin/orders', '/c/nuk/counter', '/c/nuk/counter/1', '/c/nuk/explore'])('%s is not', (path) => {
    expect(isCustomerPath(path)).toBe(false)
  })
})
