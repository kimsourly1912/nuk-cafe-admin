import { describe, expect, it } from 'vitest'
import { toRiel } from '#shared/contracts/order-values'
import { formatMinor, formatRiel } from '~/utils/money'
import type { CashReceived, KeypadKey } from '../utils/cash'
import { boxText, CASH_MAX, cashChange, cashMethod, cashPayment, NOTHING_RECEIVED, pressKey, typedAmount } from '../utils/cash'
import { changeDue, dollarChangeText, dollarsReceived, rielQuickAmounts } from '../utils/counter'

const RATE = { khrPerUsd: 4100 }
const press = (box: 'usd' | 'riel', ...keys: KeypadKey[]) => keys.reduce<number | null>((amount, key) => pressKey(amount, key, box), null)

describe('the keypad (D342)', () => {
  it('fills dollars from the cents and riel as whole riel', () => {
    expect(boxText(press('usd', '5', '5', '0'), 'usd')).toBe('$5.50')
    expect(boxText(press('usd', '5'), 'usd')).toBe('$0.05')
    expect(boxText(press('usd', '2', '0', '00'), 'usd')).toBe('$20.00')
    expect(boxText(press('riel', '1', '0', '00', '0'), 'riel')).toBe('៛10,000')
  })

  it('00 or 0 first types nothing: the box still means the exact amount', () => {
    expect(press('usd', '00')).toBeNull()
    expect(press('riel', '0', '00')).toBeNull()
    expect(press('usd', '00', '5')).toBe(5)
  })

  it('deletes digit by digit, to empty and no further', () => {
    expect(press('usd', '5', '5', '0', 'delete')).toBe(55)
    expect(press('usd', '5', 'delete')).toBeNull()
    expect(press('usd', '5', 'delete', 'delete')).toBeNull()
    expect(boxText(null, 'usd')).toBe('')
  })

  it('ignores a digit over the largest amount, all of 00 included', () => {
    expect(pressKey(CASH_MAX.usd, '9', 'usd')).toBe(CASH_MAX.usd)
    expect(pressKey(CASH_MAX.riel, '0', 'riel')).toBe(CASH_MAX.riel)
    expect(pressKey(100_000, '00', 'usd')).toBe(100_000)
    expect(pressKey(100_000, '0', 'usd')).toBe(1_000_000)
  })

  it('a real keyboard types the same, Khmer digits too', () => {
    expect(typedAmount('$5.503', 'usd', 550)).toBe(5503)
    expect(typedAmount('$5.5', 'usd', 550)).toBe(55)
    expect(typedAmount('$0.0', 'usd', 5)).toBeNull()
    expect(typedAmount('៛1,000x', 'riel', 1000)).toBe(1000)
    expect(typedAmount('៥៥០', 'usd', null)).toBe(550)
    expect(typedAmount('$99,999.999', 'usd', CASH_MAX.usd)).toBe(CASH_MAX.usd)
  })
})

// What main did with its two cash tabs before the keypad: written out here, from the panel of 36304ac.
type OldTab = 'cash_usd' | 'cash_khr'
function before(tab: OldTab, totalMinor: number, received: CashReceived, rate: typeof RATE | null) {
  const sent = tab === 'cash_usd'
    ? { version: 3, method: 'cash_usd' }
    : rate ? { version: 3, method: 'cash_khr', khrPerUsd: rate.khrPerUsd } : null
  if (tab === 'cash_khr') {
    const due = changeDue(toRiel(totalMinor, rate!.khrPerUsd), received.riel)
    return { sent, change: due.kind === 'exact' ? 'exact' : `${due.kind} ${formatRiel(due.amount)}` }
  }
  if (!rate) {
    const due = changeDue(totalMinor, received.usd)
    return { sent, change: due.kind === 'exact' ? 'exact' : `${due.kind} ${formatMinor(due.amount)}` }
  }
  const due = dollarsReceived({ totalMinor, usdMinor: received.usd, riel: received.riel, khrPerUsd: rate.khrPerUsd })
  if (due.kind === 'exact') return { sent, change: 'exact' }
  if (due.kind === 'short') return { sent, change: `short ${due.currency === 'KHR' ? formatRiel(due.amount) : formatMinor(due.amount)}` }
  return { sent, change: `change ${dollarChangeText(due.change)}` }
}
function now(totalMinor: number, received: CashReceived, rate: typeof RATE | null) {
  const change = cashChange(totalMinor, received, rate)
  return { sent: cashPayment(3, received, rate), change: change.kind === 'exact' ? 'exact' : `${change.kind} ${change.text}` }
}

describe('one Cash tab sends and shows what the two cash tabs did', () => {
  const TOTAL = 725
  const RIEL = toRiel(TOTAL, RATE.khrPerUsd)
  const cases: [string, CashReceived, OldTab, string][] = [
    ['nothing typed', NOTHING_RECEIVED, 'cash_usd', 'exact'],
    ['exact dollars', { usd: TOTAL, riel: null }, 'cash_usd', 'exact'],
    ['more dollars', { usd: 1000, riel: null }, 'cash_usd', 'change $2 + ៛3,100'],
    ['too few dollars', { usd: 500, riel: null }, 'cash_usd', 'short $2.25'],
    ['dollars and riel, exact', { usd: 700, riel: 1100 }, 'cash_usd', 'exact'],
    ['dollars and riel, more', { usd: 500, riel: 10_000 }, 'cash_usd', 'change ៛700'],
    ['dollars and riel, too little', { usd: 500, riel: 9000 }, 'cash_usd', 'short ៛300'],
    ['exact riel', { usd: null, riel: RIEL }, 'cash_khr', 'exact'],
    ['more riel', { usd: null, riel: 50_000 }, 'cash_khr', `change ${formatRiel(50_000 - RIEL)}`],
    ['too little riel', { usd: null, riel: 10_000 }, 'cash_khr', `short ${formatRiel(RIEL - 10_000)}`],
  ]
  it.each(cases)('%s', (_, received, tab, shown) => {
    expect(cashMethod(received)).toBe(tab)
    expect(now(TOTAL, received, RATE)).toEqual(before(tab, TOTAL, received, RATE))
    expect(now(TOTAL, received, RATE).change).toBe(shown)
  })

  it('the same for many totals and amounts', () => {
    for (const total of [1, 99, 225, 725, 1000, 4999, 123_456]) {
      const riels = [null, 100, toRiel(total, RATE.khrPerUsd), ...rielQuickAmounts(toRiel(total, RATE.khrPerUsd))]
      for (const usd of [null, 1, total - 1 || null, total, total + 1, 5000]) {
        for (const riel of riels) {
          const received = { usd, riel }
          expect(now(total, received, RATE), JSON.stringify({ total, received })).toEqual(before(usd === null && riel !== null ? 'cash_khr' : 'cash_usd', total, received, RATE))
        }
      }
    }
  })

  it('without a rate: dollars only', () => {
    for (const usd of [null, 500, TOTAL, 1000]) expect(now(TOTAL, { usd, riel: null }, null)).toEqual(before('cash_usd', TOTAL, { usd, riel: null }, null))
  })

  it('riel typed and the rate gone meanwhile: nothing is sent, as on the riel tab, never as dollars', () => {
    expect(cashPayment(3, { usd: null, riel: RIEL }, null)).toBeNull()
  })
})
