/**
 * The stamp card's pure rules (D348): which drinks count, what a free drink takes off, and how many
 * stamps an order will give. Money is whole cents.
 */

/** The card as an order is priced with it. */
export interface StampProgram {
  goal: number
  maxValueMinor: number
  /** A main category covers its sub-categories. */
  categoryIds: ReadonlySet<string>
}

/** One priced line of an order: its item's category and that category's parent, if it has one. */
export interface StampLine {
  categoryIds: readonly string[]
  /** Add-ons included, after its promotion. */
  unitPriceMinor: number
  quantity: number
}

const chosen = (program: StampProgram, lines: readonly StampLine[]) =>
  lines.filter(line => line.categoryIds.some(id => program.categoryIds.has(id)))

/**
 * What a free drink takes off: the price of one unit of the dearest chosen drink, up to the card's
 * value. `null` when the order has no chosen drink that costs anything.
 */
export function freeDrinkOff(program: StampProgram, lines: readonly StampLine[]): number | null {
  const dearest = Math.max(0, ...chosen(program, lines).map(line => line.unitPriceMinor))
  return dearest ? Math.min(dearest, program.maxValueMinor) : null
}

/** One stamp for each unit of a chosen drink, but the free one. */
export function stampsOf(program: StampProgram, lines: readonly StampLine[], usesFreeDrink: boolean): number {
  const units = chosen(program, lines).reduce((sum, line) => sum + line.quantity, 0)
  return units - (usesFreeDrink ? 1 : 0)
}
