import * as v from 'valibot'
import { describe, expect, it } from 'vitest'
import { nameSchema } from '#shared/contracts/common'
import { placeOrderSchema } from '#shared/contracts/orders'
import { latinDigits, trimInvisible, withoutZeroWidthSpaces } from '#shared/utils/text'
import { matchesSearch } from '~/types/admin-search'

// Text typed on a Khmer keyboard (D338): zero-width spaces, invisible names, Khmer digits.

const INVISIBLE = ['', ' ', '\u200B', '\uFEFF', '\u200B \u200C\u200D', '\u00A0\u2060', '\u3164', '\u2800', '\uFE0F']
const FAMILY = '👨\u200D👩\u200D👧'

describe('a name needs one visible character', () => {
  const guestName = placeOrderSchema.entries.guestName
  it.each([['a cafe\'s names', nameSchema()], ['a guest\'s name', guestName]])('%s', (_, schema) => {
    expect(v.parse(schema, '\u200B\uFEFF សុខា\u200Bចាន់ \u200B')).toBe('សុខា\u200Bចាន់')
    expect(v.parse(schema, FAMILY)).toBe(FAMILY)
  })

  it('without one a cafe\'s name is refused, and a guest gave none (D343)', () => {
    for (const name of INVISIBLE) {
      expect(v.safeParse(nameSchema(), name).success, JSON.stringify(name)).toBe(false)
      expect(v.safeParse(guestName, name), JSON.stringify(name)).toMatchObject({ success: true, output: undefined })
    }
  })

  it('keeps joiners inside and what an emoji ends with', () => {
    expect(trimInvisible(' ❤\uFE0F ')).toBe('❤\uFE0F')
    expect(trimInvisible('ក\u200Cខ\u200D')).toBe('ក\u200Cខ')
  })

  it('stays fast on a long run of invisible characters', () => {
    const started = performance.now()
    expect(trimInvisible(`a${'\u200B'.repeat(200_000)}b`)).toHaveLength(200_002)
    expect(performance.now() - started).toBeLessThan(2000)
  })
})

it('a search ignores zero-width spaces, never joiners', () => {
  expect(withoutZeroWidthSpaces('\uFEFFក\u200Bខ')).toBe('កខ')
  expect(withoutZeroWidthSpaces(`ក\u200C${FAMILY}`)).toBe(`ក\u200C${FAMILY}`)
  expect(matchesSearch('កាហ្វេ\u200Bទឹក', 'កាហ្វេទឹក')).toBe(true)
  expect(matchesSearch('កាហ្វេទឹក', 'កាហ្វេ\u200Bទឹក\uFEFF')).toBe(true)
  expect(matchesSearch('កាហ្វេ', 'តែ')).toBe(false)
})

it('Khmer digits are 0 to 9', () => {
  expect(latinDigits('០១២៣៤៥៦៧៨៩ 42 ក')).toBe('0123456789 42 ក')
})
