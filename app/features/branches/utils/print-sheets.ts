/** Cards to an A4 page, and how they're laid out (D339). Lengths are millimetres on paper. */
export const CARDS_PER_PAGE = [1, 4, 6, 12] as const
export type CardsPerPage = typeof CARDS_PER_PAGE[number]
export const DEFAULT_CARDS_PER_PAGE: CardsPerPage = 6

interface SheetLayout {
  columns: number
  rows: number
  padding: number
  /** Text sizes: the card's title (a table's name), then the smaller lines. */
  title: number
  text: number
  logo: number
}

export const SHEET_LAYOUTS: Record<CardsPerPage, SheetLayout> = {
  1: { columns: 1, rows: 1, padding: 12, title: 24, text: 9, logo: 22 },
  4: { columns: 2, rows: 2, padding: 6, title: 12, text: 4.5, logo: 10 },
  6: { columns: 2, rows: 3, padding: 5, title: 10, text: 4, logo: 8 },
  12: { columns: 3, rows: 4, padding: 3.5, title: 7, text: 3, logo: 6 },
}

/** The cards of each page, in order. */
export function printSheets<T>(cards: readonly T[], perPage: CardsPerPage): T[][] {
  return Array.from({ length: Math.ceil(cards.length / perPage) }, (_, page) => cards.slice(page * perPage, (page + 1) * perPage))
}

/** How much smaller a long text is set: whole up to `length` characters, then down to `least`. */
export const shrinkFor = (text: string, length: number, least: number) => Math.max(least, Math.min(1, length / [...text].length))
