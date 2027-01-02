import { describe, expect, it } from 'vitest'
import { columnOf, waitingOrders, waitText } from '../utils/waiting'

const at = (time: string) => `2026-09-29T${time}:00.000Z`
const order = (id: string, over: Partial<Parameters<typeof waitText>[0]> = {}) => ({
  id, status: 'awaiting_payment' as const, placedAt: at('03:00'), paymentDueAt: at('03:30'), paidAt: null, readyAt: null, ...over,
})

describe('the waiting orders (D344)', () => {
  it('to pay by the time left, then preparing and ready by the longest wait; finished ones are left out', () => {
    const orders = [
      order('ready-late', { status: 'ready', paidAt: at('02:00'), readyAt: at('03:05') }),
      order('pay-late', { paymentDueAt: at('03:40') }),
      order('kitchen-late', { status: 'preparing', placedAt: at('02:00'), paidAt: at('03:10') }),
      order('done', { status: 'completed' }),
      order('ready-first', { status: 'ready', paidAt: at('02:30'), readyAt: at('02:50') }),
      order('pay-first', { paymentDueAt: at('03:20') }),
      order('kitchen-first', { status: 'preparing', placedAt: at('02:30'), paidAt: at('03:01') }),
      order('cancelled', { status: 'cancelled' }),
    ]
    expect(waitingOrders(orders).map(o => o.id)).toEqual(['pay-first', 'pay-late', 'kitchen-first', 'kitchen-late', 'ready-first', 'ready-late'])
    // The queue's own list stays as it was.
    expect(orders[0]!.id).toBe('ready-late')
  })

  it('keeps the queue\'s order between equals, and uses the time placed when a step has none', () => {
    expect(waitingOrders([order('a'), order('b'), order('c')]).map(o => o.id)).toEqual(['a', 'b', 'c'])
    expect(waitingOrders([order('new', { status: 'preparing', placedAt: at('03:02') }), order('old', { status: 'preparing' })]).map(o => o.id)).toEqual(['old', 'new'])
  })

  it('says the time left to pay, red from 5 minutes', () => {
    const left = (now: string) => waitText(order('a'), Date.parse(now))
    expect(left(at('03:18'))).toEqual({ text: '12 min left', soon: false })
    expect(left('2026-09-29T03:24:59.000Z')).toEqual({ text: '6 min left', soon: false })
    expect(left(at('03:25'))).toEqual({ text: '5 min left', soon: true })
    expect(left('2026-09-29T03:29:59.000Z')).toEqual({ text: '1 min left', soon: true })
    expect(left(at('03:30'))).toEqual({ text: 'Time is over', soon: true })
  })

  it('says how long it waits since its last step, never red', () => {
    const now = Date.parse(at('04:10'))
    expect(waitText(order('a', { status: 'preparing', paidAt: at('04:06') }), now)).toEqual({ text: '4 min', soon: false })
    expect(waitText(order('a', { status: 'ready', paidAt: at('03:00'), readyAt: at('04:10') }), now)).toEqual({ text: 'Just now', soon: false })
    expect(waitText(order('a', { status: 'preparing', paidAt: at('03:05') }), now)).toEqual({ text: '1 h 5 min', soon: false })
  })

  it('names the state in words', () => {
    expect([columnOf({ status: 'awaiting_payment' })?.label, columnOf({ status: 'preparing' })?.label, columnOf({ status: 'ready' })?.label, columnOf({ status: 'completed' })]).toEqual(['To pay', 'Preparing', 'Ready', undefined])
  })
})
