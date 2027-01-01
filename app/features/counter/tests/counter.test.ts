import { describe, expect, it } from 'vitest'
import type { CounterOrder } from '#shared/contracts/orders'
import { ApiError } from '~/utils/api-error'
import { changeDue, commandFailure, customerName, dollarChangeText, dollarsReceived, itemCount, itemNames, lastUpdatedText, matchesSearch, orderKindText, orderTypeText, payBySoon, queueLongStale, queueTitle, rateSetText, repeatedNumbers, rielQuickAmounts, settlesEarlierTry, timeAgo, trackQueueOrders, usdQuickAmounts } from '../utils/counter'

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

describe('an order made at the counter (D340)', () => {
  it('is neither announced nor marked new on the device that made it, and is on the others', () => {
    const start = at('03:00')
    const first = trackQueueOrders(null, [], start).history
    const made = order({ id: 'made', madeAtCounter: true })
    const here = trackQueueOrders(first, [made], start, new Set(['made']))
    expect(here.arrived).toBe(false)
    expect(here.history.get('made')?.firstSeen).toBe(0)
    expect(trackQueueOrders(first, [made], start).arrived).toBe(true)
    // A customer's order arriving at the same moment still rings.
    const both = trackQueueOrders(first, [made, order()], start, new Set(['made']))
    expect(both.arrived).toBe(true)
    expect(both.history.get('o1')?.firstSeen).toBe(start)
  })

  it('says so beside its type', () => {
    expect(orderKindText(order())).toBe('Pickup')
    expect(orderKindText(order({ madeAtCounter: true }))).toBe('Counter order · Pickup')
    expect(orderKindText(order({ madeAtCounter: true, orderType: 'dine_in', table: { label: 'T01' } }))).toBe('Counter order · Dine-in · Table T01')
  })
})

describe('what a card says (D102)', () => {
  it('number, type, the customer\'s whole name (D338), items', () => {
    expect(orderTypeText(order())).toBe('Pickup')
    expect(orderTypeText(order({ orderType: 'dine_in', table: { label: 'T01' } }))).toBe('Dine-in · Table T01')
    expect(orderTypeText(order({ orderType: 'dine_in', table: { label: 'Table 4' } }))).toBe('Dine-in · Table 4')
    expect(customerName(' Chan Sokha ')).toBe('Chan Sokha')
    expect(customerName(' ')).toBe('Customer')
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
    // Khmer keyboards add a zero-width space nobody sees, in the name or in the search.
    expect(matchesSearch(order({ customer: { name: 'សុខ\u200Bចាន់' } }), 'សុខចាន់')).toBe(true)
    expect(matchesSearch(order(), 'sok\u200Bha')).toBe(true)
    expect(matchesSearch(order(), '42\u200B')).toBe(true)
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

describe('cash in dollars at a riel rate: no US coins (D338)', () => {
  const due = (usdMinor: number | null, riel: number | null, totalMinor = 725) => dollarsReceived({ totalMinor, usdMinor, riel, khrPerUsd: 4100 })
  const change = (...given: Parameters<typeof due>) => {
    const result = due(...given)
    return result.kind === 'change' ? dollarChangeText(result.change) : result
  }

  it('exact: nothing typed, the dollars, or dollars and riel together', () => {
    expect(due(null, null)).toEqual({ kind: 'exact' })
    expect(due(725, null)).toEqual({ kind: 'exact' })
    // $0.25 × 4,100 = ៛1,025 → ៛1,100.
    expect(due(700, 1100)).toEqual({ kind: 'exact' })
  })

  it('short: in dollars, or in riel once riel is given too', () => {
    expect(due(500, null)).toEqual({ kind: 'short', amount: 225, currency: 'USD' })
    expect(due(500, 0)).toEqual({ kind: 'short', amount: 225, currency: 'USD' })
    // $2.25 is ៛9,300.
    expect(due(500, 9000)).toEqual({ kind: 'short', amount: 300, currency: 'KHR' })
    expect(due(null, 10_000)).toEqual({ kind: 'short', amount: 19_800, currency: 'KHR' })
  })

  it('over: whole dollars plus riel, the cents rounded up to ៛100 as a riel payment is', () => {
    // $1.75: $1 and $0.75 × 4,100 = ៛3,075 → ៛3,100.
    expect(due(900, null)).toEqual({ kind: 'change', change: { dollars: 1, riel: 3100, minor: 175 } })
    expect(change(900, null)).toBe('$1 + ៛3,100')
    expect(change(1025, null)).toBe('$3')
    expect(change(200_025, null)).toBe('$1,993')
  })

  it('over with both currencies', () => {
    // $2.25 is ៛9,300 of the ៛10,000.
    expect(change(500, 10_000)).toBe('៛700')
    expect(change(null, 40_000)).toBe('$2 + ៛2,000')
    // The dollars already cover it: $0.75 (៛3,075) and the ៛2,000 back.
    expect(change(800, 2000)).toBe('$1 + ៛1,000')
  })

  it('only riel left, and cents worth a whole dollar once rounded up', () => {
    expect(change(800, null)).toBe('៛3,100')
    expect(change(726, null)).toBe('៛100')
    // $0.99 × 4,100 = ៛4,059 → ៛4,100, which is a dollar.
    expect(due(824, null)).toEqual({ kind: 'change', change: { dollars: 1, riel: 0, minor: 99 } })
  })

  it('a rate set today has its time; an older one its date too, on the branch\'s day', () => {
    const rate = { effectiveFrom: '2026-09-29T16:30:00.000Z', setBy: { name: 'Keo Sophea' } }
    // 11:30 PM in Phnom Penh; 40 minutes later it's the next day there.
    expect(rateSetText(rate, at('16:50'), 'Asia/Phnom_Penh')).toMatch(/^rate set 11:30\s?PM by Keo Sophea$/)
    expect(rateSetText(rate, at('17:10'), 'Asia/Phnom_Penh')).toMatch(/^rate set .*29.*11:30\s?PM by Keo Sophea$/)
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
