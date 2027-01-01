import { describe, expect, it } from 'vitest'
import { MAX_BRANCH_TABLES } from '#shared/contracts/branches'
import { CARDS_PER_PAGE, DEFAULT_CARDS_PER_PAGE, printSheets, SHEET_LAYOUTS, shrinkFor } from '../utils/print-sheets'

const cards = (count: number) => Array.from({ length: count }, (_, i) => i + 1)

describe('pages of QR cards (D339)', () => {
  it('fills each page in order, and the last with the rest', () => {
    expect(printSheets(cards(8), 6)).toEqual([[1, 2, 3, 4, 5, 6], [7, 8]])
    expect(printSheets(cards(6), 6)).toHaveLength(1)
    expect(printSheets([], 6)).toEqual([])
    expect(printSheets(cards(3), 1)).toEqual([[1], [2], [3]])
  })

  it('prints every table of the fullest branch once', () => {
    for (const perPage of CARDS_PER_PAGE) {
      const sheets = printSheets(cards(MAX_BRANCH_TABLES), perPage)
      expect(sheets).toHaveLength(Math.ceil(MAX_BRANCH_TABLES / perPage))
      expect(sheets.flat()).toEqual(cards(MAX_BRANCH_TABLES))
    }
  })

  it('starts at 6, two across and three down, and every choice fills its grid', () => {
    expect(DEFAULT_CARDS_PER_PAGE).toBe(6)
    expect(SHEET_LAYOUTS[6]).toMatchObject({ columns: 2, rows: 3 })
    for (const perPage of CARDS_PER_PAGE) expect(SHEET_LAYOUTS[perPage].columns * SHEET_LAYOUTS[perPage].rows).toBe(perPage)
  })

  it('sets long texts smaller, to a limit', () => {
    expect(shrinkFor('T1', 13, 0.45)).toBe(1)
    expect(shrinkFor('x'.repeat(20), 13, 0.45)).toBe(0.65)
    expect(shrinkFor('x'.repeat(80), 13, 0.45)).toBe(0.45)
  })
})
