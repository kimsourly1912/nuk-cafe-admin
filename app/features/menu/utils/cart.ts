import type { MenuImage } from '#shared/contracts/media'
import { LINE_MAX_QUANTITY, LINE_NOTE_MAX, ORDER_MAX_LINES, ORDER_NOTE_MAX } from '#shared/contracts/order-values'
import type { PublicMenuItem } from '#shared/contracts/public-menu'
import { hasChoices, modifierChoiceProblem } from '#shared/utils/modifier-choice'

/**
 * The customer's order before checkout (D93): lines of one version with its add-ons, kept in this
 * browser only. Prices are never stored: a line is read against the current menu (`resolveCart`),
 * so a price change or a sold-out switch shows at once. Checkout (step 6.2) prices the order again
 * on the server; nothing here is authoritative.
 */

/** The most of one line an order may hold (checkout refuses more, D98). */
export const MAX_LINE_QUANTITY = LINE_MAX_QUANTITY

export interface CartLine {
  /** Stable while the order changes. Lines from before D345 with different notes may share a price key. */
  key: string
  itemId: string
  variationId: string
  /** In menu order. */
  modifierIds: string[]
  quantity: number
  /** The name when it was added, shown if the item has left the menu since. */
  name: string
  /** Only on a line kept from before the order's own note, until `joinLineNotes` moves it (D345). */
  note?: string | null
}

export const lineKey = (variationId: string, modifierIds: string[]) => `${variationId}:${[...modifierIds].sort().join(',')}`

const clamp = (quantity: number) => Math.min(MAX_LINE_QUANTITY, Math.max(0, Math.floor(quantity)))

type Choice = Pick<CartLine, 'variationId' | 'modifierIds' | 'note'>

export const priceKey = (line: Choice) => lineKey(line.variationId, line.modifierIds)

function matchingLine(lines: CartLine[], choice: Choice) {
  const key = priceKey(choice)
  return lines.find(line => priceKey(line) === key && (line.note?.trim() || '') === (choice.note?.trim() || ''))
}

/** Keep note text out of keys and preserve the active input when a sibling is removed in another tab. */
function freeKey(used: Set<string>, base: string, saved?: unknown): string {
  if (typeof saved === 'string' && saved.startsWith(`${base}#`) && /^\d+$/.test(saved.slice(base.length + 1)) && !used.has(saved)) return saved
  let key = base
  for (let i = 1; used.has(key); i++) key = `${base}#${i}`
  return key
}

/** A manual addition must fit in full. Order again separately reports any partial addition. */
export function remainingQuantity(lines: CartLine[], choice: Choice) {
  const existing = matchingLine(lines, choice)
  if (existing) return MAX_LINE_QUANTITY - existing.quantity
  return lines.length < ORDER_MAX_LINES ? MAX_LINE_QUANTITY : 0
}

/** The menu card only controls plain units, even after another line is removed. */
export function simpleLine(lines: CartLine[], variationId: string | undefined) {
  return lines.find(line => line.variationId === variationId && !line.modifierIds.length && !line.note?.trim())
}

/** Whether another line can be added (an order holds at most `ORDER_MAX_LINES`, D98). */
export const canAddLine = (lines: CartLine[], line: Choice) =>
  lines.length < ORDER_MAX_LINES || Boolean(matchingLine(lines, line))

/** Adds a line, or more of the same choice to its line; a new line past the limit is ignored. */
export function addLine(lines: CartLine[], line: Omit<CartLine, 'key'>): CartLine[] {
  const existing = matchingLine(lines, line)
  if (existing) return setLineQuantity(lines, existing.key, existing.quantity + line.quantity)
  if (lines.length >= ORDER_MAX_LINES) return lines
  const key = freeKey(new Set(lines.map(l => l.key)), priceKey(line))
  const quantity = clamp(line.quantity)
  return quantity ? [...lines, { ...line, key, quantity }] : lines
}

/** A new quantity for a line; 0 removes it. */
export function setLineQuantity(lines: CartLine[], key: string, quantity: number): CartLine[] {
  const next = clamp(quantity)
  return next ? lines.map(l => (l.key === key ? { ...l, quantity: next } : l)) : lines.filter(l => l.key !== key)
}

/**
 * A line with other choices or another quantity (D343): it keeps its place. When it
 * becomes the same as another line, that line's units join it here. A joined line never holds more
 * than `MAX_LINE_QUANTITY`: then nothing changes (the choices sheet doesn't let it come to that).
 */
export function editLine(lines: CartLine[], key: string, change: Pick<CartLine, 'variationId' | 'modifierIds' | 'quantity' | 'name'>): CartLine[] {
  const line = lines.find(l => l.key === key)
  const quantity = clamp(change.quantity)
  if (!line || !quantity) return lines
  const edited = { ...line, ...change, quantity }
  const others = lines.filter(l => l !== line)
  const same = matchingLine(others, edited)
  if (same && same.quantity + quantity > MAX_LINE_QUANTITY) return lines
  const rest = others.filter(l => l !== same)
  const next = {
    ...edited,
    key: freeKey(new Set(rest.map(l => l.key)), priceKey(edited), line.key),
    quantity: quantity + (same?.quantity ?? 0),
  }
  return lines.filter(l => l !== same).map(l => (l === line ? next : l))
}

/**
 * Undo of a removed line: back in its place with its key. The same choice added again since
 * takes its units instead; an order filled since stays as it is.
 */
export function restoreLine(lines: CartLine[], line: CartLine, index: number): CartLine[] {
  if (matchingLine(lines, line) || lines.length >= ORDER_MAX_LINES) return addLine(lines, line)
  const key = freeKey(new Set(lines.map(l => l.key)), priceKey(line), line.key)
  return [...lines.slice(0, index), { ...line, key }, ...lines.slice(index)]
}

// --- The order's one note (D345) ---

/** At most `ORDER_NOTE_MAX` characters, never cut inside an emoji. */
export function clipNote(note: string): string {
  let clipped = ''
  for (const character of note) {
    if (clipped.length + character.length > ORDER_NOTE_MAX) break
    clipped += character
  }
  return clipped
}

/** Notes one under another, each once, cut at the limit. */
function joinNotes(notes: (string | null | undefined)[]): string {
  const kept = new Set(notes.map(note => note?.trim()).filter(note => note !== undefined && note !== ''))
  return clipNote([...kept].join('\n')).trim()
}

/**
 * An order kept from before D345: its lines' notes move into the order's ("Latte: less ice"), and lines
 * that differed only by their note become one. Two that together pass `MAX_LINE_QUANTITY` stay apart:
 * no unit is ever lost. Without line notes nothing changes.
 */
export function joinLineNotes(lines: CartLine[], note: string): { lines: CartLine[], note: string } {
  if (!lines.some(line => line.note?.trim())) return { lines, note }
  const joined: CartLine[] = []
  for (const line of lines) {
    const plain = { ...line, note: null }
    const index = joined.findIndex(other => priceKey(other) === priceKey(line) && other.quantity + line.quantity <= MAX_LINE_QUANTITY)
    const same = joined[index]
    if (same) joined[index] = { ...same, quantity: same.quantity + line.quantity }
    else joined.push(plain)
  }
  return { lines: joined, note: joinNotes([note, ...lines.map(line => (line.note?.trim() ? `${line.name}: ${line.note.trim()}` : null))]) }
}

/** How many of an item are in the order, over all its lines. */
export const quantityOfItem = (lines: CartLine[], itemId: string) =>
  lines.filter(l => l.itemId === itemId).reduce((sum, l) => sum + l.quantity, 0)

/** What "Clear all" asks about. */
export const clearText = (count: number) =>
  count === 1 ? 'The item will be removed from your order.' : `All ${count} items will be removed from your order.`

export interface ResolvedLine extends CartLine {
  /** "Large, Iced · Oat milk, Extra shot"; empty for an item with nothing chosen. */
  detail: string
  unitPriceMinor: number
  /** The unit price before a promotion (M1, D163); `null` without one. */
  regularUnitPriceMinor: number | null
  imageUrl: string | null
  /** The photo's files and placeholder (D158). */
  image: MenuImage | null
  /** Still on the menu, its version not sold out, its add-ons still valid. */
  available: boolean
  addOnProblem?: string
  /** The version is switched off for now. */
  soldOut: boolean
  /** The promotion that lowered its price (M1, D163). */
  promotion: string | null
  /** The item has something to choose, so the line can be edited. */
  hasChoices: boolean
}

export interface ResolvedCart {
  lines: ResolvedLine[]
  /** Units of the available lines. */
  count: number
  /** Of the available lines, in cents. */
  subtotalMinor: number
  /** What promotions take off the available lines (already out of the subtotal). */
  savingsMinor: number
}

/** The lines as the current menu prices and names them; unavailable ones don't count. */
export function resolveCart(lines: CartLine[], items: PublicMenuItem[]): ResolvedCart {
  const byId = new Map(items.map(item => [item.id, item]))
  const resolved = lines.map((line): ResolvedLine => {
    const item = byId.get(line.itemId)
    const version = item?.variations.find(v => v.id === line.variationId)
    const offered = new Map(item?.modifierGroups.flatMap(g => g.modifiers).map(m => [m.id, m]) ?? [])
    const modifiers = line.modifierIds.map(id => offered.get(id))
    if (!item || !version) {
      return { ...line, detail: '', unitPriceMinor: 0, regularUnitPriceMinor: null, imageUrl: null, image: null, available: false, soldOut: false, promotion: null, hasChoices: item ? hasChoices(item) : false }
    }
    const problem = modifierChoiceProblem(item, line.modifierIds)
    const chosen = modifiers.filter(m => m !== undefined)
    const addOnsMinor = chosen.reduce((sum, m) => sum + m.priceDeltaMinor, 0)
    return {
      ...line,
      name: item.name,
      detail: [version.label, chosen.map(m => m.name).join(', ')].filter(Boolean).join(' · '),
      unitPriceMinor: version.priceMinor + addOnsMinor,
      regularUnitPriceMinor: version.regularPriceMinor === null ? null : version.regularPriceMinor + addOnsMinor,
      imageUrl: item.imageUrl,
      image: item.image,
      available: !version.soldOut && !problem,
      addOnProblem: problem?.message,
      soldOut: version.soldOut,
      promotion: version.promotion ? `${version.promotion.label} · ${version.promotion.name}` : null,
      hasChoices: hasChoices(item),
    }
  })
  const counted = resolved.filter(line => line.available)
  return {
    lines: resolved,
    count: counted.reduce((sum, line) => sum + line.quantity, 0),
    subtotalMinor: counted.reduce((sum, line) => sum + line.quantity * line.unitPriceMinor, 0),
    savingsMinor: counted.reduce((sum, line) => sum + (line.regularUnitPriceMinor === null ? 0 : line.quantity * (line.regularUnitPriceMinor - line.unitPriceMinor)), 0),
  }
}

/** Lines read back from storage: anything malformed is dropped rather than trusted. */
export function parseLines(value: unknown): CartLine[] {
  if (!Array.isArray(value)) return []
  const used = new Set<string>()
  return value.flatMap((raw): CartLine[] => {
    if (!raw || typeof raw !== 'object') return []
    const { itemId, variationId, modifierIds, quantity, name, note } = raw as Record<string, unknown>
    if (typeof itemId !== 'string' || typeof variationId !== 'string' || typeof name !== 'string') return []
    if (!Array.isArray(modifierIds) || !modifierIds.every(id => typeof id === 'string')) return []
    const count = typeof quantity === 'number' ? clamp(quantity) : 0
    if (!count) return []
    const kept = typeof note === 'string' && note.trim() ? note.slice(0, LINE_NOTE_MAX) : null
    const key = freeKey(used, lineKey(variationId, modifierIds), 'key' in raw ? raw.key : undefined)
    used.add(key)
    return [{ key, itemId, variationId, modifierIds, quantity: count, name, note: kept }]
  })
}

/** A line of an earlier order, as Order again reads it (step 6.5b, D114). */
export interface PastLine {
  itemId: string
  variationId: string
  modifierIds: string[]
  quantity: number
  /** The name it was sold under, for "… isn't available now". */
  name: string
}

/**
 * Order again keeps the available versions whose saved add-ons still meet the menu's rules.
 * No note is copied (D345); add-ons follow the current menu order.
 */
export function reorderLines(lines: PastLine[], items: PublicMenuItem[]): { lines: Omit<CartLine, 'key'>[], skipped: string[], needsAddOnChoices: string[] } {
  const byId = new Map(items.map(item => [item.id, item]))
  const kept: Omit<CartLine, 'key'>[] = []
  const skipped = new Set<string>()
  const needsAddOnChoices = new Set<string>()
  for (const line of lines) {
    const item = byId.get(line.itemId)
    const version = item?.variations.find(v => v.id === line.variationId)
    if (!item || !version || version.soldOut) {
      skipped.add(line.name)
      continue
    }
    const problem = modifierChoiceProblem(item, line.modifierIds)
    if (problem) {
      if (problem.code === 'CHOICE_INVALID') needsAddOnChoices.add(line.name)
      else skipped.add(line.name)
      continue
    }
    const offered = item.modifierGroups.flatMap(group => group.modifiers.map(modifier => modifier.id))
    kept.push({
      itemId: item.id,
      variationId: version.id,
      modifierIds: offered.filter(id => line.modifierIds.includes(id)),
      quantity: line.quantity,
      name: item.name,
    })
  }
  return { lines: kept, skipped: [...skipped], needsAddOnChoices: [...needsAddOnChoices] }
}

/**
 * Every order kept in this browser: a visitor's (signed out or a guest) by branch id, an account's by
 * `<user id>/<branch id>`, so a sign-in that ends hides its order from the next person by itself.
 */
export type StoredCarts = Record<string, CartLine[]>

export const cartKey = (branchId: string, userId: string | null) => (userId ? `${userId}/${branchId}` : branchId)

const isVisitorKey = (key: string) => !key.includes('/')

/** Whether an account's order for this branch waits here for its next sign-in. */
export const hasAccountCart = (carts: StoredCarts, branchId: string) =>
  Object.entries(carts).some(([key, lines]) => key.endsWith(`/${branchId}`) && lines.length > 0)

/**
 * The visitor signed in: their orders join the ones the account left here, within an order's limits.
 * The same input gives the same result, so two tabs doing it at once add nothing twice.
 */
export function adoptCarts(carts: StoredCarts, userId: string): StoredCarts {
  const visitor = Object.entries(carts).filter(([key]) => isVisitorKey(key))
  if (!visitor.length) return carts
  const next = Object.fromEntries(Object.entries(carts).filter(([key]) => !isVisitorKey(key)))
  for (const [branchId, lines] of visitor) {
    const key = cartKey(branchId, userId)
    next[key] = next[key]?.length ? lines.reduce((merged, { key: _key, ...line }) => addLine(merged, line), next[key]) : lines
  }
  return next
}

/** Each kept order's note, by the same keys as `StoredCarts`; kept apart so an older tab still reads the lines. */
export type StoredNotes = Record<string, string>

/** As `adoptCarts`, for the notes: the visitor's joins the one the account left here. */
export function adoptNotes(notes: StoredNotes, userId: string): StoredNotes {
  const visitor = Object.entries(notes).filter(([key]) => isVisitorKey(key))
  if (!visitor.length) return notes
  const next = Object.fromEntries(Object.entries(notes).filter(([key]) => !isVisitorKey(key)))
  for (const [branchId, note] of visitor) {
    const key = cartKey(branchId, userId)
    next[key] = joinNotes([next[key], note])
  }
  return next
}

/** The branch an order kept in this browser is at. */
export const branchOfCart = (key: string) => key.slice(key.indexOf('/') + 1)
