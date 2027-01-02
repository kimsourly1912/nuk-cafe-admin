import type { MenuImage } from '#shared/contracts/media'
import type { QuoteLine } from '#shared/contracts/orders'
import type { CartLine, ResolvedLine } from './cart'

/** One line of the customer's order as `OrderLine` shows it (D345), whoever priced it. */
export interface OrderLineView {
  name: string
  quantity: number
  image: MenuImage | null
  imageUrl: string | null
  /** "Large · Oat milk"; empty with nothing chosen. */
  detail: string
  /** In cents; `null` while it has no price. */
  totalMinor: number | null
  /** The price before, struck through: a promotion's, or the one the customer saw before it changed. */
  wasMinor: number | null
  promotion: string | null
  /** Why it can't be ordered. */
  problem: string | null
  /** There is something to choose. */
  canEdit: boolean
  note: string | null
}

const SOLD_OUT = 'Sold out'
const OFF_MENU = 'Not on the menu now'

/** Beside the menu: as the menu on screen prices it. */
export function menuLineView(line: ResolvedLine): OrderLineView {
  const was = line.regularUnitPriceMinor
  return {
    name: line.name,
    quantity: line.quantity,
    image: line.image,
    imageUrl: line.imageUrl,
    detail: line.detail,
    totalMinor: line.available ? line.unitPriceMinor * line.quantity : null,
    wasMinor: line.available && was !== null ? was * line.quantity : null,
    promotion: line.available ? line.promotion : null,
    problem: line.available ? null : line.addOnProblem ?? (line.soldOut ? SOLD_OUT : OFF_MENU),
    canEdit: line.hasChoices,
    note: line.note?.trim() || null,
  }
}

/** On Your order: as the server's quote prices it; only its name and quantity until that is there. */
export function quotedLineView(line: CartLine, quoted: QuoteLine | undefined, previousUnitPriceMinor?: number): OrderLineView {
  const unit = quoted?.unitPriceMinor ?? null
  const was = previousUnitPriceMinor ?? quoted?.regularUnitPriceMinor ?? null
  const problem = quoted?.problem ?? null
  return {
    name: quoted?.name ?? line.name,
    quantity: line.quantity,
    image: null,
    imageUrl: quoted?.imageUrl ?? null,
    detail: quoted?.detail ?? '',
    totalMinor: unit === null ? null : unit * line.quantity,
    wasMinor: unit === null || was === null ? null : was * line.quantity,
    promotion: quoted?.promotion ? `${quoted.promotion.label} · ${quoted.promotion.name}` : null,
    problem: problem && (problem.code === 'SOLD_OUT' ? SOLD_OUT : problem.code === 'ITEM_UNAVAILABLE' ? OFF_MENU : problem.message),
    // An answer from before D345 doesn't say: then Edit stays.
    canEdit: Boolean(quoted) && quoted?.choices !== false && problem?.code !== 'ITEM_UNAVAILABLE',
    note: line.note?.trim() || null,
  }
}
