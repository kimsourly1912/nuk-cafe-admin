import type { CheckoutQuote, OrderLineInput, QuoteLine, QuoteLineProblem } from '#shared/contracts/orders'
import { LAST_ORDERS_MINUTES, QUOTE_TTL_MINUTES, savingsOf } from '#shared/contracts/orders'
import { BRANCH_LOCKED } from '#shared/contracts/plans'
import type { PublicMenu, PublicMenuItem } from '#shared/contracts/public-menu'
import { hasChoices, modifierChoiceProblem } from '#shared/utils/modifier-choice'
import { localTime } from '#server/utils/weekly-windows'
import { freeDrinkOff } from '#server/features/stamps'
import type { StampLine, StampProgram } from '#server/features/stamps'

/**
 * Pricing (step 6.1, D98), pure: the lines read against the menu the branch sells now. The menu
 * already applies availability rules, active versions and add-ons, their prices on the item, and
 * the branch's sold-out switches (D65, D93); here each line is checked against it and priced.
 * Money is whole cents throughout; menu prices are final (no tax or service charge, D45).
 */

const MINUTE = 60_000

export const menuItems = (menu: PublicMenu): PublicMenuItem[] =>
  menu.categories.flatMap(category => [...category.items, ...category.categories.flatMap(sub => sub.items)])

/** One line against the menu: priced, or with the first problem found. */
export function quoteLine(items: ReadonlyMap<string, PublicMenuItem>, line: OrderLineInput): QuoteLine {
  const base = { itemId: line.itemId, variationId: line.variationId, modifierIds: line.modifierIds, quantity: line.quantity, note: line.note }
  const unpriced = (problem: QuoteLineProblem, item?: PublicMenuItem, detail = '', modifiers: QuoteLine['modifiers'] = []): QuoteLine =>
    ({ ...base, name: item?.name ?? null, detail, modifiers, imageUrl: item?.imageUrl ?? null, unitPriceMinor: null, regularUnitPriceMinor: null, promotion: null, totalMinor: null, problem, choices: item ? hasChoices(item) : false })

  const item = items.get(line.itemId)
  if (!item) return unpriced({ code: 'ITEM_UNAVAILABLE', message: 'This item isn\'t on the menu right now.' })
  const version = item.variations.find(v => v.id === line.variationId)
  if (!version) return unpriced({ code: 'VERSION_UNAVAILABLE', message: 'The version you chose is no longer available.' }, item)

  const addOns = new Map(item.modifierGroups.flatMap(group => group.modifiers).map(m => [m.id, m]))
  // In menu order, whatever order they were sent in.
  const chosen = [...addOns.values()].filter(m => line.modifierIds.includes(m.id)).map(m => ({ id: m.id, name: m.name, priceDeltaMinor: m.priceDeltaMinor }))
  const detail = [version.label, chosen.map(m => m.name).join(', ')].filter(Boolean).join(' · ')
  const problem = modifierChoiceProblem(item, line.modifierIds)
  if (problem) return unpriced(problem, item, detail, chosen)
  if (version.soldOut) return unpriced({ code: 'SOLD_OUT', message: 'Sold out.' }, item, detail, chosen)

  // The version's price is after its promotion, if any (M1, D163); add-ons keep their price.
  const addOnsMinor = chosen.reduce((sum, m) => sum + m.priceDeltaMinor, 0)
  const unitPriceMinor = version.priceMinor + addOnsMinor
  const regularUnitPriceMinor = version.regularPriceMinor === null ? null : version.regularPriceMinor + addOnsMinor
  return { ...base, name: item.name, detail, modifiers: chosen, imageUrl: item.imageUrl, unitPriceMinor, regularUnitPriceMinor, promotion: version.promotion, totalMinor: unitPriceMinor * line.quantity, problem: null, choices: hasChoices(item) }
}

/** "3:30 PM" on the branch's clock, for the pause message. */
function clockAt(iso: string, timeZone: string): string {
  const { minute } = localTime(new Date(iso), timeZone)
  return `${Math.floor(minute / 60) % 12 || 12}:${String(minute % 60).padStart(2, '0')} ${minute < 720 ? 'AM' : 'PM'}`
}

/** Why the branch takes no order at all now, online or at the counter: over the cafe's plan (D328; the customer isn't told that), or closed. */
function branchProblems(branch: PublicMenu['branch']): CheckoutQuote['problems'] {
  if (branch.onlineOrdersOff) return [{ code: BRANCH_LOCKED, message: `${branch.name} isn't taking online orders.` }]
  if (!branch.openNow) return [{ code: 'BRANCH_CLOSED', message: `${branch.name} is closed now.` }]
  return []
}

/**
 * Why the branch takes no online order now: none at all (`branchProblems`), paused by the counter
 * (D199), or closing within `LAST_ORDERS_MINUTES` (Q40: the counter can't take payment after closing).
 */
export function orderProblems(branch: PublicMenu['branch']): CheckoutQuote['problems'] {
  const closed = branchProblems(branch)
  if (closed.length) return closed
  if (branch.pausedUntil) {
    if (branch.pausedThroughCutoff) {
      return [{ code: 'ORDERING_PAUSED', message: `${branch.name} has stopped taking online orders until the next opening.` }]
    }
    return [{ code: 'ORDERING_PAUSED', message: `${branch.name} isn't taking online orders right now. Back at ${clockAt(branch.pausedUntil, branch.timezone)}.` }]
  }
  if (branch.closesInMinutes !== null && branch.closesInMinutes <= LAST_ORDERS_MINUTES) {
    return [{ code: 'LAST_ORDERS_PASSED', message: `Online orders close ${LAST_ORDERS_MINUTES} minutes before ${branch.name} closes.` }]
  }
  return []
}

/** Where an order is made: by its customer online, or by staff at the counter (D340). */
export type OrderChannel = 'online' | 'counter'

/**
 * The quote for `lines` against `menu` (the branch's menu at `menu.at`). A pause and last orders stop
 * online orders only: the counter's are refused by a closed or locked branch alone (D340).
 */
export function quoteOrder(menu: PublicMenu, lines: OrderLineInput[], channel: OrderChannel = 'online'): CheckoutQuote {
  const items = new Map(menuItems(menu).map(item => [item.id, item]))
  const quoted = lines.map(line => quoteLine(items, line))
  const subtotalMinor = quoted.reduce((sum, line) => sum + (line.totalMinor ?? 0), 0)
  const problems = channel === 'counter' ? branchProblems(menu.branch) : orderProblems(menu.branch)
  return {
    branch: menu.branch,
    currency: menu.currency,
    at: menu.at,
    expiresAt: new Date(Date.parse(menu.at) + QUOTE_TTL_MINUTES * MINUTE).toISOString(),
    lines: quoted,
    subtotalMinor,
    totalMinor: subtotalMinor,
    savingsMinor: savingsOf(quoted),
    problems,
    orderable: !problems.length && quoted.every(line => !line.problem),
  }
}

/** The quote's lines that can be ordered, as the stamp card counts them: with their item's category and its parent. */
export function stampLines(menu: PublicMenu, lines: CheckoutQuote['lines']): StampLine[] {
  const categoriesOf = new Map<string, readonly string[]>(menu.categories.flatMap(top => [
    ...top.items.map(item => [item.id, [top.id]] as [string, string[]]),
    ...top.categories.flatMap(sub => sub.items.map(item => [item.id, [sub.id, top.id]] as [string, string[]])),
  ]))
  return lines.flatMap(({ itemId, unitPriceMinor, quantity }) => unitPriceMinor === null ? [] : [{ categoryIds: categoriesOf.get(itemId) ?? [], unitPriceMinor, quantity }])
}

/** The quote with what a free drink takes off (D348), out of the total when it's `used`. */
export function withFreeDrink(quote: CheckoutQuote, menu: PublicMenu, program: StampProgram | null, used: boolean): CheckoutQuote {
  const amountMinor = program && freeDrinkOff(program, stampLines(menu, quote.lines))
  if (!amountMinor) return { ...quote, freeDrink: null }
  return { ...quote, freeDrink: { amountMinor, used }, totalMinor: quote.subtotalMinor - (used ? amountMinor : 0) }
}
