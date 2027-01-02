import { describe, expect, it } from 'vitest'
import { MAX_BRANCH_TABLES } from '#shared/contracts/branches'
import { readPrintChoices } from '../composables/usePrintChoices'
import { CARDS_PER_PAGE, printSheets, SHEET_LAYOUTS, shrinkFor } from '../utils/print-sheets'
import { chosenTablesText, groupByArea } from '../utils/print-tables'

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

  it('6 is two across and three down, and every choice fills its grid', () => {
    expect(SHEET_LAYOUTS[6]).toMatchObject({ columns: 2, rows: 3 })
    for (const perPage of CARDS_PER_PAGE) expect(SHEET_LAYOUTS[perPage].columns * SHEET_LAYOUTS[perPage].rows).toBe(perPage)
  })

  it('sets long texts smaller, to a limit', () => {
    expect(shrinkFor('T1', 13, 0.45)).toBe(1)
    expect(shrinkFor('x'.repeat(20), 13, 0.45)).toBe(0.65)
    expect(shrinkFor('x'.repeat(80), 13, 0.45)).toBe(0.45)
  })
})

describe('what the device remembers (D347)', () => {
  const FIRST = { look: 'color', khmer: true, tablesPerPage: 6, menuPerPage: 1 }

  it.each(['', '{', 'null', '[]', '"color"', '{}'])('starts from the first choices when %j is saved', (saved) => {
    expect(readPrintChoices(saved)).toEqual(FIRST)
  })

  it('replaces only a value it doesn\'t know', () => {
    expect(readPrintChoices('{"look":"frame","khmer":false,"tablesPerPage":5,"menuPerPage":12,"old":1}')).toEqual({ look: 'frame', khmer: false, tablesPerPage: 6, menuPerPage: 12 })
  })
})

describe('tables to choose from (D347)', () => {
  const table = (label: string, area: string | null = null) => ({ id: label, label, area })

  it('groups by area in the list\'s order, tables without one last', () => {
    const groups = groupByArea([table('1'), table('2', 'Patio'), table('3', 'Bar'), table('4', 'Patio')])
    expect(groups.map(group => [group.title, group.tables.map(({ label }) => label)])).toEqual([['Patio', ['2', '4']], ['Bar', ['3']], ['Other tables', ['1']]])
  })

  it('has no title when no table has an area, and keeps an area named like the last group apart', () => {
    expect(groupByArea([table('1'), table('2')]).map(group => group.title)).toEqual([null])
    expect(new Set(groupByArea([table('1'), table('2', 'Other tables')]).map(group => group.key)).size).toBe(2)
    expect(groupByArea([])).toEqual([])
  })

  it('says the choice in a few words', () => {
    const list = ['T01', 'T02', 'T03', 'T04', 'T05', 'T06'].map(label => table(label))
    expect(chosenTablesText(list, 8)).toBe('T01, T02 and 4 more')
    expect(chosenTablesText(list.slice(0, 2), 8)).toBe('T01, T02')
    expect(chosenTablesText(list, 6)).toBe('All tables')
    expect(chosenTablesText([], 6)).toBe('None chosen')
  })
})
