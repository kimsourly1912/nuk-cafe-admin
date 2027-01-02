import { describe, expect, it } from 'vitest'
import { freeDrinkOff, stampsOf } from '#server/features/stamps/stamps.rules'
import type { StampLine } from '#server/features/stamps/stamps.rules'

const program = { goal: 10, maxValueMinor: 350, categoryIds: new Set(['coffee', 'drinks']) }
const line = (categoryIds: string[], unitPriceMinor: number, quantity = 1): StampLine => ({ categoryIds, unitPriceMinor, quantity })

describe('what a free drink takes off', () => {
  it('is one unit of the dearest chosen drink, up to the value', () => {
    expect(freeDrinkOff(program, [line(['coffee'], 200, 5), line(['coffee'], 325), line(['cake'], 900)])).toBe(325)
    expect(freeDrinkOff(program, [line(['coffee'], 350)])).toBe(350)
    expect(freeDrinkOff(program, [line(['coffee'], 351)])).toBe(350)
  })

  it('is nothing without a chosen drink, or for one that costs nothing', () => {
    expect(freeDrinkOff(program, [])).toBeNull()
    expect(freeDrinkOff(program, [line(['cake'], 400)])).toBeNull()
    expect(freeDrinkOff(program, [line(['coffee'], 0)])).toBeNull()
  })

  it('a main category covers its sub-categories, not the other way round', () => {
    expect(freeDrinkOff(program, [line(['milk-tea', 'drinks'], 300)])).toBe(300)
    expect(freeDrinkOff({ ...program, categoryIds: new Set(['milk-tea']) }, [line(['drinks'], 300)])).toBeNull()
  })
})

describe('the stamps an order gives', () => {
  it('is one for each unit of a chosen drink, but the free one', () => {
    const lines = [line(['coffee'], 300, 3), line(['milk-tea', 'drinks'], 400, 2), line(['cake'], 400, 4)]
    expect(stampsOf(program, lines, false)).toBe(5)
    expect(stampsOf(program, lines, true)).toBe(4)
    expect(stampsOf(program, [line(['cake'], 400, 4)], false)).toBe(0)
    expect(stampsOf(program, [line(['coffee'], 300)], true)).toBe(0)
  })
})
