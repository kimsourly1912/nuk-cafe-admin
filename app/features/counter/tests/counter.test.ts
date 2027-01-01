import { describe, expect, it } from 'vitest'
import type { CounterOrder } from '#shared/contracts/orders'
import { ApiError } from '~/utils/api-error'
import { changeDue, commandFailure, firstName, itemCount, itemNames, lastUpdatedText, matchesSearch, orderTypeText, payBySoon, queueLongStale, queueTitle, repeatedNumbers, rielQuickAmounts, settlesEarlierTry, timeAgo, trackQueueOrders, usdQuickAmounts } from '../utils/counter'

const order = (over: Partial<CounterOrder> = {}): CounterOrder => ({
  id: 'o1', version: 1, pickupNumber: 42, businessDate: '2026-09-29', status: 'awaiting_payment', orderType: 'pickup', table: null,
  customer: { name: 'Sokha Chan' },
  lines: [
    { itemId: 'i1', variationId: 'v1', itemName: 'Iced Latte', detail: 'Large', modifiers: [], unitPriceMinor: 475, quantity: 1, totalMinor: 475, note: null, regularUnitPriceMinor: null, promotion: null },
    { itemId: 'i2', variationId: 'v2', itemName: 'Banana Bread', detail: '', modifiers: [], unitPriceMinor: 250, quantity: 2, totalMinor: 500, note: null, regularUnitPriceMinor: null, promotion: null },
  ],
  totalMinor: 975, placedAt: '2026-09-29T03:00:00.000Z', paymentDueAt: '2026-09-29T03:30:00.000Z',
  paidAt: null, readyAt: null, completedAt: null, cancelledAt: null, payment: null, ...over,
})
const at = (hhmm: string) => Date.parse(`2026-09-29T${hhmm}:00.000Z`)

describe('counter order alerts', () => {
  const start = at('03:00')
  const waiting = order()
  const ready = order({ id: 'ready', status: 'ready' })

  it('starts quietly, chimes for a new unpaid order and keeps its original badge time across gaps', () => {
    const initial = trackQueueOrders(null, [ready], start)
    expect(initial.arrived).toBe(false)
    expect(initial.history.get(ready.id)?.firstSeen).toBe(0)
    const next = trackQueueOrders(initial.history, [ready, waiting], start + 10_000)
    expect(next.arrived).toBe(true)
    const gap = trackQueueOrders(next.history, [], start + 20_000)
    const back = trackQueueOrders(gap.history, [ready, waiting], start + 30_000)
    expect(back.arrived).toBe(false)
    expect(back.history.get(waiting.id)?.firstSeen).toBe(start + 10_000)
    expect(back.history.get(ready.id)?.firstSeen).toBe(0)
    const later = trackQueueOrders(back.history, [], at('03:10'))
    expect(later.history.has(ready.id)).toBe(false)
    expect(trackQueueOrders(later.history, [waiting], at('03:11')).arrived).toBe(false)
    expect(trackQueueOrders(later.history, [], at('03:30')).history.size).toBe(0)
  })

  it('drops departed orders while keeping an active card through a long refresh gap', () => {
    let history = trackQueueOrders(null, [ready], start).history
    for (let i = 0; i < 1000; i++) {
      const now = start + i * 10_000
      const next = trackQueueOrders(history, [ready, order({ id: String(i), status: 'preparing' })], now)
      expect(next.arrived).toBe(false)
      expect(next.history.size).toBeLessThanOrEqual(7)
      history = next.history
    }
    const afterGap = trackQueueOrders(history, [ready], at('08:00'))
    expect(afterGap.history.size).toBe(1)
    expect(afterGap.history.get(ready.id)?.firstSeen).toBe(0)
    expect(trackQueueOrders(afterGap.history, [], at('08:01')).history.size).toBe(0)
  })
})

describe('what a card says (D102)', () => {
  it('number, type, first name, items', () => {
    expect(orderTypeText(order())).toBe('Pickup')
    expect(orderTypeText(order({ orderType: 'dine_in', table: { label: 'T01' } }))).toBe('Dine-in · Table T01')
    expect(orderTypeText(order({ orderType: 'dine_in', table: { label: 'Table 4' } }))).toBe('Dine-in · Table 4')
    expect(firstName('Sokha Chan')).toBe('Sokha')
    expect(itemCount(order())).toBe('3 items')
    expect(itemNames(order())).toBe('Iced Latte, Banana Bread')
  })

  it('time since placed, and the last 5 minutes to pay', () => {
    expect(timeAgo('2026-09-29T03:00:00.000Z', at('03:00'))).toBe('Just now')
    expect(timeAgo('2026-09-29T03:00:00.000Z', at('03:04'))).toBe('4 min ago')
    expect(timeAgo('2026-09-29T03:00:00.000Z', at('04:05'))).toBe('1 h 5 min ago')
    expect(payBySoon(order(), at('03:25'))).toBe(false)
    expect(payBySoon(order(), at('03:26'))).toBe(true)
  })

  it('flags only numbers that repeat in the active queue', () => {
    const active = [order(), order({ pickupNumber: 43 }), order({ id: 'older', businessDate: '2026-09-28', status: 'ready' })]
    expect([...repeatedNumbers(active)]).toEqual([42])
    expect(repeatedNumbers(active.slice(0, 2)).size).toBe(0)
  })

  it('search by number (with or without zeros) or name', () => {
    expect(matchesSearch(order(), '42')).toBe(true)
    expect(matchesSearch(order(), '042')).toBe(true)
    expect(matchesSearch(order(), '41')).toBe(false)
    expect(matchesSearch(order({ customer: { name: '123' } }), '123')).toBe(true)
    expect(matchesSearch(order({ customer: { name: 'Table 41' } }), '41')).toBe(true)
    expect(matchesSearch(order(), 'sok')).toBe(true)
    expect(matchesSearch(order(), '  ')).toBe(true)
  })
})

describe('money at the counter', () => {
  it('quick amounts above the total, three at most', () => {
    expect(usdQuickAmounts(725)).toEqual([1000, 2000, 5000])
    expect(usdQuickAmounts(1000)).toEqual([2000, 5000])
    expect(rielQuickAmounts(29_800)).toEqual([30_000, 40_000, 50_000])
  })

  it('change: nothing typed is exact; less is short', () => {
    expect(changeDue(725, null)).toEqual({ kind: 'exact' })
    expect(changeDue(725, 1000)).toEqual({ kind: 'change', amount: 275 })
    expect(changeDue(725, 500)).toEqual({ kind: 'short', amount: 225 })
  })
})

describe('a refused command', () => {
  const refused = (code: string, status = 409) => ApiError.fromResponse(status, { code, message: `server says ${code}` })

  it('changed meanwhile, the rate, expired, or no answer', () => {
    expect(commandFailure(refused('ORDER_CHANGED'), 'payment')).toEqual({ kind: 'changed', message: 'server says ORDER_CHANGED' })
    expect(commandFailure(refused('EXCHANGE_RATE_CHANGED'), 'payment').kind).toBe('changed')
    expect(commandFailure(refused('PAYMENT_EXPIRED'), 'payment').kind).toBe('expired')
    expect(commandFailure(new TypeError('fetch failed'), 'payment')).toEqual({ kind: 'retry', message: 'We couldn\'t confirm the payment. Try again: it won\'t be recorded twice.' })
    expect(commandFailure(refused('INTERNAL', 500), 'cancellation').kind).toBe('retry')
    expect(commandFailure(refused('VALIDATION_FAILED', 400), 'cancellation').kind).toBe('other')
  })

  it('only an answer about the order settles an earlier try whose answer was lost', () => {
    for (const code of ['ORDER_CHANGED', 'EXCHANGE_RATE_CHANGED', 'PAYMENT_EXPIRED', 'OWN_ORDER_PAYMENT']) expect(settlesEarlierTry(refused(code)), code).toBe(true)
    expect(settlesEarlierTry(refused('RATE_LIMITED', 429))).toBe(false)
    expect(settlesEarlierTry(refused('FORBIDDEN', 403))).toBe(false)
    expect(settlesEarlierTry(new TypeError('fetch failed'))).toBe(false)
  })
})

describe('the queue when it can\'t refresh, and its tab (D149)', () => {
  it('says when it last loaded', () => {
    expect(lastUpdatedText('2026-09-29T03:00:00.000Z', at('03:00'))).toMatch(/^Last updated \d{1,2}:00 [AP]M \(just now\)$/)
    expect(lastUpdatedText('2026-09-29T03:00:00.000Z', at('03:04'))).toMatch(/\(4 min ago\)$/)
  })

  it('counts the orders to pay in the tab title', () => {
    expect(queueTitle([])).toBe('Queue')
    expect(queueTitle([order({ status: 'preparing' })])).toBe('Queue')
    expect(queueTitle([order(), order({ id: 'o2' }), order({ status: 'ready' })])).toBe('(2) Queue')
    expect(queueTitle([order()], true)).toBe('⚠ (1) Queue')
  })

  it('warns louder after 2 minutes without an update, only while refreshing fails (D150)', () => {
    const updated = '2026-09-29T03:00:00.000Z'
    expect(queueLongStale(true, updated, at('03:01'))).toBe(false)
    expect(queueLongStale(true, updated, at('03:02'))).toBe(true)
    expect(queueLongStale(false, updated, at('03:10'))).toBe(false)
    expect(queueLongStale(true, null, at('03:10'))).toBe(false)
  })
})
