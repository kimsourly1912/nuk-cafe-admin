import { describe, expect, it } from 'vitest'
import type { ResolvedCart } from '~/features/menu'
import { ApiError } from '~/utils/api-error'
import { changedPrices, createFailure, newOrderBlocked, unitPrices } from '../utils/new-order'

const open = { cafePaused: false, locked: false, openNow: true }
const refusal = (code: string, message = 'The server says why.') => new ApiError(message, { kind: 'conflict', status: 409, code })

describe('when an order can be made at the counter (D340)', () => {
  it('only while the branch is open, not locked, and the cafe isn\'t paused; otherwise it says why', () => {
    expect(newOrderBlocked(open)).toBeUndefined()
    // Not known yet: the button waits for the queue, and the server decides.
    expect(newOrderBlocked({ ...open, openNow: null })).toBeUndefined()
    expect(newOrderBlocked({ ...open, openNow: false })).toBe('Closed now')
    expect(newOrderBlocked({ ...open, openNow: false, opensText: 'Opens today at 7:00 AM' })).toBe('Closed now · Opens today at 7:00 AM')
    expect(newOrderBlocked({ ...open, locked: true, openNow: false })).toBe('Locked by the cafe\'s plan')
    expect(newOrderBlocked({ ...open, cafePaused: true, locked: true })).toBe('This cafe is paused')
  })
})

describe('what a refused order means (D340)', () => {
  it.each(['network', 'timeout', 'server', 'unknown'] as const)('%s: it may have been made, so the same request is sent again', (kind) => {
    const failure = createFailure(new ApiError('x', { kind, status: kind === 'server' ? 500 : 0 }), false)
    expect(failure.kind).toBe('lost')
    expect(failure.message).toMatch(/won't be made twice/)
  })

  it('an answer about the order settles an earlier lost try; any other refusal doesn\'t', () => {
    for (const lostBefore of [false, true]) {
      expect(createFailure(refusal('PRICES_CHANGED'), lostBefore).kind).toBe('menu')
      expect(createFailure(refusal('ORDER_NOT_ORDERABLE'), lostBefore).kind).toBe('menu')
      expect(createFailure(refusal('TABLE_UNAVAILABLE'), lostBefore)).toEqual({ kind: 'table', message: 'The server says why.' })
      expect(createFailure(refusal('ORDERING_CLOSED'), lostBefore)).toEqual({ kind: 'other', message: 'The server says why.' })
      expect(createFailure(refusal('BRANCH_LOCKED'), lostBefore).kind).toBe('other')
    }
    const limited = new ApiError('Wait a moment.', { kind: 'rate_limited', status: 429 })
    expect(createFailure(limited, false)).toEqual({ kind: 'other', message: 'Wait a moment.' })
    expect(createFailure(limited, true).kind).toBe('lost')
    expect(createFailure(refusal('TENANT_SUSPENDED'), false)).toEqual({ kind: 'other', message: 'This cafe is paused: no new orders.' })
    expect(createFailure(refusal('TENANT_SUSPENDED'), true).kind).toBe('lost')
  })
})

describe('prices that changed meanwhile (D340)', () => {
  const line = (key: string, unitPriceMinor: number, available = true): ResolvedCart['lines'][number] => ({
    key, itemId: key, variationId: key, modifierIds: [], quantity: 2, name: key, detail: '', unitPriceMinor, regularUnitPriceMinor: null, imageUrl: null, image: null, available, soldOut: !available, promotion: null, hasChoices: false,
  })
  const cart = (...lines: ResolvedCart['lines']): ResolvedCart => ({ lines, count: 0, subtotalMinor: 0, savingsMinor: 0 })

  it('names a line with its old and new unit price; a new, removed or sold-out line is no change', () => {
    const seen = unitPrices(cart(line('Latte', 250), line('Tea', 100), line('Cake', 300), line('Gone', 50)))
    expect(changedPrices(seen, cart(line('Latte', 300), line('Tea', 100), line('Cake', 0, false), line('New', 500)))).toEqual([
      { key: 'Latte', name: 'Latte', beforeMinor: 250, nowMinor: 300 },
    ])
  })
})
