import { describe, expect, it } from 'vitest'
import type { Order } from '#shared/contracts/orders'
import { formatRecordedPayment } from '~/utils/money'
import { cancellationText, countdown, formatPickupNumber, itemNamesText, orderBarText, orderSentence, placedText, refundText, statusBadge, trackerSteps } from '../utils/order'

const payment = (over: Partial<NonNullable<Order['payment']>> = {}): NonNullable<Order['payment']> => ({
  method: 'cash_usd', amountMinor: 975, amountKhr: null, collectedAt: '2026-09-30T03:21:00.000Z', returnMethod: null, returnedAt: null, ...over,
})

describe('the order page (D100, D114)', () => {
  it('pickup numbers have three digits', () => {
    expect([1, 42, 999, 1000].map(formatPickupNumber)).toEqual(['001', '042', '999', '1000'])
  })

  it('a past order is named by its first two items, or counted when no names came with it (D341)', () => {
    expect(itemNamesText({ itemCount: 1, itemNames: ['Iced latte'] })).toBe('Iced latte')
    expect(itemNamesText({ itemCount: 5, itemNames: ['Iced latte', 'Croissant', 'Tea', 'Muffin'] })).toBe('Iced latte, Croissant +2 more')
    expect(itemNamesText({ itemCount: 3 })).toBe('3 items')
  })

  it('says one sentence for now (D345)', () => {
    const say = (status: Order['status'], timeIsUp = false) =>
      orderSentence({ status, totalMinor: 500, completedAt: '2026-09-30T03:21:00.000Z', cancellation: { by: 'customer', reason: 'customer_changed_mind' }, payment: null }, timeIsUp)
    expect(say('awaiting_payment')).toBe('Pay $5.00 at the counter')
    expect(say('awaiting_payment', true)).toBe('Time is up')
    expect(say('preparing')).toBe('We are making your order')
    expect(say('ready')).toBe('Ready. Show this number at the counter')
    expect(say('completed')).toMatch(/^Picked up at \d{1,2}:\d{2} [AP]M$/)
    expect(say('cancelled')).toBe('You cancelled this order')
  })

  it('a free drink left nothing to pay: no amount to pay or to give back (D346)', () => {
    const free = payment({ amountMinor: 0, returnMethod: 'cash', returnedAt: '2026-10-02T12:05:00.000Z' })
    const order = { totalMinor: 0, completedAt: null, cancellation: null, payment: null }
    expect(orderSentence({ ...order, status: 'awaiting_payment' }, false)).toBe('Nothing to pay. Show this number at the counter')
    expect(orderSentence({ ...order, status: 'awaiting_payment' }, true)).toBe('Time is up')
    expect(cancellationText({ cancellation: { by: 'cafe', reason: 'other' }, payment: free, totalMinor: 0 }).detail).toBeNull()
    expect(refundText({ status: 'completed', payment: free })).toEqual({ title: 'Order refunded', detail: expect.stringMatching(/^The cafe refunded it on /) })
  })

  it('colors: waiting is a warning, ready and completed success, cancelled neutral (not an error)', () => {
    expect(statusBadge('awaiting_payment')).toMatchObject({ label: 'Pay at the counter', color: 'warning' })
    expect(statusBadge('ready').color).toBe('success')
    expect(statusBadge('completed').color).toBe('success')
    expect(statusBadge('cancelled').color).toBe('neutral')
  })

  it('the tracker: pay first, the current step while in progress, all done when picked up', () => {
    const states = (status: Order['status']) => trackerSteps({ status }).map(s => s.state)
    expect(states('awaiting_payment')).toEqual(['current', 'upcoming', 'upcoming', 'upcoming'])
    expect(states('preparing')).toEqual(['done', 'current', 'upcoming', 'upcoming'])
    expect(states('ready')).toEqual(['done', 'done', 'current', 'upcoming'])
    expect(states('completed')).toEqual(['done', 'done', 'done', 'done'])
    expect(trackerSteps({ status: 'awaiting_payment' })[0]!.label).toBe('Pay')
    expect(trackerSteps({ status: 'completed' }).map(s => s.label)).toEqual(['Paid', 'Preparing', 'Ready', 'Picked up'])
  })

  it('the countdown: minutes rounded up, urgent in the last 5, over at the time', () => {
    const due = '2026-09-30T03:45:00.000Z'
    const at = (iso: string) => countdown(due, Date.parse(iso))
    expect(at('2026-09-30T03:17:00.000Z')).toEqual({ minutes: 28, urgent: false, over: false })
    expect(at('2026-09-30T03:39:30.000Z')).toEqual({ minutes: 6, urgent: false, over: false })
    expect(at('2026-09-30T03:40:00.000Z')).toEqual({ minutes: 5, urgent: true, over: false })
    expect(at('2026-09-30T03:44:59.000Z')).toEqual({ minutes: 1, urgent: true, over: false })
    expect(at('2026-09-30T03:45:00.000Z')).toEqual({ minutes: 0, urgent: true, over: true })
    expect(at('2026-09-30T04:00:00.000Z').over).toBe(true)
  })

  it('why it was cancelled, in the customer\'s words, with the money returned', () => {
    expect(cancellationText({ cancellation: { by: 'system', reason: null }, payment: null, totalMinor: 975 })).toEqual({ title: 'Not paid within 30 minutes', detail: null })
    expect(cancellationText({ cancellation: { by: 'customer', reason: 'customer_changed_mind' }, payment: null, totalMinor: 975 }).title).toBe('You cancelled this order')
    expect(cancellationText({ cancellation: { by: 'cafe', reason: 'item_unavailable' }, payment: payment({ returnMethod: 'cash', returnedAt: '2026-09-30T03:30:00.000Z' }), totalMinor: 975 }))
      .toEqual({ title: 'Cancelled by the cafe: item unavailable.', detail: '$9.75 returned in cash.' })
    expect(cancellationText({ cancellation: { by: 'cafe', reason: 'other' }, payment: payment({ method: 'khqr', returnMethod: 'khqr' }), totalMinor: 975 }).detail).toBe('$9.75 returned by KHQR.')
  })

  it('a completed order\'s refund (D234): the full payment, how and when; nothing otherwise', () => {
    const returned = { returnMethod: 'khqr', returnedAt: '2026-10-02T12:05:00.000Z' } as const
    expect(refundText({ status: 'completed', payment: payment(returned) }))
      .toEqual({ title: '$9.75 refunded by KHQR', detail: expect.stringMatching(/^The cafe returned your payment on 2 Oct, \d{1,2}:\d{2} [AP]M\.$/) })
    expect(refundText({ status: 'completed', payment: payment({ method: 'cash_khr', amountKhr: 40_000, returnMethod: 'cash', returnedAt: returned.returnedAt }) })?.title).toBe('៛40,000 refunded in cash')
    expect(refundText({ status: 'completed', payment: payment() })).toBeNull()
    expect(refundText({ status: 'completed', payment: null })).toBeNull()
    // A cancelled order says it in its cancellation instead.
    expect(refundText({ status: 'cancelled', payment: payment(returned) })).toBeNull()
  })

  it('what was paid, in riel for cash riel', () => {
    expect(formatRecordedPayment(payment())).toBe('$9.75')
    expect(formatRecordedPayment(payment({ method: 'cash_khr', amountKhr: 40_000 }))).toBe('៛40,000')
  })

  it('when it was placed: today with the time, yesterday, then the date', () => {
    const now = new Date(2026, 8, 30, 15, 0).getTime()
    expect(placedText(new Date(2026, 8, 30, 10, 15).toISOString(), now)).toBe('Today 10:15 AM')
    expect(placedText(new Date(2026, 8, 29, 18, 0).toISOString(), now)).toBe('Yesterday')
    expect(placedText(new Date(2026, 8, 28, 9, 0).toISOString(), now)).toBe('28 Sep')
    expect(placedText(new Date(2025, 11, 31, 9, 0).toISOString(), now)).toBe('31 Dec 2025')
  })

  it('the menu\'s bar: one order by number, ready in green, several as a count', () => {
    expect(orderBarText([])).toBeNull()
    expect(orderBarText([{ pickupNumber: 42, status: 'preparing' }])).toEqual({ text: 'Order 042 · Preparing', ready: false })
    expect(orderBarText([{ pickupNumber: 42, status: 'ready' }])).toEqual({ text: 'Order 042 is ready', ready: true })
    expect(orderBarText([{ pickupNumber: 42, status: 'preparing' }, { pickupNumber: 43, status: 'awaiting_payment' }])).toEqual({ text: '2 orders in progress', ready: false })
    expect(orderBarText([{ pickupNumber: 42, status: 'ready' }, { pickupNumber: 43, status: 'awaiting_payment' }])?.ready).toBe(true)
  })
})

it('uses the recorded KHQR amount for customer payment and return copy', () => {
  const paid = payment({ method: 'khqr', amountMinor: 225, khqrPaid: { currency: 'KHR', amount: 9300 }, returnMethod: 'khqr', returnedAt: '2026-09-30T04:00:00.000Z' })
  expect(formatRecordedPayment(paid)).toBe('៛9,300')
  expect(refundText({ status: 'completed', payment: paid })?.title).toBe('៛9,300 refunded by KHQR')
  expect(cancellationText({ cancellation: { by: 'cafe', reason: 'item_unavailable' }, payment: paid, totalMinor: 225 }).detail).toBe('៛9,300 returned by KHQR.')
  expect(formatRecordedPayment({ ...paid, khqrPaid: { currency: 'USD', amount: 225 } })).toBe('$2.25')
  expect(formatRecordedPayment({ ...paid, khqrPaid: null })).toBe('$2.25')
})
