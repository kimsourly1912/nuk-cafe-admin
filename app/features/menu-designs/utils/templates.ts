import type { DesignFont, DesignPalette, DesignSize, DesignSticker, DesignTemplate, DesignThing, MenuDesignContent, MenuThing, PaperMenu, ShapeThing, TextThing } from '#shared/contracts/menu-designs'
import { DESIGN_TEXT_MAX } from '#shared/contracts/menu-designs'
import { menuBlock, pageHeight, round, SIZES, smallestText } from './design'
import type { FlowSpace, MeasureBlocks } from './layout'
import { fitMenu } from './layout'

/**
 * The six templates (D346): each fills a page with the cafe's own name, address, hours and menu.
 * Lengths are percents of the page's width; `h` is the page's height in them.
 */

/** What a template prints besides the menu. Blank ones are left out. */
export interface CafeFacts { name: string, address: string, hours: string }

export interface Measure {
  blocks: MeasureBlocks
  /** How wide one line of text is, in text sizes. */
  lineWidth: (text: string, font: DesignFont, bold: boolean) => number
}

type Unnamed<T> = T extends DesignThing ? Omit<T, 'id'> : never
type NewThing = Unnamed<DesignThing>

interface Page {
  background: string
  things: NewThing[]
  flow?: { columns: [x: number, w: number][], top: number, bottom: number, maxFont?: number, mayJoin?: boolean, style?: Partial<MenuThing> }
}

const INK = '#1c1917'
const GRAY = '#44403c'
const WHITE = '#ffffff'
const SCAN = 'Scan to order'

export interface TemplateOptions { template: DesignTemplate, size: DesignSize, palette: DesignPalette, facts: CafeFacts, menu: PaperMenu, measure: Measure }

/** Folded is made for the wide page; the others stand upright. */
export function templateSize(template: DesignTemplate, size: DesignSize): DesignSize {
  if (template === 'folded') return 'a4-wide'
  return size === 'a4-wide' ? 'a4' : size
}

/** The template filled with this menu, and how many items had to stay out. */
export function fillTemplate(options: TemplateOptions): { design: MenuDesignContent, leftOut: number } {
  const { template, palette, menu, measure } = options
  const size = templateSize(template, options.size)
  const page = PAGES[template]({ ...options, size, h: pageHeight(size) })
  let leftOut = 0
  const things = [...page.things]
  if (page.flow) {
    const { social } = SIZES[size]
    const categories = menu.categories.filter(category => category.items.length)
    // A post shows one category in large letters, not the whole menu.
    const shown = social ? categories.slice(0, 1) : categories
    const space = flowSpace(page.flow, size)
    const style = { ...page.flow.style, ...(size === 'square' && page.flow.style?.layout !== 'pictures' && { showPhotos: false }) }
    const fitted = fitMenu({ categories: shown, space, style, measure: measure.blocks })
    things.push(...fitted.blocks)
    leftOut = fitted.leftOut + categories.slice(shown.length).reduce((sum, category) => sum + category.items.length, 0)
  }
  return {
    design: { size, palette, background: page.background, template, untouched: true, things: things.map((thing, i) => ({ ...thing, id: `t${i + 1}` })) },
    leftOut,
  }
}

function flowSpace(flow: NonNullable<Page['flow']>, size: DesignSize): FlowSpace {
  const first = flow.columns[0]!
  const last = flow.columns.at(-1)!
  const columns = size === 'story' ? [[first[0], last[0] + last[1] - first[0]] as const] : flow.columns
  return {
    columns: columns.map(([x, w]) => ({ x, w })),
    top: flow.top,
    bottom: flow.bottom,
    minFont: smallestText(size),
    maxFont: SIZES[size].social ? 6 : Math.max(flow.maxFont ?? 3, smallestText(size) * 1.25),
    mayJoin: flow.mayJoin ?? true,
  }
}

const placing = { turn: 0, opacity: 1, locked: false }

type ShapeLook = Partial<Pick<ShapeThing, 'fill' | 'border' | 'borderWidth' | 'locked'>>
const shape = (kind: ShapeThing['shape'], at: [x: number, y: number, w: number, h: number], look: ShapeLook): NewThing => ({
  ...placing, type: 'shape', shape: kind, x: at[0], y: round(at[1]), w: at[2], h: round(at[3]), fill: 'none', border: 'none', borderWidth: 0.5, radius: 0, ...look,
})
const qr = (x: number, y: number, w: number): NewThing => ({ ...placing, type: 'qr', x, y: round(y), w })
const sticker = (kind: DesignSticker, x: number, y: number, w: number, turn = 0): NewThing => ({ ...placing, type: 'sticker', sticker: kind, x, y: round(y), w, turn })

interface PageOptions extends TemplateOptions { h: number }
type TextLook = { fontSize: number, font: DesignFont, color: string } & Partial<Pick<TextThing, 'align' | 'bold'>>

/** Text that keeps to its lines: a longer name or address gets smaller letters, down to the smallest that read well. */
function writer(options: PageOptions) {
  const least = smallestText(options.size)
  return (text: string, at: [x: number, y: number, w: number], look: TextLook): NewThing[] => {
    const words = text.trim().slice(0, DESIGN_TEXT_MAX)
    if (!words) return []
    const { align = 'left', bold = false, font, color } = look
    const widest = Math.max(...words.split('\n').map(line => options.measure.lineWidth(line, font, bold)))
    const fontSize = round(Math.max(least, Math.min(Math.max(look.fontSize, least), widest ? at[2] * 0.99 / widest : look.fontSize)))
    return [{ ...placing, type: 'text', text: words, x: at[0], y: round(at[1]), w: at[2], fontSize, font, color, align, bold }]
  }
}

const PAGES: Record<DesignTemplate, (options: PageOptions) => Page> = {
  classic: (options) => {
    const { h, facts } = options
    const write = writer(options)
    return {
      background: '#fbf6ec',
      things: [
        shape('box', [4, 4, 92, h - 8], { border: '1', borderWidth: 0.5, locked: true }),
        shape('box', [5.2, 5.2, 89.6, h - 10.4], { border: '1', borderWidth: 0.15, locked: true }),
        shape('circle', [44.5, 7.5, 11, 11], { fill: '2' }),
        sticker('cup', 46, 9, 8),
        ...write(facts.name, [10, 19, 80], { fontSize: 8, font: 'serif', color: '1', align: 'center' }),
        ...write(facts.address, [10, 28.6, 80], { fontSize: 2, font: 'plain', color: GRAY, align: 'center' }),
        qr(31, h - 20, 11),
        ...write(SCAN, [45, h - 17.5, 40], { fontSize: 3, font: 'serif', color: '1' }),
        ...write(facts.hours, [45, h - 13, 46], { fontSize: 1.6, font: 'plain', color: GRAY }),
      ],
      flow: { columns: [[10, 37], [53, 37]], top: 35, bottom: h - 23, maxFont: 1.72 },
    }
  },
  pictures: (options) => {
    const { h, facts } = options
    const write = writer(options)
    return {
      background: WHITE,
      things: [
        shape('box', [0, 0, 100, 18], { fill: '1' }),
        ...write(facts.name, [6, 4, 72], { fontSize: 7.5, font: 'bold', color: WHITE }),
        ...write(facts.hours, [6, 12.9, 72], { fontSize: 1.8, font: 'plain', color: WHITE }),
        qr(82, 3.5, 11),
      ],
      flow: { columns: [[6, 88]], top: 21, bottom: h - 4, style: { layout: 'pictures', titleFont: 'bold' } },
    }
  },
  board: (options) => {
    const { h, facts } = options
    const write = writer(options)
    return {
      background: INK,
      things: [
        ...write(facts.name, [6, 5, 50], { fontSize: 11, font: 'tall', color: '3' }),
        ...write([facts.address, facts.hours].filter(Boolean).join('\n'), [58, 8, 36], { fontSize: 1.8, font: 'plain', color: WHITE, align: 'right' }),
        shape('box', [6, 18, 88, 0.5], { fill: '3' }),
        qr(6, h - 16, 10),
        ...write(SCAN, [19, h - 13.5, 50], { fontSize: 3.2, font: 'tall', color: WHITE }),
      ],
      flow: {
        columns: [[6, 41], [53, 41]], top: 22, bottom: h - 20,
        style: { titleFont: 'tall', itemFont: 'tall', titleColor: '3', nameColor: WHITE, priceColor: '3', showPhotos: false, showDots: false },
      },
    }
  },
  simple: (options) => {
    const { h, facts } = options
    const write = writer(options)
    return {
      background: WHITE,
      things: [
        ...write(facts.name, [8, 7, 70], { fontSize: 6.5, font: 'plain', color: INK, bold: true }),
        ...write([facts.address, facts.hours].filter(Boolean).join('. '), [8, 15.4, 70], { fontSize: 1.7, font: 'plain', color: GRAY }),
        shape('box', [8, 20, 84, 0.25], { fill: INK }),
        qr(82, 6.5, 10),
      ],
      flow: {
        columns: [[8, 40], [52, 40]], top: 24, bottom: h - 6, maxFont: 2.05,
        style: { titleFont: 'plain', titleColor: INK, priceColor: INK, showPhotos: false, showDots: false },
      },
    }
  },
  folded: (options) => {
    const { h, facts } = options
    const write = writer(options)
    return {
      background: WHITE,
      things: [
        shape('box', [66.667, 0, 33.333, h], { fill: '1' }),
        shape('circle', [73, 26, 20.6, 20.6], { fill: '2' }),
        sticker('cup', 76, 29, 14.6),
        ...write(facts.name, [67.5, 9, 31.5], { fontSize: 5.2, font: 'serif', color: WHITE, align: 'center' }),
        ...write(facts.address, [67.5, 16, 31.5], { fontSize: 1.3, font: 'plain', color: WHITE, align: 'center' }),
        qr(79, h - 17, 8.6),
        ...write(SCAN, [67.5, h - 6.6, 31.5], { fontSize: 1.4, font: 'plain', color: WHITE, align: 'center' }),
      ],
      // Each column is a part of the folded sheet: no text across the fold.
      flow: { columns: [[3, 27.5], [36, 27.5]], top: 5, bottom: h - 4, mayJoin: false },
    }
  },
  offer: offerPage,
}

/** One item in large: the first with a photo, or a drawing when none has one. */
function offerPage(options: PageOptions): Page {
  const { h, facts, menu } = options
  const write = writer(options)
  const all = menu.categories.flatMap(category => category.items.map(item => ({ item, categoryId: category.id })))
  const offered = all.find(({ item }) => item.image) ?? all[0]
  const address = [facts.name, facts.address].filter(Boolean).join(', ')
  const picture = (round_: [x: number, y: number, w: number], drawn: [x: number, y: number, w: number]): NewThing => offered?.item.image
    ? { ...placing, type: 'photo', itemId: offered.item.id, radius: 50, x: round_[0], y: round(round_[1]), w: round_[2] }
    : sticker('iced', ...drawn)
  const block = (x: number, y: number, w: number, fontSize: number): NewThing[] => offered
    ? [menuBlock(offered.categoryId, [offered.item.id], { layout: 'pictures', showTitle: false, showPhotos: false, x, y: round(y), w, fontSize })]
    : []
  if (h < 110) {
    return {
      background: '2',
      things: [
        shape('circle', [5, 24, 52, 52], { fill: '1' }),
        ...write('This week', [5, 6, 90], { fontSize: 12, font: 'hand', color: '1' }),
        picture([9, 28, 44], [13, 32, 36]),
        sticker('new', 45, 18, 18, 10),
        ...block(59, 44, 38, 3.6),
        ...write(address, [5, h - 11, 90], { fontSize: 2.8, font: 'plain', color: '1', bold: true }),
      ],
    }
  }
  const top = h * 0.2
  return {
    background: '2',
    things: [
      shape('circle', [13, top, 74, 74], { fill: '1' }),
      ...write('This week', [8, h * 0.055, 84], { fontSize: 11, font: 'hand', color: '1', align: 'center' }),
      picture([18.5, top + 5.5, 63], [26, top + 13, 48]),
      sticker('new', 66, top - 3, 22, 10),
      ...block(15, Math.min(top + 77, h - 26), 70, 5),
      ...write(address, [8, h - 7, 84], { fontSize: 2.4, font: 'plain', color: '1', align: 'center', bold: true }),
    ],
  }
}
