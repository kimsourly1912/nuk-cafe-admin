/** Cards to an A4 page, their looks, and how they're laid out (D339, D347). Lengths are millimetres on paper. */
export const CARDS_PER_PAGE = [1, 4, 6, 12] as const
export type CardsPerPage = typeof CARDS_PER_PAGE[number]

/** `color`: a brown band on top. `simple`: black on white only. `frame`: a brown frame, the name in a pill. */
export const PRINT_LOOKS = ['color', 'simple', 'frame'] as const
export type PrintLook = typeof PRINT_LOOKS[number]

interface SheetLayout {
  columns: number
  rows: number
  padding: number
  /** Text sizes: a table's name, then the smaller lines. */
  title: number
  text: number
}

export const SHEET_LAYOUTS: Record<CardsPerPage, SheetLayout> = {
  1: { columns: 1, rows: 1, padding: 14, title: 26, text: 9 },
  4: { columns: 2, rows: 2, padding: 7, title: 13, text: 5.4 },
  6: { columns: 2, rows: 3, padding: 5, title: 10.5, text: 4.6 },
  12: { columns: 3, rows: 4, padding: 3.6, title: 7.5, text: 3.3 },
}

/**
 * How big each look sets the two names: `scale` of the layout's size, whole up to `whole` characters
 * (what fits its line), then smaller down to `least` of it. Longer still, it wraps.
 */
const NAME_SIZES: Record<PrintLook, Record<'table' | 'cafe', { scale: number, whole: number, least: number }>> = {
  color: { table: { scale: 0.9, whole: 6, least: 0.36 }, cafe: { scale: 1, whole: 20, least: 0.6 } },
  simple: { table: { scale: 1, whole: 10, least: 0.45 }, cafe: { scale: 1, whole: 26, least: 0.6 } },
  frame: { table: { scale: 0.72, whole: 10, least: 0.5 }, cafe: { scale: 1, whole: 24, least: 0.55 } },
}

export function nameSize(name: string, options: { of: 'table' | 'cafe', look: PrintLook, perPage: CardsPerPage }): number {
  const { scale, whole, least } = NAME_SIZES[options.look][options.of]
  const layout = SHEET_LAYOUTS[options.perPage]
  return (options.of === 'table' ? layout.title : layout.text) * scale * shrinkFor(name, whole, least)
}

/** The cards of each page, in order. */
export function printSheets<T>(cards: readonly T[], perPage: CardsPerPage): T[][] {
  return Array.from({ length: Math.ceil(cards.length / perPage) }, (_, page) => cards.slice(page * perPage, (page + 1) * perPage))
}

/** How much smaller a long text is set: whole up to `length` characters, then down to `least`. */
export const shrinkFor = (text: string, length: number, least: number) => Math.max(least, Math.min(1, length / [...text].length))
