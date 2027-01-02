import type { CashBox, KeypadKey } from './cash'
import { pressKey, typedAmount } from './cash'

/**
 * The first key after a quick amount starts a new amount (D344): after "$10.00", 5 is $0.05 and not
 * $100.05. `quick`: the amount in the box came from a quick button. Every other key is `cash.ts`'s.
 */
export function pressKeyAfter(quick: boolean, amount: number | null, key: KeypadKey, box: CashBox): number | null {
  if (!quick) return pressKey(amount, key, box)
  return key === 'delete' ? null : pressKey(null, key, box)
}

/** What a field's `input` event says: the letters typed, and what the field holds after them. */
export interface TypedInput { inputType?: string, data?: string | null, text: string }

/** The same with a real keyboard, whose field still holds the quick amount before the new digit. */
export function typeAfter(quick: boolean, input: TypedInput, box: CashBox, previous: number | null): number | null {
  if (!quick) return typedAmount(input.text, box, previous)
  if (input.inputType?.startsWith('delete')) return null
  // Pasted or filled in as a whole: there is no single key to start from.
  return typedAmount(input.data ?? input.text, box, null)
}
