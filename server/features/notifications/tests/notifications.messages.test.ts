import { describe, expect, it } from 'vitest'
import type { OrderAlert } from '#server/features/orders'
import { newOrderMessage, paymentMessage } from '#server/features/notifications/notifications.messages'
import { clipText, plainText } from '#server/features/notifications/notifications.rules'

const CAFE_URL = 'https://angder.example/c/nuk'

type Line = OrderAlert['lines'][number]
const line = (over: Partial<Line> = {}): Line => ({ quantity: 2, itemName: 'Iced Latte', detail: 'Large · Oat milk', note: null, ...over })
const alertOf = (lines: Line[], over: Partial<OrderAlert> = {}): OrderAlert => ({
  orderId: 'order-1', branch: { id: 'riverside', name: 'Riverside' }, pickupNumber: 7, orderType: 'dine_in', tableLabel: 'T4', customerFirstName: 'Sokha', madeAtCounter: false,
  status: 'awaiting_payment', note: null, lines, freeDrinkMinor: null, totalMinor: 1250, payment: null, ...over,
})
const many = (count: number, over: Partial<Line> = {}) => Array.from({ length: count }, (_, i) => line({ itemName: `Item ${i + 1}`, ...over }))

describe('the new-order alert', () => {
  it('names each add-on once: a line\'s detail already has them', () => {
    expect(newOrderMessage(alertOf([line(), line({ itemName: 'Banana Bread', quantity: 1, detail: '', note: 'warm <please>' })]), CAFE_URL)).toEqual({
      html: '🧾 <b>New order #007 · Riverside</b>\nDine-in · T4 · Sokha\n\n2 × Iced Latte (Large · Oat milk)\n1 × Banana Bread\n   ↳ <i>warm &lt;please&gt;</i>\n\nTotal <b>$12.50</b>\n⏳ Waiting for payment. Preparation starts after payment.',
      button: { text: 'Open order', url: `${CAFE_URL}/counter/riverside?order=order-1` },
    })
  })

  /** What always stays, and that the HTML is whole: known tags only, in pairs, and no broken entity or character. */
  function expectWhole(alert: OrderAlert) {
    const { html, button } = newOrderMessage(alert, CAFE_URL)
    const text = plainText(html)
    expect(text.length).toBeLessThanOrEqual(4096)
    expect(html.startsWith('🧾 <b>New order #007 · Riverside</b>\nDine-in · T4 · ')).toBe(true)
    expect(html.endsWith('\n\nTotal <b>$12.50</b>\n⏳ Waiting for payment. Preparation starts after payment.')).toBe(true)
    expect(button?.text).toBe('Open order')
    expect(html.replace(/<b>[^<>]*<\/b>|<i>[^<>]*<\/i>/g, '')).not.toMatch(/[<>]/)
    expect(html.replace(/&(?:amp|lt|gt);/g, '')).not.toContain('&')
    expect(html.isWellFormed()).toBe(true)
    return text
  }

  it('has the order\'s note whole and near the top, and counts it in the limit (D345)', () => {
    expect(newOrderMessage(alertOf([line()], { note: 'less <ice>\nទឹកកកតិច' })).html).toBe(
      '🧾 <b>New order #007 · Riverside</b>\nDine-in · T4 · Sokha\n📝 <i>less &lt;ice&gt;\nទឹកកកតិច</i>\n\n2 × Iced Latte (Large · Oat milk)\n\nTotal <b>$12.50</b>\n⏳ Waiting for payment. Preparation starts after payment.',
    )
    const note = '<& '.repeat(66)
    for (const lines of [many(30, { note: '<& '.repeat(46) }), many(30, { itemName: '<b>&amp;'.repeat(10), detail: 'Large · '.repeat(40) })]) {
      expect(expectWhole(alertOf(lines, { note }))).toContain(`\n📝 ${note}\n\n2 × `)
    }
    // Exactly the limit: the note is part of it.
    const full = (length: number) => plainText(newOrderMessage(alertOf([line({ note: 'x'.repeat(length) })], { note, customerFirstName: 'Fifteen letters' })).html)
    const room = 4096 - full(1).length + 1
    expect(full(room)).toHaveLength(4096)
    expect(full(room)).not.toContain('…')
    expect(full(room + 1)).toContain('…')
  })

  it('without a name says only where the order goes (D345)', () => {
    const nameless = { customerFirstName: '' }
    expect(newOrderMessage(alertOf([line()], nameless)).html).toContain('</b>\nDine-in · T4\n\n2 × ')
    expect(newOrderMessage(alertOf([line()], { ...nameless, orderType: 'pickup', tableLabel: null })).html).toContain('</b>\nPickup\n\n2 × ')
    expect(paymentMessage(alertOf([line()], nameless)).html).toContain('</b>\nDine-in · T4 · $12.50\n')
  })

  it('shortens only the notes when that is enough', () => {
    const text = expectWhole(alertOf(many(30, { note: '<& '.repeat(46) })))
    expect(text).toContain('2 × Item 30 (Large · Oat milk)')
    expect(text.match(/…/g)).toHaveLength(30)
    expect(text).not.toContain('open the order')
  })

  it('then shortens the lines, leaves the last ones out and says how many', () => {
    const text = expectWhole(alertOf(many(30, { itemName: '<b>&amp;'.repeat(10), detail: 'Large · '.repeat(40), note: '👩‍🍳'.repeat(28) })))
    const shown = text.match(/^2 × /gm)!.length
    expect(shown).toBeGreaterThan(10)
    expect(text).toContain(`\n+ ${30 - shown} more lines, open the order\n\nTotal`)
  })

  it('leaves an order of exactly the limit as it is, and still fits once the account is deleted', () => {
    let customerFirstName = 'Fifteen letters'
    const full = (length: number) => alertOf([line({ note: 'x'.repeat(length) })], { customerFirstName })
    const room = 4096 - plainText(newOrderMessage(full(1)).html).length + 1
    expect(plainText(newOrderMessage(full(room)).html)).toHaveLength(4096)
    expect(plainText(newOrderMessage(full(room)).html)).not.toContain('…')
    expect(plainText(newOrderMessage(full(room + 1)).html)).toContain('…')

    // The saved copy of a short name grows when the account is deleted: 13 characters more here.
    customerFirstName = 'So'
    const erased = (length: number) => plainText(newOrderMessage(full(length)).html.replace(' · So\n', ' · Deleted account\n'))
    expect(erased(room)).toHaveLength(4096)
    expect(erased(room)).not.toContain('…')
    expect(erased(room + 1)).toContain('…')
  })

  it('keeps an endless name to one short line', () => {
    expectWhole(alertOf(many(3), { customerFirstName: 'a'.repeat(5000) }))
  })
})

describe('cutting text', () => {
  it('never cuts inside an emoji or a Khmer cluster', () => {
    const family = '👨‍👩‍👧'
    expect(clipText(`${family}${family}`, 10)).toBe(`${family}…`)
    // ខ្មែរ: the first cluster is ខ, the joining sign, ម and the vowel ែ.
    for (const [max, expected] of [[1, '…'], [2, '…'], [3, '…'], [4, '…'], [5, 'ខ្មែ…']] as const) expect(clipText('ខ្មែរខ្មែរ', max)).toBe(expected)
    expect(clipText('ខ្មែរ', 5)).toBe('ខ្មែរ')
  })
})
