import { expect, expectTypeOf, it, vi } from 'vitest'
import type { Order } from '#shared/contracts/orders'
import { apiFetch } from '~/utils/api'
import { apiClient } from '~/utils/api-client'
import type { ApiFetchOptions } from '~/utils/api-fetch'

vi.mock('~/utils/api', () => ({ apiFetch: vi.fn() }))

it('requires the key option on every guarded call and returns the checkout body as Order', () => {
  type GuardedCall
    = | typeof apiClient.shop.orders.place
      | typeof apiClient.shop.orders.cancel
      | typeof apiClient.counter.orders.pay
      | typeof apiClient.counter.orders.cancel
      | typeof apiClient.counter.orders.ready
      | typeof apiClient.counter.orders.complete
      | typeof apiClient.admin.reports.orders.refund
      | typeof apiClient.admin.reports.send
      | typeof apiClient.admin.khqr.reviews.recordReturn
      | typeof apiClient.admin.promotions.posts.create

  expectTypeOf<Parameters<GuardedCall>['length']>().toEqualTypeOf<2>()
  expectTypeOf<Parameters<GuardedCall>[1]>().toEqualTypeOf<ApiFetchOptions & { idempotencyKey: string }>()
  expectTypeOf<ReturnType<typeof apiClient.shop.orders.place>>().toEqualTypeOf<Promise<Order>>()
  expectTypeOf<typeof apiClient.shop.orders.list>().toBeCallableWith()
})

it('sends the caller’s key in the header and forwards transport options with the original body', async () => {
  const input = { branchId: 'riverside', lines: [{ itemId: 'bread', variationId: 'regular', quantity: 2 }], expectedTotalMinor: 500 }
  const headers = new Headers({ 'X-Client-Test': 'forwarded', 'Idempotency-Key': 'older-key' })
  const signal = new AbortController().signal
  const isCurrent = () => true
  const idempotencyKey = crypto.randomUUID().toUpperCase()
  const receipt = { id: 'order-1' }
  const transport = vi.mocked(apiFetch)
  transport.mockResolvedValueOnce(receipt)

  expect(await apiClient.shop.orders.place(input, { idempotencyKey, headers, signal, isCurrent, timeout: 5000 })).toBe(receipt)
  expect(transport).toHaveBeenCalledExactlyOnceWith('/shop/orders', {
    method: 'POST', body: input, headers: expect.any(Headers), signal, isCurrent, timeout: 5000,
  })
  const forwarded = new Headers(transport.mock.calls[0]?.[1]?.headers)
  expect(forwarded.get('Idempotency-Key')).toBe(idempotencyKey)
  expect(forwarded.get('X-Client-Test')).toBe('forwarded')
  expect(headers.get('Idempotency-Key')).toBe('older-key')
})
