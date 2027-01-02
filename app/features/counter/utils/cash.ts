import { toRiel } from '#shared/contracts/order-values'
import type { ExchangeRate, PayOrderInput } from '#shared/contracts/orders'
import { latinDigits } from '#shared/utils/text'
import { formatMinor, formatRiel } from '~/utils/money'
import { changeDue, dollarChangeText, dollarsReceived } from './counter'

/**
 * The cash keypad's pure rules (D342): what the keys type, and which payment the two boxes make. The
 * money rules themselves stay in `counter.ts`; the answers are those of the "Cash USD" and "Cash
 * riel" tabs the two boxes replace.
 */

export type CashBox = 'usd' | 'riel'

/** What the customer handed over: cents and whole riel. `null`: nothing typed. */
export interface CashReceived {
  usd: number | null
  riel: number | null
}

export const NOTHING_RECEIVED: CashReceived = { usd: null, riel: null }

/** The keypad, row by row. */
export const KEYPAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', 'delete'] as const
export type KeypadKey = (typeof KEYPAD_KEYS)[number]

/** The most a box takes: $99,999.99 and ៛999,999,999. A digit that would go over it is ignored. */
export const CASH_MAX: Record<CashBox, number> = { usd: 9_999_999, riel: 999_999_999 }

/** The digits of a box as an amount. None, or only zeros: nothing typed. Over the most: `previous` stays. */
function amountOf(digits: string, box: CashBox, previous: number | null): number | null {
  const amount = Number(digits)
  if (amount > CASH_MAX[box]) return previous
  return amount || null
}

/** One key: a digit joins at the right (dollars fill from the cents: 5, 5, 0 is $5.50), delete takes the last one. */
export function pressKey(amount: number | null, key: KeypadKey, box: CashBox): number | null {
  const digits = amount === null ? '' : String(amount)
  return amountOf(key === 'delete' ? digits.slice(0, -1) : digits + key, box, amount)
}

/** The same with a real keyboard: what the box holds after a key, "$5.50" and "3" is $55.03. */
export function typedAmount(text: string, box: CashBox, previous: number | null) {
  return amountOf(latinDigits(text).replace(/\D/g, ''), box, previous)
}

export function boxText(amount: number | null, box: CashBox): string {
  if (amount === null) return ''
  return box === 'riel' ? formatRiel(amount) : formatMinor(amount)
}

/** Only riel is a riel payment; dollars, dollars with riel, or nothing typed (the exact dollars) is a dollar payment. */
export const cashMethod = (received: CashReceived): 'cash_usd' | 'cash_khr' => (received.usd === null && received.riel !== null ? 'cash_khr' : 'cash_usd')

/**
 * What is sent. `null`: riel was typed and the rate is gone meanwhile, so it can't be recorded: never
 * as dollars that weren't received.
 */
export function cashPayment(version: number, received: CashReceived, rate: Pick<ExchangeRate, 'khrPerUsd'> | null): PayOrderInput | null {
  if (cashMethod(received) === 'cash_usd') return { version, method: 'cash_usd' }
  return rate ? { version, method: 'cash_khr', khrPerUsd: rate.khrPerUsd } : null
}

/** What the change line says; `inDollars`: the plain amount under whole dollars and riel. */
export type ChangeShown = { kind: 'exact' } | { kind: 'change' | 'short', text: string, inDollars?: string }

/** The change to give, or what is still to pay (D338). Change for riel alone is given in riel. */
export function cashChange(totalMinor: number, received: CashReceived, rate: Pick<ExchangeRate, 'khrPerUsd'> | null): ChangeShown {
  if (!rate) {
    const due = changeDue(totalMinor, received.usd)
    return due.kind === 'exact' ? due : { kind: due.kind, text: formatMinor(due.amount) }
  }
  const { khrPerUsd } = rate
  if (cashMethod(received) === 'cash_khr') {
    const due = changeDue(toRiel(totalMinor, khrPerUsd), received.riel)
    return due.kind === 'exact' ? due : { kind: due.kind, text: formatRiel(due.amount) }
  }
  const due = dollarsReceived({ totalMinor, usdMinor: received.usd, riel: received.riel, khrPerUsd })
  if (due.kind === 'exact') return due
  if (due.kind === 'short') return { kind: 'short', text: due.currency === 'KHR' ? formatRiel(due.amount) : formatMinor(due.amount) }
  const { minor, dollars } = due.change
  return { kind: 'change', text: dollarChangeText(due.change), inDollars: minor === dollars * 100 ? undefined : formatMinor(minor) }
}
