import type { MenuThing, PaperCategory } from '#shared/contracts/menu-designs'
import { menuBlock, round } from './design'

/**
 * Fits the cafe's menu into a template's space (D345): the biggest text at which all of it fits,
 * never below the smallest readable letters. Pure: how tall a block is drawn comes from `measure`
 * (`utils/measure.ts` asks the browser; the tests count).
 */

/** A block as drawn, in percents of the page's width: its title's height, then its lines (an item each, or a row of pictures). */
export interface Measured {
  head: number
  lines: { itemIds: string[], height: number }[]
  /** Too narrow for its text: a word is broken over two lines, or names have a few letters a line. */
  cramped?: boolean
}
export type MeasureBlocks = (blocks: readonly Omit<MenuThing, 'id'>[]) => Measured[]

export interface FlowSpace {
  columns: readonly { x: number, w: number }[]
  top: number
  bottom: number
  /** The largest text, side by side in the columns. */
  maxFont: number
  minFont: number
  /** A short menu may take one column as wide as all of them (not across a fold). */
  mayJoin: boolean
}

type Block = Omit<MenuThing, 'id'>
interface Part { block: Block, measured: Measured }
interface Filled { columns: Part[][], fontSize: number, all: boolean }

/** The largest text when a short menu has the whole width. */
const JOINED_FONT = 3
/** Room between two blocks, in text sizes: at least, and at most when there is room to spare. */
const GAP = { least: 1.3, most: 4 }
/** How much larger the text must get before a category is cut over two columns. */
const WORTH_CUTTING = 1.1
/** Pictures: the text a page with big pictures should still reach. */
const COMFORTABLE = 1.25
const MOST_PICTURE_COLUMNS = 8

const heightOf = (measured: Measured) => measured.lines.reduce((sum, line) => sum + line.height, measured.head)
const stacked = (parts: readonly Part[], gap: number) => parts.reduce((sum, part) => sum + heightOf(part.measured) + gap, parts.length ? -gap : 0)

interface Attempt { categories: readonly PaperCategory[], space: FlowSpace, style: Partial<MenuThing>, measure: MeasureBlocks }

function partsAt(options: Attempt, fontSize: number): Part[] {
  const blocks = options.categories.map(category => menuBlock(category.id, category.items.map(item => item.id), { ...options.style, fontSize, w: options.space.columns[0]!.w }))
  const measured = options.measure(blocks)
  return blocks.map((block, i) => ({ block, measured: measured[i]! }))
}

/** Every category whole, in order, the columns as even as they can be. `null`: too tall. */
function wholeCategories(parts: Part[], space: FlowSpace, gap: number): Part[][] | null {
  let best: { columns: Part[][], height: number } | null = null
  const cuts = space.columns.length > 1 ? parts.map((_, i) => i + 1) : [parts.length]
  for (const cut of cuts) {
    const columns = [parts.slice(0, cut), parts.slice(cut)]
    const height = Math.max(stacked(columns[0]!, gap), stacked(columns[1]!, gap))
    if (!best || height < best.height) best = { columns, height }
  }
  return best && best.height <= space.bottom - space.top ? best.columns : null
}

/** Fills column after column up to `limit`, cutting a category where a column ends. What doesn't fit stays out. */
function cutCategories(parts: readonly Part[], count: number, limit: number, gap: number): { columns: Part[][], all: boolean } {
  const columns: Part[][] = [[]]
  for (const { block, measured } of parts) {
    let from = 0
    while (from < measured.lines.length) {
      const column = columns.at(-1)!
      let room = limit - stacked(column, gap) - (column.length ? gap : 0) - measured.head
      let to = from
      while (to < measured.lines.length && measured.lines[to]!.height <= room + 1e-6) room -= measured.lines[to++]!.height
      // A title never stands alone above one line of many, except where nothing else is.
      const enough = Math.min(column.length ? 2 : 1, measured.lines.length - from)
      if (to - from >= enough) {
        const lines = measured.lines.slice(from, to)
        column.push({ block: { ...block, itemIds: lines.flatMap(line => line.itemIds) }, measured: { ...measured, lines } })
        from = to
        if (from === measured.lines.length) break
      }
      else if (!column.length) return { columns, all: false }
      if (columns.length === count) return { columns, all: false }
      columns.push([])
    }
  }
  return { columns, all: true }
}

/** Cut where needed, at the lowest height that still holds everything, so the columns end together. */
function evenlyCut(parts: readonly Part[], space: FlowSpace, gap: number): Part[][] | null {
  let high = space.bottom - space.top
  let best = cutCategories(parts, space.columns.length, high, gap)
  if (!best.all) return null
  let low = high / 2
  for (let step = 0; step < 8; step++) {
    const middle = (low + high) / 2
    const next = cutCategories(parts, space.columns.length, middle, gap)
    if (next.all) {
      best = next
      high = middle
    }
    else low = middle
  }
  return best.columns
}

/** The largest text from `min` to `max` at which `fill` succeeds. */
function largest(min: number, max: number, fill: (fontSize: number) => Part[][] | null): Filled | null {
  const at = (fontSize: number): Filled | null => {
    const columns = fill(fontSize)
    // At the smallest text there is no better choice.
    if (!columns || (fontSize > min && columns.flat().some(part => part.measured.cramped))) return null
    return { columns, fontSize, all: true }
  }
  const atMost = at(max)
  if (atMost) return atMost
  let best = at(min)
  if (!best) return null
  let low = min
  let high = max
  for (let step = 0; step < 8; step++) {
    const middle = round((low + high) / 2)
    const next = at(middle)
    if (next) {
      best = next
      low = middle
    }
    else high = middle
  }
  return best
}

function joined(space: FlowSpace): FlowSpace {
  const first = space.columns[0]!
  const last = space.columns.at(-1)!
  return { ...space, columns: [{ x: first.x, w: last.x + last.w - first.x }], maxFont: Math.max(space.maxFont, JOINED_FONT) }
}

function fitList(options: Attempt): { filled: Filled, space: FlowSpace } | null {
  const { space } = options
  const whole = largest(space.minFont, space.maxFont, size => wholeCategories(partsAt(options, size), space, size * GAP.least))
  if (whole && whole.fontSize === space.maxFont && space.columns.length > 1 && space.mayJoin) {
    const wide = joined(space)
    const one = largest(space.minFont, wide.maxFont, size => wholeCategories(partsAt({ ...options, space: wide }, size), wide, size * GAP.least))
    if (one && one.fontSize >= whole.fontSize) return { filled: one, space: wide }
  }
  if (whole?.fontSize === space.maxFont || space.columns.length === 1) return whole && { filled: whole, space }
  const cut = largest(space.minFont, space.maxFont, size => evenlyCut(partsAt(options, size), space, size * GAP.least))
  const better = cut && (!whole || cut.fontSize > whole.fontSize * WORTH_CUTTING) ? cut : whole
  return better && { filled: better, space }
}

/** As few pictures across as leaves comfortable text; otherwise whichever leaves the largest. */
function fitPictures(options: Attempt): { filled: Filled, space: FlowSpace } | null {
  const { space, categories } = options
  const longest = Math.max(...categories.map(category => category.items.length))
  let best: Filled | null = null
  for (let columns = Math.min(Math.max(longest, 2), 3); columns <= MOST_PICTURE_COLUMNS; columns++) {
    const attempt = { ...options, style: { ...options.style, columns } }
    const filled = largest(space.minFont, space.maxFont, size => wholeCategories(partsAt(attempt, size), space, size * GAP.least))
    if (filled && filled.fontSize >= space.minFont * COMFORTABLE) return { filled, space }
    if (filled && (!best || filled.fontSize > best.fontSize)) best = filled
    // More columns than the longest category has items changes nothing.
    if (columns >= longest) break
  }
  return best && { filled: best, space }
}

/**
 * The menu as blocks in the template's space. With photos when they fit; at the smallest text, the
 * photos go first and then the last items (`leftOut` says how many).
 */
export function fitMenu(options: Attempt): { blocks: Block[], leftOut: number } {
  const categories = options.categories.filter(category => category.items.length)
  if (!categories.length) return { blocks: [], leftOut: 0 }
  const attempt = { ...options, categories }
  const plain = { ...attempt, style: { ...options.style, showPhotos: false } }
  const fit = options.style.layout === 'pictures' ? fitPictures : fitList
  const fitted = fit(attempt) ?? (options.style.showPhotos === false ? null : fit(plain))
  if (fitted) return { blocks: placed(fitted.filled, fitted.space, options.measure), leftOut: 0 }

  const { space } = options
  const smallest = { ...plain, style: { ...plain.style, ...(options.style.layout === 'pictures' && { columns: 4 }) } }
  const { columns } = cutCategories(partsAt(smallest, space.minFont), space.columns.length, space.bottom - space.top, space.minFont * GAP.least)
  const blocks = placed({ columns, fontSize: space.minFont, all: false }, space, options.measure)
  const total = categories.reduce((sum, category) => sum + category.items.length, 0)
  return { blocks, leftOut: total - blocks.reduce((sum, block) => sum + block.itemIds.length, 0) }
}

/** Each column's blocks from its top, the room left over shared between them. */
function placed(filled: Filled, space: FlowSpace, measure: MeasureBlocks): Block[] {
  const categories = new Set(filled.columns.flat().map(part => part.block.categoryId))
  const first = filled.columns[0]?.[0]
  return filled.columns.flatMap((parts, i) => {
    const column = space.columns[i]!
    // One category over both columns: its title once, and the second column's lines beside the first's.
    if (i && categories.size === 1 && parts[0] && first) {
      const block = { ...parts[0].block, showTitle: false }
      return [{ ...block, x: column.x, w: column.w, y: round(space.top + first.measured.head - measure([block])[0]!.head) }]
    }
    const spare = space.bottom - space.top - stacked(parts, 0)
    const gap = parts.length > 1 ? Math.min(spare / (parts.length - 1), filled.fontSize * GAP.most) : 0
    let y = space.top
    return parts.map(({ block, measured }) => {
      const at = y
      y += heightOf(measured) + gap
      return { ...block, x: column.x, w: column.w, y: round(at) }
    })
  })
}
