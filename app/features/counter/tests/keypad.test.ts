import { describe, expect, it } from 'vitest'
import { pressKeyAfter, typeAfter } from '../utils/keypad'

describe('the first key after a quick amount (D344)', () => {
  it('starts a new amount; the next ones join it', () => {
    const first = pressKeyAfter(true, 1000, '5', 'usd')
    expect(first).toBe(5)
    expect(pressKeyAfter(false, first, '00', 'usd')).toBe(500)
    expect(pressKeyAfter(true, 10_000, '2', 'riel')).toBe(2)
  })

  it('delete empties the quick amount, and takes one digit of a typed one', () => {
    expect(pressKeyAfter(true, 1000, 'delete', 'usd')).toBeNull()
    expect(pressKeyAfter(false, 1000, 'delete', 'usd')).toBe(100)
  })

  it('the same with a real keyboard, whose field still shows the quick amount', () => {
    expect(typeAfter(true, { inputType: 'insertText', data: '7', text: '$10.007' }, 'usd', 1000)).toBe(7)
    expect(typeAfter(true, { inputType: 'deleteContentBackward', data: null, text: '$10.0' }, 'usd', 1000)).toBeNull()
    expect(typeAfter(true, { inputType: 'insertFromPaste', data: null, text: '5.10' }, 'usd', 1000)).toBe(510)
    // A letter isn't an amount: the quick one goes, nothing is typed.
    expect(typeAfter(true, { inputType: 'insertText', data: 'x', text: '$10.00x' }, 'usd', 1000)).toBeNull()
    expect(typeAfter(false, { inputType: 'insertText', data: '3', text: '$5.503' }, 'usd', 550)).toBe(5503)
  })
})
